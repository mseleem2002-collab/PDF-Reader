import type {
  AppSettings,
  ChatMessage,
  FallbackTrigger,
  GeminiModelInfo,
  GroundingSource,
  HighlightThread,
  PipelineSettings,
  ProviderConfig,
  RelayModelChoice,
  ResolvedStudyContext,
  ThinkingLevel,
  ThinkingSelection,
} from '../types';
import { BRIEF_MODE_DIRECTIVE } from './modes';
import { formatUserTurnForApi } from './presets';
import {
  inferModelCapabilities,
  parseAgentId,
  PC_RELAY_AGENT_ID,
  PROVIDER_CATALOG,
  sanitizeApiKey,
} from './settings';
import { clampThinkingLevelForDirectModel } from './smartRouter';
import { recordApiCallOutcome } from './usageLimits';

export const CORE_FORMATTING_RULES =
  'Formatting rules: Never wrap gene names, proteins, Greek letters, ions, or clinical arrows in $ LaTeX syntax (no $APC$, no $\\beta$, no $\\rightarrow$). Use plain Unicode symbols (α, β, γ, δ, ε, κ, λ, μ, Δ, →, ←, ↔, ↑, ↓, ≥, ≤, ±, ×, ≈, Na⁺, K⁺, Ca²⁺, H⁺, HCO₃⁻) and standard Markdown italics (*APC*, *KRAS*, *TP53*). Reserve $$...$$ strictly for genuine multi-term mathematical equations. When using Markdown tables, keep every cell concise and scannable with short column headers and avoid raw HTML tags such as <br> where clean Markdown punctuation or bulleted sections work.';

export type AiErrorCode =
  | 'missing_key'
  | 'rate_limit'
  | 'auth'
  | 'billing'
  | 'not_found'
  | 'overload'
  | 'server_error'
  | 'timeout'
  | 'relay_offline'
  | 'model_unavailable'
  | 'dom_switch_failed'
  | 'network'
  | 'aborted'
  | 'api_error';

export class AiPipelineError extends Error {
  code: AiErrorCode;
  status?: number;
  retryAfterSec?: number;
  limitSource?: string | null;
  relayErrorCode?: string | null;
  errorDetail?: string | null;
  actualModel?: string | null;

  constructor(
    message: string,
    code: AiErrorCode,
    options?: {
      status?: number;
      retryAfterSec?: number;
      limitSource?: string | null;
      relayErrorCode?: string | null;
      errorDetail?: string | null;
      actualModel?: string | null;
    }
  ) {
    super(message);
    this.name = 'AiPipelineError';
    this.code = code;
    this.status = options?.status;
    this.retryAfterSec = options?.retryAfterSec;
    this.limitSource = options?.limitSource;
    this.relayErrorCode = options?.relayErrorCode;
    this.errorDetail = options?.errorDetail;
    this.actualModel = options?.actualModel;
  }
}

function redactSecret(text: string, secret: string): string {
  let out = text.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
  if (secret && secret.length >= 6) {
    const encoded = encodeURIComponent(secret);
    out = out.split(secret).join('[REDACTED]');
    if (encoded !== secret) {
      out = out.split(encoded).join('[REDACTED]');
    }
  }
  return out;
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

function shouldUseProxy(provider: ProviderConfig): boolean {
  if (provider.useProxy) return true;
  const meta = PROVIDER_CATALOG[provider.kind];
  return !meta.supportsCorsDirect;
}

/**
 * Executes a fetch either directly from the browser (CORS-enabled providers) or
 * through MarginMD's stateless `/api/ai-proxy` route (CORS-restricted endpoints).
 */
async function performProviderFetch(params: {
  provider: ProviderConfig;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
}): Promise<Response> {
  const { provider, url, method = 'POST', headers = {}, body, signal } = params;

  // In Vite dev, Google Gemini can use `/gemini-api` proxy cleanly
  if (
    provider.kind === 'gemini' &&
    !import.meta.env.PROD &&
    url.startsWith('https://generativelanguage.googleapis.com/')
  ) {
    const devUrl = url.replace('https://generativelanguage.googleapis.com', '/gemini-api');
    return fetch(devUrl, {
      method,
      headers,
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      signal,
    });
  }

  if (shouldUseProxy(provider)) {
    return fetch('/api/ai-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, method, headers, body }),
      signal,
    });
  }

  return fetch(url, {
    method,
    headers,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    signal,
  });
}

async function readProviderError(
  response: Response,
  secret: string
): Promise<{ message: string; limitSource: string | null }> {
  try {
    const text = await response.text();
    if (!text) return { message: '', limitSource: null };
    try {
      const json = JSON.parse(text) as {
        error?: {
          message?: string;
          status?: string;
          metadata?: { limit_source?: string; raw?: string };
        };
      };
      const limitSource = json.error?.metadata?.limit_source ?? null;
      if (json.error?.message) {
        const raw = json.error.status
          ? `${json.error.status} — ${json.error.message}`
          : json.error.message;
        return { message: redactSecret(raw, secret), limitSource };
      }
    } catch {
      // plain text body
    }
    return { message: redactSecret(text.slice(0, 260).trim(), secret), limitSource: null };
  } catch {
    return { message: '', limitSource: null };
  }
}

function classifyHttpError(
  status: number,
  errMsg: string,
  modelId: string,
  retryAfterSec?: number,
  limitSource?: string | null
): AiPipelineError {
  const prefix = `HTTP ${status}`;
  const full = errMsg ? `${prefix}: ${errMsg}` : prefix;

  if (status === 401 || status === 403) {
    return new AiPipelineError(
      errMsg ? full : `${prefix}: Unauthorized API key. Check your provider settings.`,
      'auth',
      { status }
    );
  }
  if (status === 402) {
    return new AiPipelineError(
      errMsg ? full : `${prefix}: Payment / credit limit required on this provider.`,
      'billing',
      { status, limitSource }
    );
  }
  if (status === 400) {
    return new AiPipelineError(full, 'api_error', { status });
  }
  if (status === 404) {
    return new AiPipelineError(
      errMsg ? full : `${prefix}: Model "${modelId}" was not found.`,
      'not_found',
      { status }
    );
  }
  if (status === 429) {
    return new AiPipelineError(
      errMsg ? full : `${prefix}: Rate limit reached.`,
      'rate_limit',
      { status, retryAfterSec, limitSource }
    );
  }
  if (status === 503 || status === 529) {
    return new AiPipelineError(
      errMsg ? full : `${prefix}: Model temporarily overloaded / high demand.`,
      'overload',
      { status, retryAfterSec }
    );
  }
  if (status >= 500) {
    return new AiPipelineError(
      errMsg ? full : `${prefix}: Provider server error.`,
      'server_error',
      { status, retryAfterSec }
    );
  }
  return new AiPipelineError(full, 'api_error', { status });
}

/**
 * Fetches available models for any configured provider where the endpoint permits discovery.
 */
export async function fetchProviderModels(provider: ProviderConfig): Promise<GeminiModelInfo[]> {
  const cleanKey = sanitizeApiKey(provider.apiKey);
  const base = (provider.baseUrl || PROVIDER_CATALOG[provider.kind].defaultBaseUrl).replace(/\/+$/, '');

  if (provider.kind !== 'custom_openai' && !cleanKey) {
    throw new AiPipelineError(`Please enter an API key for ${provider.label} first.`, 'missing_key');
  }

  if (provider.kind === 'gemini') {
    const res = await performProviderFetch({
      provider,
      url: `${base}/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`,
      method: 'GET',
    });
    if (!res.ok) {
      const { message } = await readProviderError(res, cleanKey);
      throw classifyHttpError(res.status, message, 'models');
    }
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        description?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    return (data.models ?? [])
      .filter(
        (m) =>
          typeof m.name === 'string' &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m) => {
        const id = (m.name as string).replace(/^models\//, '');
        return {
          id,
          displayName: m.displayName || id,
          description: m.description,
          supportsVision: true,
          supportsWebSearch: true,
        };
      })
      .filter((m) => !m.id.includes('embedding') && !m.id.includes('aqa'));
  }

  if (provider.kind === 'anthropic') {
    const res = await performProviderFetch({
      provider,
      url: `${base}/models`,
      method: 'GET',
      headers: {
        'x-api-key': cleanKey,
        'anthropic-version': '2023-06-01',
      },
    });
    if (!res.ok) {
      const { message } = await readProviderError(res, cleanKey);
      throw classifyHttpError(res.status, message, 'models');
    }
    const data = (await res.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
    };
    return (data.data ?? [])
      .filter((m) => typeof m.id === 'string')
      .map((m) => ({
        id: m.id as string,
        displayName: m.display_name || (m.id as string),
        supportsVision: true,
        supportsWebSearch: false,
      }));
  }

  // OpenAI-compatible `/models` endpoint (OpenRouter, Groq, OpenAI, DeepSeek, xAI, Mistral, Custom)
  const headers: Record<string, string> = {};
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  const res = await performProviderFetch({
    provider,
    url: `${base}/models`,
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const { message } = await readProviderError(res, cleanKey);
    throw classifyHttpError(res.status, message, 'models');
  }
  const data = (await res.json()) as {
    data?: Array<{ id?: string; name?: string; description?: string }>;
  };
  return (data.data ?? [])
    .filter((m) => typeof m.id === 'string' && !m.id.includes('embedding') && !m.id.includes('whisper') && !m.id.includes('tts'))
    .slice(0, 120)
    .map((m) => {
      const id = m.id as string;
      const caps = inferModelCapabilities(provider.kind, id);
      return {
        id,
        displayName: m.name || id,
        description: m.description,
        ...caps,
      };
    });
}

/**
 * Quick test-connection check for a provider configuration.
 */
export async function testProviderConnection(
  provider: ProviderConfig
): Promise<{ ok: boolean; detail: string; modelCount?: number }> {
  try {
    const models = await fetchProviderModels(provider);
    return {
      ok: true,
      detail: `Connected (${models.length} model${models.length === 1 ? '' : 's'} discovered).`,
      modelCount: models.length,
    };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : 'Connection test failed.',
    };
  }
}

/**
 * Builds the static system instructions block FIRST (Mode rules + formatting rules + global addendum
 * + Brief directive if active) to maximize implicit prompt-prefix caching across turns.
 */
export function buildStaticSystemInstruction(params: {
  modePrompt: string;
  pipeline: PipelineSettings;
  briefMode?: boolean;
}): string {
  const sections: string[] = [params.modePrompt.trim(), CORE_FORMATTING_RULES];
  if (params.pipeline.globalSystemAddendum.trim()) {
    sections.push(params.pipeline.globalSystemAddendum.trim());
  }
  if (params.briefMode) {
    sections.push(params.pipeline.briefInstruction.trim() || BRIEF_MODE_DIRECTIVE);
  }
  return sections.filter(Boolean).join('\n\n');
}

/**
 * Builds the dynamic context block (Layer 1 Target, Layer 2 Surrounding, Layer 3 Lesson Window)
 * plus optional scoped side-question parent reply context.
 */
export function buildDynamicContextBlock(
  thread: HighlightThread,
  studyContext: ResolvedStudyContext,
  sideQuestionContext?: { quotedText: string; parentReplyExcerpt: string }
): { text: string; images: Array<{ label: string; dataUrl: string }> } {
  const sections: string[] = [];
  const images: Array<{ label: string; dataUrl: string }> = [];

  const targetLines: string[] = ['### 1. SELECTED TARGET'];
  if (thread.selectedText.trim()) {
    targetLines.push(
      `Highlighted text on Page ${thread.pageNumber}:\n"""\n${thread.selectedText.trim()}\n"""`
    );
  } else if (thread.type === 'box') {
    targetLines.push(
      `The reader selected a specific diagram/table/region on Page ${thread.pageNumber} (attached as an image).`
    );
  }
  sections.push(targetLines.join('\n'));

  if (studyContext.contextRadius !== 'highlight_only') {
    if (studyContext.surroundingContext.trim()) {
      sections.push(
        `### 2. IMMEDIATE SURROUNDING CONTEXT\n"""\n${studyContext.surroundingContext.trim()}\n"""`
      );
    } else if (studyContext.usedFullPageFallback) {
      sections.push(
        '### 2. IMMEDIATE SURROUNDING CONTEXT\n(Sparse or image-only page — rely on attached image(s) and broader lesson context.)'
      );
    }
  }

  const lessonLines: string[] = [
    `### 3. BROADER LESSON CONTEXT (Topic + ${studyContext.pageRangeLabel})`,
    `Topic / Lesson: ${studyContext.topic}`,
    `PDF: ${studyContext.pdfName}`,
    `Current Page: ${studyContext.pageNumber}`,
  ];
  if (studyContext.previousPageExcerpt.trim()) {
    lessonLines.push(
      `\n[Previous Page — Page ${studyContext.pageNumber - 1}]:\n"""\n${studyContext.previousPageExcerpt.trim()}\n"""`
    );
  }
  if (studyContext.currentPageText.trim()) {
    lessonLines.push(
      `\n[Current Page — Page ${studyContext.pageNumber}]:\n"""\n${studyContext.currentPageText.trim()}\n"""`
    );
  }
  if (studyContext.nextPageExcerpt.trim()) {
    lessonLines.push(
      `\n[Next Page — Page ${studyContext.pageNumber + 1}]:\n"""\n${studyContext.nextPageExcerpt.trim()}\n"""`
    );
  }
  sections.push(lessonLines.join('\n'));

  if (sideQuestionContext) {
    sections.push(
      [
        '### 4. SCOPED SIDE-QUESTION CONTEXT',
        `Parent AI Reply (for background):\n"""\n${sideQuestionContext.parentReplyExcerpt.slice(0, 2200)}\n"""`,
        `Exact AI Excerpt the reader is asking about:\n"""\n${sideQuestionContext.quotedText}\n"""`,
      ].join('\n\n')
    );
  }

  if (studyContext.usedFullPageFallback && studyContext.fullPageFallbackDataUrl) {
    images.push({
      label: `Image — Full page for lesson context (Page ${studyContext.pageNumber}):`,
      dataUrl: studyContext.fullPageFallbackDataUrl,
    });
  }
  if (thread.cropDataUrl) {
    images.push({
      label: 'Image — Specific highlighted/boxed area the user is asking about:',
      dataUrl: thread.cropDataUrl,
    });
  }

  return { text: sections.join('\n\n'), images };
}

function resolveTemperature(pipeline: PipelineSettings): number | undefined {
  if (pipeline.temperatureMode === 'strict') return 0.1;
  if (pipeline.temperatureMode === 'balanced') return 0.5;
  if (pipeline.temperatureMode === 'custom') {
    return Math.max(0, Math.min(2, pipeline.customTemperature));
  }
  return undefined;
}

function resolveReasoningLevel(
  pipeline: PipelineSettings,
  briefMode?: boolean,
  explicitThinking?: 'auto' | ThinkingLevel
): 'auto' | ThinkingLevel {
  if (explicitThinking && explicitThinking !== 'auto') {
    return explicitThinking;
  }
  if (pipeline.reasoningPreference === 'low') return 'low';
  if (pipeline.reasoningPreference === 'high') return 'high';
  if (pipeline.reasoningPreference === 'low_on_brief') {
    return briefMode ? 'low' : 'auto';
  }
  return 'auto';
}

function buildGeminiThinkingConfig(
  modelId: string,
  reasoningLevel: 'auto' | ThinkingLevel
): Record<string, unknown> | undefined {
  if (reasoningLevel === 'auto') return undefined;
  const clamped = clampThinkingLevelForDirectModel(modelId, reasoningLevel);
  const lower = modelId.toLowerCase();
  // Gemini 3 and Gemini 4 (including Hydrogen/Neon/Carbon) use thinkingLevel — NEVER send thinkingBudget to Gemini 4, and NEVER send minimal to gemini-4-hydrogen!
  if (/gemini-?[34]|hydrogen|neon|carbon/i.test(lower)) {
    const levelMap: Record<ThinkingLevel, string> = {
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
      xhigh: lower.includes('hydrogen') || lower.includes('neon') ? 'XHIGH' : 'HIGH',
    };
    return {
      thinkingLevel: levelMap[clamped],
    };
  }
  // Gemini 2.5 thinking models accept thinkingBudget
  if (/gemini-?2\.5/i.test(lower)) {
    const budgetMap: Record<ThinkingLevel, number> = {
      low: 1024,
      medium: 4096,
      high: 8192,
      xhigh: 16384,
    };
    return {
      thinkingBudget: budgetMap[clamped],
    };
  }
  return undefined;
}

interface UnifiedConversationTurn {
  role: 'user' | 'assistant';
  text: string;
  images?: Array<{ label: string; dataUrl: string }>;
}

function assembleConversationTurns(params: {
  thread: HighlightThread;
  studyContext: ResolvedStudyContext;
  history: ChatMessage[];
  userText: string;
  presets?: string[];
  quotedText?: string;
  briefMode?: boolean;
  briefInstruction?: string;
  sideQuestionContext?: { quotedText: string; parentReplyExcerpt: string };
}): UnifiedConversationTurn[] {
  const { text: contextText, images } = buildDynamicContextBlock(
    params.thread,
    params.studyContext,
    params.sideQuestionContext
  );
  const rawTurnText = formatUserTurnForApi({
    text: params.userText,
    presets: params.presets,
    quotedText: params.quotedText,
  });
  const briefLine = params.briefMode
    ? params.briefInstruction?.trim() || BRIEF_MODE_DIRECTIVE
    : '';
  const currentTurn = briefLine ? `${rawTurnText}\n\n${briefLine}` : rawTurnText;

  const turns: UnifiedConversationTurn[] = [];
  if (params.history.length === 0) {
    turns.push({
      role: 'user',
      text: `${contextText}\n\nReader question:\n${currentTurn}`,
      images,
    });
    return turns;
  }

  let contextAttached = false;
  for (const msg of params.history) {
    const turnText =
      msg.role === 'user'
        ? formatUserTurnForApi({
            text: msg.text,
            presets: msg.presets,
            quotedText: msg.quotedText,
          })
        : msg.text;
    if (!contextAttached && msg.role === 'user') {
      turns.push({
        role: 'user',
        text: `${contextText}\n\nReader question:\n${turnText}`,
        images,
      });
      contextAttached = true;
    } else {
      turns.push({
        role: msg.role === 'user' ? 'user' : 'assistant',
        text: turnText,
      });
    }
  }

  if (!contextAttached) {
    turns.unshift({
      role: 'user',
      text: `${contextText}\n\nPlease use the passage context above.`,
      images,
    });
  }

  turns.push({
    role: 'user',
    text: currentTurn,
  });

  return turns;
}

function formatDomainTitle(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, '');
  } catch {
    return uri;
  }
}

interface SingleCallResult {
  text: string;
  model: string;
  resolvedThinking?: string;
  providerId: string;
  providerLabel: string;
  agentId: string;
  groundingSources: GroundingSource[];
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * Dispatches a single direct API request (streaming or non-streaming) to any supported provider.
 */
async function executeDirectProviderCall(params: {
  provider: ProviderConfig;
  modelId: string;
  systemInstruction: string;
  turns: UnifiedConversationTurn[];
  pipeline: PipelineSettings;
  briefMode?: boolean;
  explicitThinkingLevel?: 'auto' | ThinkingLevel;
  useWebSearch: boolean;
  signal?: AbortSignal;
  onTokenDelta?: (fullTextSoFar: string) => void;
  timezone: AppSettings['preferences']['limits']['dailyResetTimezone'];
}): Promise<SingleCallResult> {
  const {
    provider,
    modelId,
    systemInstruction,
    turns,
    pipeline,
    briefMode,
    explicitThinkingLevel,
    useWebSearch,
    signal,
    onTokenDelta,
    timezone,
  } = params;

  const cleanKey = sanitizeApiKey(provider.apiKey);
  if (provider.kind !== 'custom_openai' && !cleanKey) {
    throw new AiPipelineError(
      `No API key configured for ${provider.label}. Open Settings → APIs to add your key.`,
      'missing_key'
    );
  }

  const cleanModel = modelId.trim().replace(/^models\//, '');
  const baseUrl = (provider.baseUrl || PROVIDER_CATALOG[provider.kind].defaultBaseUrl).replace(
    /\/+$/,
    ''
  );
  const temperature = resolveTemperature(pipeline);
  const rawReasoning = resolveReasoningLevel(pipeline, briefMode, explicitThinkingLevel);
  const reasoningLevel: 'auto' | ThinkingLevel =
    rawReasoning === 'auto' ? 'auto' : clampThinkingLevelForDirectModel(cleanModel, rawReasoning);
  const resolvedThinking = reasoningLevel === 'auto' ? undefined : reasoningLevel;
  const stream = Boolean(pipeline.streamingEnabled && onTokenDelta);
  const agentId = `api:${provider.id}:${cleanModel}`;
  const providerLabel = provider.label || PROVIDER_CATALOG[provider.kind].defaultLabel;
  const includeImages = inferModelCapabilities(provider.kind, cleanModel).supportsVision;

  // --- 1. GOOGLE GEMINI ---
  if (provider.kind === 'gemini') {
    const contents = turns.map((t) => {
      const parts: Array<Record<string, unknown>> = [{ text: t.text }];
      if (includeImages && t.images) {
        for (const img of t.images) {
          const parsed = parseDataUrl(img.dataUrl);
          if (parsed) {
            parts.push({ text: img.label });
            parts.push({
              inline_data: { mime_type: parsed.mimeType, data: parsed.base64 },
            });
          }
        }
      }
      return { role: t.role === 'user' ? 'user' : 'model', parts };
    });

    const generationConfig: Record<string, unknown> = {};
    if (temperature !== undefined) generationConfig.temperature = temperature;
    if (pipeline.maxOutputTokens && pipeline.maxOutputTokens > 0) {
      generationConfig.maxOutputTokens = pipeline.maxOutputTokens;
    }
    const thinkingCfg = buildGeminiThinkingConfig(cleanModel, reasoningLevel);
    if (thinkingCfg) {
      generationConfig.thinkingConfig = thinkingCfg;
    }

    const requestBody: Record<string, unknown> = {
      system_instruction: { parts: [{ text: systemInstruction }] },
      contents,
    };
    if (Object.keys(generationConfig).length > 0) {
      requestBody.generationConfig = generationConfig;
    }
    if (useWebSearch) {
      requestBody.tools = [{ google_search: {} }];
    }

    const endpoint = stream
      ? `${baseUrl}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cleanKey)}`
      : `${baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`;

    const response = await performProviderFetch({
      provider,
      url: endpoint,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
      signal,
    });

    if (!response.ok) {
      const { message, limitSource } = await readProviderError(response, cleanKey);
      const retryAfter = Number(response.headers.get('retry-after') || '') || undefined;
      await recordApiCallOutcome({
        providerId: provider.id,
        modelId: cleanModel,
        timezone,
        headers: response.headers,
        errorStatus: response.status,
        errorMessage: message,
        limitSource,
      });
      throw classifyHttpError(response.status, message, cleanModel, retryAfter, limitSource);
    }

    let fullText = '';
    const seenUris = new Set<string>();
    const groundingSources: GroundingSource[] = [];
    let inputTokens = 0;
    let outputTokens = 0;

    const extractGeminiChunk = (chunk: {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    }) => {
      const cand = chunk.candidates?.[0];
      if (cand?.content?.parts) {
        for (const p of cand.content.parts) {
          if (p.thought) continue;
          if (typeof p.text === 'string' && p.text) {
            fullText += p.text;
          }
        }
      }
      for (const gc of cand?.groundingMetadata?.groundingChunks ?? []) {
        const uri = gc.web?.uri;
        if (uri && !seenUris.has(uri)) {
          seenUris.add(uri);
          groundingSources.push({
            uri,
            title: gc.web?.title?.trim() || formatDomainTitle(uri),
          });
        }
      }
      if (chunk.usageMetadata?.promptTokenCount) {
        inputTokens = chunk.usageMetadata.promptTokenCount;
      }
      if (chunk.usageMetadata?.candidatesTokenCount) {
        outputTokens = chunk.usageMetadata.candidatesTokenCount;
      }
    };

    if (stream && response.body) {
      await readSseStream(response.body, (dataStr) => {
        try {
          const parsed = JSON.parse(dataStr);
          extractGeminiChunk(parsed);
          if (fullText) onTokenDelta?.(fullText);
        } catch {
          // ignore partial/comment SSE frames
        }
      });
    } else {
      const payload = await response.json();
      extractGeminiChunk(payload);
    }

    const trimmedText = fullText.trim();
    if (!trimmedText) {
      throw new AiPipelineError('Gemini returned an empty response.', 'api_error');
    }

    await recordApiCallOutcome({
      providerId: provider.id,
      modelId: cleanModel,
      timezone,
      headers: response.headers,
      inputTokens,
      outputTokens,
    });

    return {
      text: trimmedText,
      model: cleanModel,
      resolvedThinking,
      providerId: provider.id,
      providerLabel,
      agentId,
      groundingSources,
      inputTokens,
      outputTokens,
    };
  }

  // --- 2. ANTHROPIC CLAUDE ---
  if (provider.kind === 'anthropic') {
    const messages = turns.map((t) => {
      if (includeImages && t.images && t.images.length > 0) {
        const blocks: Array<Record<string, unknown>> = [{ type: 'text', text: t.text }];
        for (const img of t.images) {
          const parsed = parseDataUrl(img.dataUrl);
          if (parsed) {
            blocks.push({ type: 'text', text: img.label });
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: parsed.mimeType, data: parsed.base64 },
            });
          }
        }
        return { role: t.role, content: blocks };
      }
      return { role: t.role, content: t.text };
    });

    const supportsAnthropicThinking = /claude-(3-7|4|sonnet-4|opus-4)/i.test(cleanModel);
    const thinkingBudget =
      supportsAnthropicThinking && reasoningLevel !== 'auto' && reasoningLevel !== 'low'
        ? reasoningLevel === 'medium'
          ? 2048
          : reasoningLevel === 'high'
            ? 6144
            : 12288
        : null;
    const baseMaxTokens =
      pipeline.maxOutputTokens && pipeline.maxOutputTokens > 0 ? pipeline.maxOutputTokens : 4096;

    const body: Record<string, unknown> = {
      model: cleanModel,
      max_tokens: thinkingBudget ? Math.max(baseMaxTokens, thinkingBudget + 2048) : baseMaxTokens,
      system: [
        {
          type: 'text',
          text: systemInstruction,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages,
      stream,
    };
    if (thinkingBudget) {
      body.thinking = { type: 'enabled', budget_tokens: thinkingBudget };
    } else if (temperature !== undefined) {
      body.temperature = temperature;
    }

    const response = await performProviderFetch({
      provider,
      url: `${baseUrl}/messages`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cleanKey,
        'anthropic-version': '2023-06-01',
      },
      body,
      signal,
    });

    if (!response.ok) {
      const { message, limitSource } = await readProviderError(response, cleanKey);
      const retryAfter = Number(response.headers.get('retry-after') || '') || undefined;
      await recordApiCallOutcome({
        providerId: provider.id,
        modelId: cleanModel,
        timezone,
        headers: response.headers,
        errorStatus: response.status,
        errorMessage: message,
        limitSource,
      });
      throw classifyHttpError(response.status, message, cleanModel, retryAfter, limitSource);
    }

    let fullText = '';
    let inputTokens = 0;
    let outputTokens = 0;

    if (stream && response.body) {
      await readSseStream(response.body, (dataStr) => {
        try {
          const evt = JSON.parse(dataStr) as {
            type?: string;
            delta?: { type?: string; text?: string };
            message?: { usage?: { input_tokens?: number } };
            usage?: { output_tokens?: number };
          };
          if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta' && evt.delta.text) {
            fullText += evt.delta.text;
            onTokenDelta?.(fullText);
          } else if (evt.type === 'message_start' && evt.message?.usage?.input_tokens) {
            inputTokens = evt.message.usage.input_tokens;
          } else if (evt.type === 'message_delta' && evt.usage?.output_tokens) {
            outputTokens = evt.usage.output_tokens;
          }
        } catch {
          // ignore keepalive frames
        }
      });
    } else {
      const payload = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      fullText = (payload.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');
      inputTokens = payload.usage?.input_tokens ?? 0;
      outputTokens = payload.usage?.output_tokens ?? 0;
    }

    const trimmedText = fullText.trim();
    if (!trimmedText) {
      throw new AiPipelineError('Anthropic returned an empty response.', 'api_error');
    }

    await recordApiCallOutcome({
      providerId: provider.id,
      modelId: cleanModel,
      timezone,
      headers: response.headers,
      inputTokens,
      outputTokens,
    });

    return {
      text: trimmedText,
      model: cleanModel,
      resolvedThinking: thinkingBudget ? reasoningLevel : undefined,
      providerId: provider.id,
      providerLabel,
      agentId,
      groundingSources: [],
      inputTokens,
      outputTokens,
    };
  }

  // --- 3. OPENAI-COMPATIBLE (OpenRouter, Groq, OpenAI, DeepSeek, xAI, Mistral, Custom) ---
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
    ...turns.map((t) => {
      if (includeImages && t.images && t.images.length > 0) {
        const parts: Array<Record<string, unknown>> = [{ type: 'text', text: t.text }];
        for (const img of t.images) {
          parts.push({ type: 'text', text: img.label });
          parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
        }
        return { role: t.role, content: parts };
      }
      return { role: t.role, content: t.text };
    }),
  ];

  // OpenRouter supports `:online` suffix for web search
  const effectiveModel =
    provider.kind === 'openrouter' && useWebSearch && !cleanModel.endsWith(':online')
      ? `${cleanModel}:online`
      : cleanModel;

  const body: Record<string, unknown> = {
    model: effectiveModel,
    messages,
    stream,
  };
  if (temperature !== undefined) body.temperature = temperature;
  if (pipeline.maxOutputTokens && pipeline.maxOutputTokens > 0) {
    body.max_tokens = pipeline.maxOutputTokens;
  }
  if (reasoningLevel !== 'auto') {
    const lowerModel = cleanModel.toLowerCase();
    // DeepSeek native thinking toggle (avoid toggling fixed deepseek-reasoner)
    if (provider.kind === 'deepseek' || (lowerModel.includes('deepseek') && !lowerModel.includes('reasoner'))) {
      if (!lowerModel.includes('reasoner')) {
        body.thinking = { type: reasoningLevel === 'low' ? 'disabled' : 'enabled' };
      }
    } else if (/^(o[134]|gpt-5)/i.test(cleanModel) || (provider.kind === 'openrouter' && /o[134]|gpt-5|thinking|reason/i.test(lowerModel))) {
      body.reasoning_effort =
        reasoningLevel === 'low'
          ? 'low'
          : reasoningLevel === 'medium'
            ? 'medium'
            : 'high';
    }
  }
  if (stream) {
    body.stream_options = { include_usage: true };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  if (provider.kind === 'openrouter') {
    headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'https://marginmd.app';
    headers['X-Title'] = 'MarginMD';
  }

  const response = await performProviderFetch({
    provider,
    url: `${baseUrl}/chat/completions`,
    method: 'POST',
    headers,
    body,
    signal,
  });

  if (!response.ok) {
    const { message, limitSource } = await readProviderError(response, cleanKey);
    const retryAfter = Number(response.headers.get('retry-after') || '') || undefined;
    await recordApiCallOutcome({
      providerId: provider.id,
      modelId: cleanModel,
      timezone,
      headers: response.headers,
      errorStatus: response.status,
      errorMessage: message,
      limitSource,
    });
    throw classifyHttpError(response.status, message, cleanModel, retryAfter, limitSource);
  }

  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const groundingSources: GroundingSource[] = [];
  const seenUris = new Set<string>();

  if (stream && response.body) {
    await readSseStream(response.body, (dataStr) => {
      if (dataStr === '[DONE]') return;
      try {
        const chunk = JSON.parse(dataStr) as {
          choices?: Array<{
            delta?: { content?: string };
            message?: { content?: string };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          citations?: string[];
        };
        const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
        if (typeof delta === 'string' && delta) {
          fullText += delta;
          onTokenDelta?.(fullText);
        }
        if (chunk.usage?.prompt_tokens) inputTokens = chunk.usage.prompt_tokens;
        if (chunk.usage?.completion_tokens) outputTokens = chunk.usage.completion_tokens;
        for (const uri of chunk.citations ?? []) {
          if (uri && !seenUris.has(uri)) {
            seenUris.add(uri);
            groundingSources.push({ uri, title: formatDomainTitle(uri) });
          }
        }
      } catch {
        // ignore partial chunk
      }
    });
  } else {
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      citations?: string[];
    };
    fullText = payload.choices?.[0]?.message?.content ?? '';
    inputTokens = payload.usage?.prompt_tokens ?? 0;
    outputTokens = payload.usage?.completion_tokens ?? 0;
    for (const uri of payload.citations ?? []) {
      if (uri && !seenUris.has(uri)) {
        seenUris.add(uri);
        groundingSources.push({ uri, title: formatDomainTitle(uri) });
      }
    }
  }

  const trimmedText = fullText.trim();
  if (!trimmedText) {
    throw new AiPipelineError(`${providerLabel} returned an empty response.`, 'api_error');
  }

  await recordApiCallOutcome({
    providerId: provider.id,
    modelId: cleanModel,
    timezone,
    headers: response.headers,
    inputTokens,
    outputTokens,
  });

  return {
    text: trimmedText,
    model: cleanModel,
    resolvedThinking,
    providerId: provider.id,
    providerLabel,
    agentId,
    groundingSources,
    inputTokens,
    outputTokens,
  };
}

async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onData: (dataStr: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) continue;
        if (trimmed.startsWith('data:')) {
          const dataStr = trimmed.slice(5).trim();
          if (dataStr) onData(dataStr);
        }
      }
    }
    if (buffer.trim().startsWith('data:')) {
      const dataStr = buffer.trim().slice(5).trim();
      if (dataStr) onData(dataStr);
    }
  } finally {
    reader.releaseLock();
  }
}

function shouldTriggerFailover(
  err: AiPipelineError,
  triggers: Record<FallbackTrigger, boolean>
): boolean {
  // Never fail over on 400 / 401 / 402 / 403 client/auth/billing errors or user abort
  if (
    err.code === 'aborted' ||
    err.code === 'auth' ||
    err.code === 'billing' ||
    err.code === 'missing_key' ||
    err.status === 400 ||
    err.status === 401 ||
    err.status === 402 ||
    err.status === 403
  ) {
    return false;
  }
  if (err.status === 503 && triggers.http_503) return true;
  if (err.status === 429 && triggers.http_429) return true;
  if (err.status === 529 && triggers.http_529) return true;
  if (err.status && err.status >= 500 && triggers.http_5xx) return true;
  if (err.code === 'timeout' && triggers.timeout) return true;
  if (err.code === 'relay_offline' && triggers.relay_offline) return true;
  if (err.code === 'network' && triggers.http_5xx) return true;
  return false;
}

function formatFailoverBadgeReason(err: AiPipelineError): string {
  if (err.status === 503) return '503 High Demand';
  if (err.status === 429) return '429 Rate Limit';
  if (err.status === 529) return '529 Overload';
  if (err.code === 'timeout') return 'Timeout';
  if (err.code === 'relay_offline') return 'Relay Offline';
  if (err.status) return `HTTP ${err.status}`;
  return 'Primary Error';
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AiPipelineError('Request cancelled.', 'aborted'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new AiPipelineError('Request cancelled.', 'aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createTimeoutController(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const ctrl = new AbortController();
  let timedOut = false;
  const onParentAbort = () => ctrl.abort();
  if (parentSignal) {
    if (parentSignal.aborted) ctrl.abort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = window.setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);

  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

export interface DispatchPipelineParams {
  settings: AppSettings;
  primaryAgentId: string;
  modePrompt: string;
  thread: HighlightThread;
  studyContext: ResolvedStudyContext;
  history: ChatMessage[];
  userText: string;
  presets?: string[];
  quotedText?: string;
  briefMode?: boolean;
  explicitThinkingLevel?: 'auto' | ThinkingLevel;
  relayRequestedModel?: RelayModelChoice;
  relayRequestedThinking?: ThinkingSelection | null;
  routingMode?: string;
  useWebSearch: boolean;
  requiresVision?: boolean;
  disableFallback?: boolean;
  sideQuestionContext?: { quotedText: string; parentReplyExcerpt: string };
  signal?: AbortSignal;
  onTokenDelta?: (fullTextSoFar: string) => void;
  onStatusNotice?: (notice: string | null) => void;
  /** Optional executor injected by PC Relay module so fallback chain can invoke PC Relay cleanly */
  executePcRelay?: (
    prompt: string,
    signal?: AbortSignal,
    relayMeta?: {
      requestedModel?: RelayModelChoice;
      requestedThinking?: ThinkingSelection | null;
      routingMode?: string;
    }
  ) => Promise<{ text: string; resolvedModel: string; resolvedThinking?: string }>;
}

export interface DispatchPipelineResult extends SingleCallResult {
  fallbackTriggered: boolean;
  fallbackReason?: string;
  originalAgentId?: string;
  originalAgentLabel?: string;
}

/**
 * Full MarginMD AI Pipeline orchestrator:
 * - Resolves primary agent + optional Fallback Agent Chain
 * - Runs jittered primary retries honoring Retry-After
 * - Enforces request timeout and Vision-capability filtering
 * - Streams tokens live with failover notices
 */
export async function dispatchAiPipeline(
  params: DispatchPipelineParams
): Promise<DispatchPipelineResult> {
  const {
    settings,
    primaryAgentId,
    modePrompt,
    thread,
    studyContext,
    history,
    userText,
    presets,
    quotedText,
    briefMode,
    explicitThinkingLevel,
    relayRequestedModel,
    relayRequestedThinking,
    routingMode,
    useWebSearch,
    requiresVision = false,
    disableFallback = false,
    sideQuestionContext,
    signal,
    onTokenDelta,
    onStatusNotice,
    executePcRelay,
  } = params;

  const prefs = settings.preferences;
  const pipeline = prefs.pipeline;
  const fallback = prefs.fallback;
  const systemInstruction = buildStaticSystemInstruction({
    modePrompt,
    pipeline,
    briefMode,
  });
  const turns = assembleConversationTurns({
    thread,
    studyContext,
    history,
    userText,
    presets,
    quotedText,
    briefMode,
    briefInstruction: pipeline.briefInstruction,
    sideQuestionContext,
  });

  const resolveProviderAndLabel = (
    agentId: string
  ): { provider?: ProviderConfig; modelId: string; label: string; isRelay: boolean; supportsVision: boolean } | null => {
    const parsed = parseAgentId(agentId);
    if (!parsed) return null;
    if (parsed.category === 'relay') {
      return {
        modelId: relayRequestedModel ?? prefs.pcRelay.defaultModelChoice,
        label: 'PC Relay · Gemini Web',
        isRelay: true,
        supportsVision: false,
      };
    }
    if (parsed.category !== 'api') return null;
    const provider = prefs.providers.find((p) => p.id === parsed.providerId);
    if (!provider) return null;
    const caps = inferModelCapabilities(provider.kind, parsed.modelId);
    return {
      provider,
      modelId: parsed.modelId,
      label: `${provider.label} / ${parsed.modelId}`,
      isRelay: false,
      supportsVision: caps.supportsVision,
    };
  };

  const primaryResolved = resolveProviderAndLabel(primaryAgentId);
  if (!primaryResolved) {
    throw new AiPipelineError(
      'Selected AI agent is not configured. Open Settings → APIs to choose a valid agent.',
      'missing_key'
    );
  }

  const runSingleAttempt = async (
    resolved: NonNullable<ReturnType<typeof resolveProviderAndLabel>>,
    timeoutSec: number
  ): Promise<SingleCallResult> => {
    const effectiveTimeoutSec = resolved.isRelay
      ? Math.max(30, Math.min(300, prefs.pcRelay.timeoutSeconds || 120))
      : Math.max(5, timeoutSec);
    const tCtrl = createTimeoutController(signal, effectiveTimeoutSec * 1000);
    try {
      if (resolved.isRelay) {
        if (!executePcRelay) {
          throw new AiPipelineError('PC Remote Relay is unavailable.', 'relay_offline');
        }
        const compiledPrompt = `${systemInstruction}\n\n${turns.map((t) => t.text).join('\n\n')}`;
        const relayRes = await executePcRelay(compiledPrompt, tCtrl.signal, {
          requestedModel: relayRequestedModel,
          requestedThinking: relayRequestedThinking,
          routingMode,
        });
        return {
          text: relayRes.text,
          model: relayRes.resolvedModel,
          resolvedThinking: relayRes.resolvedThinking,
          providerId: 'pc_relay',
          providerLabel: 'PC Relay',
          agentId: PC_RELAY_AGENT_ID,
          groundingSources: [],
        };
      }
      return await executeDirectProviderCall({
        provider: resolved.provider!,
        modelId: resolved.modelId,
        systemInstruction,
        turns,
        pipeline,
        briefMode,
        explicitThinkingLevel,
        useWebSearch,
        signal: tCtrl.signal,
        onTokenDelta,
        timezone: prefs.limits.dailyResetTimezone,
      });
    } catch (err) {
      if (signal?.aborted) {
        throw new AiPipelineError('Request cancelled.', 'aborted');
      }
      if (tCtrl.didTimeout()) {
        throw new AiPipelineError(
          `Request timed out after ${effectiveTimeoutSec}s (${resolved.label}).`,
          'timeout'
        );
      }
      if (err instanceof AiPipelineError) throw err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new AiPipelineError('Request cancelled.', 'aborted');
      }
      throw new AiPipelineError(
        err instanceof Error ? err.message : 'Network error calling AI provider.',
        'network'
      );
    } finally {
      tCtrl.cleanup();
    }
  };

  // Primary attempt + configurable short jittered retries (never auto-retry PC Relay to prevent duplicate Gemini Web submissions)
  let lastError: AiPipelineError | null = null;
  const maxRetries = disableFallback || primaryResolved.isRelay ? 0 : fallback.primaryRetries;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      if (attempt > 0) {
        const retryWaitMs =
          lastError?.retryAfterSec && lastError.retryAfterSec <= 10
            ? lastError.retryAfterSec * 1000
            : Math.min(4000, 650 * attempt + Math.round(Math.random() * 450));
        onStatusNotice?.(`Primary busy — retrying (${attempt}/${maxRetries})…`);
        await sleepWithAbort(retryWaitMs, signal);
      }
      const res = await runSingleAttempt(primaryResolved, fallback.timeoutSeconds);
      onStatusNotice?.(null);
      return { ...res, fallbackTriggered: false };
    } catch (err) {
      const apiErr =
        err instanceof AiPipelineError
          ? err
          : new AiPipelineError(err instanceof Error ? err.message : 'Unexpected error', 'api_error');
      lastError = apiErr;
      if (apiErr.code === 'aborted') throw apiErr;
      // Don't retry auth/billing/400/404 errors
      if (
        apiErr.code === 'auth' ||
        apiErr.code === 'billing' ||
        apiErr.code === 'missing_key' ||
        apiErr.code === 'not_found' ||
        apiErr.status === 400
      ) {
        throw apiErr;
      }
    }
  }

  // Fallback Agent Chain execution
  if (
    lastError &&
    !disableFallback &&
    fallback.enabled &&
    fallback.chain.length > 0 &&
    shouldTriggerFailover(lastError, fallback.triggers)
  ) {
    const reasonTag = formatFailoverBadgeReason(lastError);
    for (const candidateAgentId of fallback.chain) {
      if (candidateAgentId === primaryAgentId) continue;
      const candidate = resolveProviderAndLabel(candidateAgentId);
      if (!candidate) continue;
      if (candidate.provider && !candidate.provider.enabled) continue;
      if (candidate.isRelay && !prefs.pcRelay.enabled) continue;
      if (requiresVision && !candidate.supportsVision) continue;

      onStatusNotice?.(`Primary busy (${reasonTag}) → Failing over to ${candidate.label}…`);
      try {
        const res = await runSingleAttempt(candidate, fallback.timeoutSeconds);
        onStatusNotice?.(null);
        return {
          ...res,
          fallbackTriggered: true,
          fallbackReason: reasonTag,
          originalAgentId: primaryAgentId,
          originalAgentLabel: primaryResolved.label,
        };
      } catch (fbErr) {
        if (fbErr instanceof AiPipelineError && fbErr.code === 'aborted') throw fbErr;
        // Continue to next fallback in chain
      }
    }
  }

  onStatusNotice?.(null);
  throw lastError ?? new AiPipelineError('AI request failed.', 'api_error');
}

/**
 * Vision OCR helper: sends a cropped canvas image to the user's configured Vision-capable agent
 * (or falls back through Vision-capable agents in the fallback chain) to extract clean Markdown text.
 */
export async function runVisionOcrRequest(params: {
  settings: AppSettings;
  imageDataUrl: string;
  instruction?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; agentLabel: string }> {
  const { settings, imageDataUrl, signal } = params;
  const prefs = settings.preferences;
  const prompt =
    params.instruction ||
    'Transcribe all text, medical symbols, Greek letters, subscripts, and tables visible in this PDF region accurately into clean Markdown. Output ONLY the extracted text/table without conversational filler.';

  const candidates = [
    prefs.visionAgentId,
    prefs.activeAgentId,
    ...(prefs.fallback.enabled ? prefs.fallback.chain : []),
  ].filter(Boolean);

  const tried = new Set<string>();
  let lastErr: Error | null = null;

  for (const agentId of candidates) {
    if (tried.has(agentId)) continue;
    tried.add(agentId);
    const parsed = parseAgentId(agentId);
    if (!parsed || parsed.category !== 'api') continue;
    const provider = prefs.providers.find((p) => p.id === parsed.providerId && p.enabled);
    if (!provider) continue;
    if (!inferModelCapabilities(provider.kind, parsed.modelId).supportsVision) continue;

    try {
      const res = await executeDirectProviderCall({
        provider,
        modelId: parsed.modelId,
        systemInstruction:
          'You are an accurate medical document OCR engine. Preserve exact clinical terminology, numbers, units, and table structure.',
        turns: [
          {
            role: 'user',
            text: prompt,
            images: [{ label: 'PDF region to transcribe:', dataUrl: imageDataUrl }],
          },
        ],
        pipeline: { ...prefs.pipeline, streamingEnabled: false },
        briefMode: false,
        useWebSearch: false,
        signal,
        timezone: prefs.limits.dailyResetTimezone,
      });
      return { text: res.text, agentLabel: `${res.providerLabel} / ${res.model}` };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error('Vision OCR failed');
    }
  }

  throw (
    lastErr ??
    new AiPipelineError(
      'No Vision-capable API agent is configured. Select a Vision OCR agent in Settings → APIs.',
      'missing_key'
    )
  );
}
