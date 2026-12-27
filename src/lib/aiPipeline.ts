import type { SideQuestionContext } from './sideQuestionContext';
import type {
  AppSettings,
  ChatMessage,
  FailoverChainEntry,
  FailoverTrailStep,
  FallbackTrigger,
  GeminiModelInfo,
  GroundingSource,
  HighlightThread,
  MessageTokenUsage,
  NativeRelayModel,
  PipelineSettings,
  ProviderConfig,
  RelayModelChoice,
  RelayPresenceStatus,
  RelaySessionReceipt,
  ResolvedStudyContext,
  SmartRouterTier,
  ThinkingLevel,
  ThinkingSelection,
} from '../types';
import { BRIEF_MODE_DIRECTIVE, modeForMessage } from './modes';
import { pageChatTarget } from './pageChats';
import { getEffectiveThreadExcerpt } from './pdfTextOrganizer';
import { backgroundNote } from './promptFocus';
import {
  clampThinkingForCapability,
  estimateMessageCostUsd,
  formatCompactModelName,
  getModelCapabilities,
  isFreeTierProvider,
} from './modelCapabilities';
import {
  askPlainly,
  presetInstruction,
  formatUserTurnForApi,
  presetsToApply,
  getPresetById,
  MAX_PRESETS_PER_MESSAGE,
  sortPresetsChronologically,
} from './presets';
import {
  AUTO_CHAIN_AGENT_ID,
  inferModelCapabilities,
  makeApiAgentId,
  parseAgentId,
  PC_RELAY_AGENT_ID,
  PROVIDER_CATALOG,
  sanitizeApiKey,
} from './settings';
import {
  getActiveModelCooldown,
  isFreeTierGroundingError,
  isFreeTierGroundingRejected,
  recordApiCallOutcome,
  recordSessionCall,
} from './usageLimits';
import { getSignInHeader } from './supabase';
import { classifyQuestionTier, resolveAutoSmartThinking, resolveRelayPick } from './smartRouter';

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
    const signIn = await getSignInHeader();
    if (!signIn) {
      throw new AiPipelineError(`Sign in to MarginMD to use ${provider.label}.`, 'auth');
    }
    return fetch('/api/ai-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...signIn },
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
 * Builds deterministic static preset rules for placement at the TOP of the system prompt
 * right beneath Study Lens + formatting rules (maximizing implicit prompt-prefix caching).
 */
export function buildStaticPresetRulesBlock(
  presetIds?: readonly string[],
  hasQuotedText = false
): string {
  if (!presetIds || presetIds.length === 0) return '';
  const orderedIds = sortPresetsChronologically(presetIds).slice(0, MAX_PRESETS_PER_MESSAGE);
  const presets = orderedIds
    .map((id) => getPresetById(id))
    .filter((p): p is NonNullable<ReturnType<typeof getPresetById>> => Boolean(p));
  if (presets.length === 0) return '';

  if (presets.length === 1) {
    const p = presets[0];
    const instr = presetInstruction(p, hasQuotedText);
    return `### Active Preset Rule (${p.label})\n${instr}`;
  }

  const lines = presets.map((p, idx) => {
    const instr = presetInstruction(p, hasQuotedText);
    return `${idx + 1}. ### ${p.heading}\n   ${instr}`;
  });
  return `### Active Preset Rules (${presets.length} angles — answer in this EXACT order under matching ### Headings giving each only what it asks for, with zero repetition)\n${lines.join('\n')}`;
}

/**
 * Cache-friendly prompt ordering:
 * Places static Study Lens + formatting rules + global addendum + Brief directive + preset rules
 * byte-for-byte identically at the TOP of the system prompt, keeping all dynamic PDF context
 * and highlights at the bottom in conversation turns.
 */
export function buildStaticSystemInstruction(params: {
  modePrompt: string;
  pipeline: PipelineSettings;
  briefMode?: boolean;
  presets?: readonly string[];
  hasQuotedText?: boolean;
}): string {
  const sections: string[] = [
    modeForMessage(params.modePrompt.trim(), Boolean(params.presets?.length), params.briefMode),
    CORE_FORMATTING_RULES,
  ];
  if (params.pipeline.globalSystemAddendum.trim()) {
    sections.push(params.pipeline.globalSystemAddendum.trim());
  }
  if (params.briefMode) {
    sections.push(params.pipeline.briefInstruction.trim() || BRIEF_MODE_DIRECTIVE);
  }
  const presetRules = buildStaticPresetRulesBlock(params.presets, Boolean(params.hasQuotedText));
  if (presetRules) {
    sections.push(presetRules);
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
  sideQuestionContext?: SideQuestionContext,
  resolvedCropDataUrl?: string | null,
  extraCropImages?: Array<{ label: string; dataUrl: string }>
): { text: string; images: Array<{ label: string; dataUrl: string }> } {
  const sections: string[] = [];
  const images: Array<{ label: string; dataUrl: string }> = [];

  const spannedPages = Array.from(
    new Set([thread.pageNumber, ...(thread.extraAreas ?? []).map((a) => a.page)])
  ).sort((a, b) => a - b);
  const pageLabel =
    spannedPages.length > 1
      ? `Pages ${spannedPages.join(', ')}`
      : `Page ${thread.pageNumber}`;

  const effectiveExcerpt = getEffectiveThreadExcerpt(thread).trim();
  // In a side chat the subject is the part of the AI answer, and the book's highlight only shows where it began
  const targetLines: string[] = [
    sideQuestionContext ? '### ORIGINAL BOOK HIGHLIGHT (background)' : '### HIGHLIGHTED TEXT (the subject)',
  ];
  if (effectiveExcerpt) {
    targetLines.push(
      `Highlighted text on ${pageLabel}:\n"""\n${effectiveExcerpt}\n"""`
    );
  } else if (thread.spot && !extraCropImages?.length) {
    targetLines.push(pageChatTarget(thread, studyContext.besideSpot));
  } else if (thread.type === 'box' || (extraCropImages && extraCropImages.length > 0)) {
    targetLines.push(
      `The reader selected a specific diagram/table/region on ${pageLabel} (attached as image(s)).`
    );
  }

  if (studyContext.contextRadius !== 'highlight_only') {
    if (studyContext.surroundingContext.trim()) {
      const text = (sideQuestionContext ? studyContext.surroundingContext : (studyContext.markedContext ?? studyContext.surroundingContext)).trim();
      sections.push(`### SURROUNDING TEXT (background only)\n${backgroundNote(text)}\n"""\n${text}\n"""`);
    } else if (studyContext.usedFullPageFallback) {
      sections.push(
        '### SURROUNDING TEXT (background only)\n(Sparse or image-only page — rely on attached image(s) and broader lesson context.)'
      );
    }
  }

  const lessonLines: string[] = [
    `### LESSON (background only · ${studyContext.pageRangeLabel})`,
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
  // The page first and the subject next to the question, because what stands last weighs most
  sections.push(lessonLines.join('\n'), targetLines.join('\n'));

  if (sideQuestionContext) {
    sections.push(
      [
        '### PART OF AN AI ANSWER THAT THE READER HIGHLIGHTED (the subject)',
        ...sideQuestionContext.ancestorQuotes.map(
          (quote, index) => `Ancestor AI excerpt (L${index + 1}):\n"""\n${quote}\n"""`
        ),
        `The AI answer around it, only as background:\n"""\n${sideQuestionContext.parentReplyExcerpt}\n"""`,
        `The highlighted text, which the reader is asking about:\n"""\n${sideQuestionContext.quotedText}\n"""`,
      ].join('\n\n')
    );
  }

  if (studyContext.usedFullPageFallback && studyContext.fullPageFallbackDataUrl) {
    images.push({
      label: `Image — Full page for lesson context (Page ${studyContext.pageNumber}):`,
      dataUrl: studyContext.fullPageFallbackDataUrl,
    });
  }
  const effectiveCropDataUrl = resolvedCropDataUrl ?? thread.cropDataUrl;
  if (effectiveCropDataUrl && effectiveCropDataUrl.startsWith('data:')) {
    images.push({
      label: 'Image — Specific highlighted/boxed area the user is asking about:',
      dataUrl: effectiveCropDataUrl,
    });
  }
  if (Array.isArray(extraCropImages)) {
    for (const img of extraCropImages) {
      if (img?.dataUrl && img.dataUrl.startsWith('data:')) {
        images.push(img);
      }
    }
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
): { config: Record<string, unknown> | undefined; clampedLevel: ThinkingLevel | undefined } {
  if (reasoningLevel === 'auto') return { config: undefined, clampedLevel: undefined };
  const spec = getModelCapabilities('gemini', modelId);
  const clamped = clampThinkingForCapability('gemini', modelId, reasoningLevel);
  if (!clamped || spec.thinkingParamType === 'none') {
    return { config: undefined, clampedLevel: undefined };
  }

  if (spec.thinkingParamType === 'gemini_thinking_level') {
    const levelMap: Record<ThinkingLevel, string> = {
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
      xhigh: spec.supportedThinkingLevels.includes('xhigh') ? 'XHIGH' : 'HIGH',
    };
    return {
      config: { thinkingLevel: levelMap[clamped] },
      clampedLevel: clamped,
    };
  }

  if (spec.thinkingParamType === 'gemini_thinking_budget') {
    const budgetMap: Record<ThinkingLevel, number> = {
      low: 1024,
      medium: 4096,
      high: 8192,
      xhigh: 16384,
    };
    return {
      config: { thinkingBudget: budgetMap[clamped] },
      clampedLevel: clamped,
    };
  }

  return { config: undefined, clampedLevel: undefined };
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
  sideQuestionContext?: SideQuestionContext;
  resolvedCropDataUrl?: string | null;
  extraCropImages?: Array<{ label: string; dataUrl: string }>;
  presetsInSystemPrompt?: boolean;
  bare?: boolean;
}): UnifiedConversationTurn[] {
  const { text: contextText, images } = params.bare
    ? { text: '', images: [] }
    : buildDynamicContextBlock(
        params.thread,
        params.studyContext,
        params.sideQuestionContext,
        params.resolvedCropDataUrl,
        params.extraCropImages
      );

  // Presets that already stand in the system prompt (for cache hits) are only pointed at here.
  const currentTurn = formatUserTurnForApi({
    text: params.userText,
    presets: params.presets,
    quotedText: params.quotedText,
    subject: params.sideQuestionContext?.quotedText ?? getEffectiveThreadExcerpt(params.thread),
    presetsAbove: params.presetsInSystemPrompt,
    bare: params.bare,
  });

  const turns: UnifiedConversationTurn[] = [];
  if (params.history.length === 0) {
    turns.push({
      role: 'user',
      text: contextText ? `${contextText}\n\nReader question:\n${currentTurn}` : currentTurn,
      images,
    });
    return turns;
  }

  let contextAttached = !contextText;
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
  relaySession?: RelaySessionReceipt;
  text: string;
  model: string;
  resolvedThinking?: string;
  providerId: string;
  providerLabel: string;
  agentId: string;
  groundingSources: GroundingSource[];
  inputTokens?: number;
  cachedTokens?: number;
  thinkingTokens?: number;
  outputTokens?: number;
  tokens?: MessageTokenUsage;
  estimatedCostUsd?: number;
  costTier?: 'free' | 'paid' | 'relay';
}

/**
 * Dispatches a single direct API request (streaming or non-streaming) to any supported provider.
 */
/** The model name the provider says it ran, which can differ from the one asked for (e.g. `-latest` names). */
const reportServedModel = (served: string, requested: string): string =>
  served.trim().replace(/^models\//, '') || requested;

async function executeDirectProviderCall(params: {
  provider: ProviderConfig;
  modelId: string;
  systemInstruction: string;
  turns: UnifiedConversationTurn[];
  pipeline: PipelineSettings;
  briefMode?: boolean;
  explicitThinkingLevel?: 'auto' | ThinkingLevel;
  useWebSearch: boolean;
  isFreeTierOverride?: boolean;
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
    isFreeTierOverride,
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
  const modelCaps = getModelCapabilities(provider.kind, cleanModel);
  const rawReasoning = resolveReasoningLevel(pipeline, briefMode, explicitThinkingLevel);
  const clampedThinking = clampThinkingForCapability(provider.kind, cleanModel, rawReasoning);
  const reasoningLevel: 'auto' | ThinkingLevel = clampedThinking ?? 'auto';
  const stream = Boolean(pipeline.streamingEnabled && onTokenDelta);
  const agentId = `api:${provider.id}:${cleanModel}`;
  const providerLabel = provider.label || PROVIDER_CATALOG[provider.kind].defaultLabel;
  const includeImages = modelCaps.supportsVision;
  const effectiveIsFreeTier =
    isFreeTierOverride !== undefined ? isFreeTierOverride : isFreeTierProvider(provider, cleanModel);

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
    const { config: thinkingCfg, clampedLevel: geminiThinkingLevel } = buildGeminiThinkingConfig(
      cleanModel,
      reasoningLevel
    );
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
    if (useWebSearch && modelCaps.supportsWebSearch) {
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
      const groundingRejected =
        useWebSearch && effectiveIsFreeTier && isFreeTierGroundingError(message);
      await recordApiCallOutcome({
        providerId: provider.id,
        modelId: cleanModel,
        apiKey: cleanKey,
        timezone,
        headers: response.headers,
        errorStatus: response.status,
        errorMessage: message,
        limitSource,
        freeTierGroundingRejected: groundingRejected,
      });
      if (groundingRejected) {
        throw new AiPipelineError(
          `HTTP ${response.status}: Gemini Free API rejected Web Search grounding (${message || 'unsupported on free tier'}).`,
          'rate_limit',
          { status: response.status, limitSource: 'free_tier_grounding' }
        );
      }
      throw classifyHttpError(response.status, message, cleanModel, retryAfter, limitSource);
    }

    let fullText = '';
    const seenUris = new Set<string>();
    const groundingSources: GroundingSource[] = [];
    let inputTokens = 0;
    let cachedTokens = 0;
    let thinkingTokens = 0;
    let outputTokens = 0;

    let servedModel = '';

    const extractGeminiChunk = (chunk: {
      modelVersion?: string;
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        cachedContentTokenCount?: number;
        thoughtsTokenCount?: number;
        candidatesTokenCount?: number;
      };
    }) => {
      if (chunk.modelVersion) servedModel = chunk.modelVersion;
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
      if (chunk.usageMetadata?.cachedContentTokenCount) {
        cachedTokens = chunk.usageMetadata.cachedContentTokenCount;
      }
      if (chunk.usageMetadata?.thoughtsTokenCount) {
        thinkingTokens = chunk.usageMetadata.thoughtsTokenCount;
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

    const tokens: MessageTokenUsage = {
      input: inputTokens,
      cached: cachedTokens,
      thinking: thinkingTokens,
      output: outputTokens,
    };
    const { costUsd, costTier } = estimateMessageCostUsd({
      providerKind: provider.kind,
      modelId: cleanModel,
      tokens,
      isFreeTier: effectiveIsFreeTier,
    });

    await recordApiCallOutcome({
      providerId: provider.id,
      modelId: cleanModel,
      apiKey: cleanKey,
      timezone,
      headers: response.headers,
      inputTokens,
      cachedTokens,
      thinkingTokens,
      outputTokens,
    });
    recordSessionCall({ costTier, tokens, estimatedCostUsd: costUsd });

    return {
      text: trimmedText,
      model: reportServedModel(servedModel, cleanModel),
      resolvedThinking: geminiThinkingLevel,
      providerId: provider.id,
      providerLabel,
      agentId,
      groundingSources,
      inputTokens,
      cachedTokens,
      thinkingTokens,
      outputTokens,
      tokens,
      estimatedCostUsd: costUsd,
      costTier,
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

    const supportsAnthropicThinking = modelCaps.thinkingParamType === 'anthropic_thinking';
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
        apiKey: cleanKey,
        timezone,
        headers: response.headers,
        errorStatus: response.status,
        errorMessage: message,
        limitSource,
      });
      throw classifyHttpError(response.status, message, cleanModel, retryAfter, limitSource);
    }

    let fullText = '';
    let servedModel = '';
    let inputTokens = 0;
    let cachedTokens = 0;
    let outputTokens = 0;

    if (stream && response.body) {
      await readSseStream(response.body, (dataStr) => {
        try {
          const evt = JSON.parse(dataStr) as {
            type?: string;
            delta?: { type?: string; text?: string };
            message?: {
              model?: string;
              usage?: { input_tokens?: number; cache_read_input_tokens?: number };
            };
            usage?: { output_tokens?: number };
          };
          if (evt.message?.model) servedModel = evt.message.model;
          if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta' && evt.delta.text) {
            fullText += evt.delta.text;
            onTokenDelta?.(fullText);
          } else if (evt.type === 'message_start' && evt.message?.usage) {
            if (evt.message.usage.input_tokens) inputTokens = evt.message.usage.input_tokens;
            if (evt.message.usage.cache_read_input_tokens) {
              cachedTokens = evt.message.usage.cache_read_input_tokens;
            }
          } else if (evt.type === 'message_delta' && evt.usage?.output_tokens) {
            outputTokens = evt.usage.output_tokens;
          }
        } catch {
          // ignore keepalive frames
        }
      });
    } else {
      const payload = (await response.json()) as {
        model?: string;
        content?: Array<{ type?: string; text?: string }>;
        usage?: {
          input_tokens?: number;
          cache_read_input_tokens?: number;
          output_tokens?: number;
        };
      };
      servedModel = payload.model ?? '';
      fullText = (payload.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');
      inputTokens = payload.usage?.input_tokens ?? 0;
      cachedTokens = payload.usage?.cache_read_input_tokens ?? 0;
      outputTokens = payload.usage?.output_tokens ?? 0;
    }

    const trimmedText = fullText.trim();
    if (!trimmedText) {
      throw new AiPipelineError('Anthropic returned an empty response.', 'api_error');
    }

    const tokens: MessageTokenUsage = {
      input: inputTokens,
      cached: cachedTokens,
      thinking: 0,
      output: outputTokens,
    };
    const { costUsd, costTier } = estimateMessageCostUsd({
      providerKind: provider.kind,
      modelId: cleanModel,
      tokens,
      isFreeTier: effectiveIsFreeTier,
    });

    await recordApiCallOutcome({
      providerId: provider.id,
      modelId: cleanModel,
      apiKey: cleanKey,
      timezone,
      headers: response.headers,
      inputTokens,
      cachedTokens,
      outputTokens,
    });
    recordSessionCall({ costTier, tokens, estimatedCostUsd: costUsd });

    return {
      text: trimmedText,
      model: reportServedModel(servedModel, cleanModel),
      resolvedThinking: thinkingBudget ? reasoningLevel : undefined,
      providerId: provider.id,
      providerLabel,
      agentId,
      groundingSources: [],
      inputTokens,
      cachedTokens,
      thinkingTokens: 0,
      outputTokens,
      tokens,
      estimatedCostUsd: costUsd,
      costTier,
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

  let appliedOpenAiThinking: ThinkingLevel | undefined;
  if (reasoningLevel !== 'auto' && modelCaps.thinkingParamType !== 'none') {
    if (modelCaps.thinkingParamType === 'deepseek_thinking') {
      body.thinking = { type: reasoningLevel === 'low' ? 'disabled' : 'enabled' };
      appliedOpenAiThinking = reasoningLevel;
    } else if (modelCaps.thinkingParamType === 'openai_reasoning_effort') {
      const clampedEffort =
        reasoningLevel === 'low' ? 'low' : reasoningLevel === 'medium' ? 'medium' : 'high';
      body.reasoning_effort = clampedEffort;
      appliedOpenAiThinking = clampedEffort;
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
      apiKey: cleanKey,
      timezone,
      headers: response.headers,
      errorStatus: response.status,
      errorMessage: message,
      limitSource,
    });
    throw classifyHttpError(response.status, message, cleanModel, retryAfter, limitSource);
  }

  let fullText = '';
  let servedModel = '';
  let inputTokens = 0;
  let cachedTokens = 0;
  let thinkingTokens = 0;
  let outputTokens = 0;
  const groundingSources: GroundingSource[] = [];
  const seenUris = new Set<string>();

  type OpenAiUsagePayload = {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };

  if (stream && response.body) {
    await readSseStream(response.body, (dataStr) => {
      if (dataStr === '[DONE]') return;
      try {
        const chunk = JSON.parse(dataStr) as {
          model?: string;
          choices?: Array<{
            delta?: { content?: string };
            message?: { content?: string };
          }>;
          usage?: OpenAiUsagePayload;
          citations?: string[];
        };
        if (chunk.model) servedModel = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
        if (typeof delta === 'string' && delta) {
          fullText += delta;
          onTokenDelta?.(fullText);
        }
        if (chunk.usage?.prompt_tokens) inputTokens = chunk.usage.prompt_tokens;
        if (chunk.usage?.prompt_tokens_details?.cached_tokens) {
          cachedTokens = chunk.usage.prompt_tokens_details.cached_tokens;
        }
        if (chunk.usage?.completion_tokens_details?.reasoning_tokens) {
          thinkingTokens = chunk.usage.completion_tokens_details.reasoning_tokens;
        }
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
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: OpenAiUsagePayload;
      citations?: string[];
    };
    servedModel = payload.model ?? '';
    fullText = payload.choices?.[0]?.message?.content ?? '';
    inputTokens = payload.usage?.prompt_tokens ?? 0;
    cachedTokens = payload.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    thinkingTokens = payload.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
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

  const tokens: MessageTokenUsage = {
    input: inputTokens,
    cached: cachedTokens,
    thinking: thinkingTokens,
    output: outputTokens,
  };
  const { costUsd, costTier } = estimateMessageCostUsd({
    providerKind: provider.kind,
    modelId: cleanModel,
    tokens,
    isFreeTier: effectiveIsFreeTier,
  });

  await recordApiCallOutcome({
    providerId: provider.id,
    modelId: cleanModel,
    apiKey: cleanKey,
    timezone,
    headers: response.headers,
    inputTokens,
    cachedTokens,
    thinkingTokens,
    outputTokens,
  });
  recordSessionCall({ costTier, tokens, estimatedCostUsd: costUsd });

  return {
    text: trimmedText,
    model: reportServedModel(servedModel, cleanModel),
    resolvedThinking: appliedOpenAiThinking,
    providerId: provider.id,
    providerLabel,
    agentId,
    groundingSources,
    inputTokens,
    cachedTokens,
    thinkingTokens,
    outputTokens,
    tokens,
    estimatedCostUsd: costUsd,
    costTier,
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
  triggers: Record<FallbackTrigger, boolean>,
  isPrimaryRelay = false
): boolean {
  if (err.code === 'aborted') return false;
  // Whenever Auto-Failover is enabled, EVERY PC Relay failure (DOM_SWITCH_FAILED,
  // COMPOSER_NOT_FOUND, SEND_FAILED, PROMPT_FILL_FAILED, timeout, offline, etc.)
  // must advance to the next model in the fallback chain instead of halting on the
  // manual recovery card.
  if (
    isPrimaryRelay ||
    err.code === 'model_unavailable' ||
    err.code === 'dom_switch_failed' ||
    err.code === 'relay_offline' ||
    Boolean(err.relayErrorCode)
  ) {
    return true;
  }
  // Special case: Gemini Free API rejected Google Search grounding -> fail over cleanly to web-capable entry
  if (err.limitSource === 'free_tier_grounding') return true;
  // Never fail over on 400 client parameter errors or missing key when user didn't configure key
  if (err.code === 'billing' || err.status === 400 || err.status === 402) {
    return false;
  }
  // Missing / unsupported / restricted model endpoint: always eligible (model is put on cooldown)
  if (err.status === 404 || err.code === 'not_found') return true;
  if (err.status === 503 && triggers.http_503) return true;
  if ((err.status === 429 || err.code === 'rate_limit') && triggers.http_429) return true;
  if (err.status === 529 && triggers.http_529) return true;
  if (err.status && err.status >= 500 && triggers.http_5xx) return true;
  if (err.code === 'timeout' && triggers.timeout) return true;
  if (err.code === 'network' && triggers.http_5xx) return true;
  // If a primary key is missing or 401/403 and another failover slot has a valid key/relay, allow failover when enabled
  if ((err.code === 'auth' || err.code === 'missing_key') && triggers.http_429) {
    return true;
  }
  return false;
}

function formatFailoverBadgeReason(err: AiPipelineError): string {
  if (err.limitSource === 'free_tier_grounding') return 'No Free Search';
  if (err.relayErrorCode) {
    const tag = err.errorDetail?.match(/\[(?:url|path)=[^\]]*\]\s*$/)?.[0];
    const label = RELAY_FAILURE_LABELS[err.relayErrorCode] ?? err.relayErrorCode;
    return tag ? `${label} ${tag}` : label;
  }
  if (err.status === 503) return '503';
  if (err.status === 429 || err.code === 'rate_limit') return '429';
  if (err.status === 529) return '529';
  if (err.status === 401 || err.status === 403 || err.code === 'auth') return `${err.status || 401}`;
  if (err.code === 'timeout') return 'Timeout';
  if (err.code === 'relay_offline') return 'Offline';
  if (err.code === 'network') return 'Network';
  if (err.status) return `${err.status}`;
  return 'Error';
}

function formatShortTargetLabel(params: {
  isRelay: boolean;
  modelId: string;
  provider?: ProviderConfig;
  isFreeTier?: boolean;
  relayModel?: NativeRelayModel;
}): string {
  if (params.isRelay) {
    const rm = params.relayModel && params.relayModel !== 'gemini_auto'
      ? ` ${formatCompactModelName('', params.relayModel)}`
      : '';
    return `PC Relay${rm}`;
  }
  const shortModel = formatCompactModelName(params.modelId);
  if (params.provider?.kind === 'gemini' && params.isFreeTier) {
    return `${shortModel} Free`;
  }
  if (params.provider?.kind === 'groq') return `Groq · ${shortModel}`;
  if (params.provider?.kind === 'openrouter') return `OR · ${shortModel}`;
  return shortModel;
}

export interface ResolvedFailoverTarget {
  entryId: string;
  agentId: string;
  provider?: ProviderConfig;
  modelId: string;
  label: string;
  shortLabel: string;
  isRelay: boolean;
  relayModel?: NativeRelayModel;
  relayModelChoice?: RelayModelChoice;
  relayThinkingChoice?: ThinkingSelection | null;
  thinkingOverride?: ThinkingLevel;
  supportsVision: boolean;
  supportsWebSearch: boolean;
  supportsFreeTierWebSearch: boolean;
  isFreeTier: boolean;
}

const toNativeRelayModel = (choice: RelayModelChoice): NativeRelayModel =>
  choice === 'pc_default' || choice === 'extension_default' || choice === 'tab_default'
    ? 'gemini_auto'
    : choice;

/** Two relay steps with different models are different attempts, although they share one agent ID. */
const attemptKey = (agentId: string, relayModel?: string): string =>
  agentId === PC_RELAY_AGENT_ID ? `${agentId}:${relayModel ?? 'gemini_auto'}` : agentId;

/** Another relay model can only help when this model was the problem, not the PC or the connection. */
/** Last-resort limit only. `executePcRelayJob` decides when Gemini or the PC has really failed. */
const RELAY_SAFETY_LIMIT_SEC = 60 * 60;

const RELAY_FAILURE_LABELS: Record<string, string> = {
  GEMINI_ERROR: 'Gemini error',
  NO_RESPONSE: 'Gemini did not answer',
  EMPTY_REPLY: 'Empty answer',
  PC_SILENT: 'PC stopped responding',
  TIMEOUT: 'Timeout',
};

const isRelayModelFailure = (err: AiPipelineError): boolean =>
  err.code === 'rate_limit' || err.code === 'model_unavailable' || err.code === 'dom_switch_failed';

/**
 * Resolves a single `FailoverChainEntry` (including auto-resolved slots like `secondary_free`
 * and `paid_api`) into a concrete callable target, or `null` if no credentials/provider exist.
 */
function resolveFailoverEntryToTarget(
  entry: FailoverChainEntry,
  settings: AppSettings,
  requiresVision: boolean,
  localTier: SmartRouterTier = 'quick'
): ResolvedFailoverTarget | null {
  const prefs = settings.preferences;
  if (!entry.enabled) return null;

  const slotThinking = entry.thinkingLevel ?? entry.thinking;

  if (entry.slotKind === 'pc_relay' || entry.agentId === PC_RELAY_AGENT_ID) {
    if (!prefs.pcRelay.enabled || !prefs.pcRelay.pairingToken.trim()) return null;

    const pick =
      entry.relayModel ??
      (prefs.pcRelay.overrideMode === 'extension_default' ||
      prefs.pcRelay.overrideMode === 'tab_default'
        ? prefs.pcRelay.overrideMode
        : prefs.activeRelayModel);
    const { model: effectiveRelayChoice, thinking: effectiveRelayThinking } = resolveRelayPick(
      pick,
      slotThinking === 'auto'
        ? resolveAutoSmartThinking(localTier, prefs.smartRouter, 'relay')
        : (slotThinking ?? prefs.pcRelay.defaultThinkingChoice),
      localTier,
      prefs.smartRouter
    );
    const nativeModel = toNativeRelayModel(effectiveRelayChoice);

    return {
      entryId: entry.id,
      agentId: PC_RELAY_AGENT_ID,
      modelId: effectiveRelayChoice,
      label: entry.label || 'PC Relay · Gemini Web',
      shortLabel: formatShortTargetLabel({
        isRelay: true,
        modelId: effectiveRelayChoice,
        relayModel: nativeModel,
      }),
      isRelay: true,
      relayModel: nativeModel,
      relayModelChoice: effectiveRelayChoice,
      relayThinkingChoice: effectiveRelayThinking,
      thinkingOverride: effectiveRelayThinking ?? undefined,
      supportsVision: false,
      supportsWebSearch: true,
      supportsFreeTierWebSearch: true,
      isFreeTier: true,
    };
  }

  let provider: ProviderConfig | undefined;
  let modelId = entry.modelId?.trim() || '';

  if (entry.agentId) {
    const parsed = parseAgentId(entry.agentId);
    if (parsed?.category === 'api') {
      provider = prefs.providers.find((p) => p.id === parsed.providerId && p.enabled);
      modelId = modelId || parsed.modelId;
    }
  }

  if (!provider && entry.slotKind === 'gemini_free') {
    provider = prefs.providers.find(
      (p) => p.kind === 'gemini' && p.enabled && Boolean(p.apiKey.trim())
    );
    modelId = modelId || 'gemini-4-hydrogen';
  } else if (!provider && entry.slotKind === 'secondary_free') {
    // Auto-active as soon as user adds a Groq or OpenRouter API key
    provider = prefs.providers.find(
      (p) => (p.kind === 'groq' || p.kind === 'openrouter') && p.enabled && Boolean(p.apiKey.trim())
    );
    if (provider) {
      const candidateModels = [
        ...provider.models.map((m) => m.id),
        ...(provider.customModelIds ?? []),
      ];
      if (requiresVision) {
        modelId =
          candidateModels.find((id) => getModelCapabilities(provider!.kind, id).supportsVision) ||
          candidateModels[0] ||
          '';
      } else {
        modelId = candidateModels[0] || '';
      }
    }
  } else if (!provider && entry.slotKind === 'paid_api') {
    provider = prefs.providers.find(
      (p) =>
        p.enabled &&
        Boolean(p.apiKey.trim()) &&
        (p.billingTier === 'paid' ||
          p.kind === 'openai' ||
          p.kind === 'anthropic' ||
          p.kind === 'deepseek' ||
          p.kind === 'xai' ||
          p.kind === 'mistral')
    );
    if (provider) {
      const candidateModels = [
        ...provider.models.map((m) => m.id),
        ...(provider.customModelIds ?? []),
      ];
      modelId =
        (requiresVision
          ? candidateModels.find((id) => getModelCapabilities(provider!.kind, id).supportsVision)
          : candidateModels[0]) ||
        candidateModels[0] ||
        '';
    }
  }

  if (!provider || !modelId) return null;
  if (provider.kind !== 'custom_openai' && !provider.apiKey.trim()) return null;

  const caps = getModelCapabilities(provider.kind, modelId);
  const isFree =
    entry.slotKind === 'paid_api'
      ? false
      : entry.isFreeTier !== undefined
        ? entry.isFreeTier
        : isFreeTierProvider(provider, modelId);

  let resolvedDirectThinking: ThinkingLevel | undefined;
  if (slotThinking === 'auto') {
    const autoTierThinking = resolveAutoSmartThinking(localTier, prefs.smartRouter, 'api');
    resolvedDirectThinking =
      clampThinkingForCapability(provider.kind, modelId, autoTierThinking) ?? undefined;
  } else if (slotThinking) {
    resolvedDirectThinking =
      clampThinkingForCapability(provider.kind, modelId, slotThinking) ?? undefined;
  }

  return {
    entryId: entry.id,
    agentId: makeApiAgentId(provider.id, modelId),
    provider,
    modelId,
    label: entry.label || `${provider.label} / ${modelId}`,
    shortLabel: formatShortTargetLabel({
      isRelay: false,
      modelId,
      provider,
      isFreeTier: isFree,
    }),
    isRelay: false,
    thinkingOverride: resolvedDirectThinking,
    supportsVision: caps.supportsVision,
    supportsWebSearch: caps.supportsWebSearch,
    supportsFreeTierWebSearch: caps.supportsFreeTierWebSearch,
    isFreeTier: isFree,
  };
}

/**
 * Checks whether a candidate target passes pre-flight capability & cooldown guards.
 */
function checkCandidatePreFlight(
  target: ResolvedFailoverTarget,
  opts: {
    requiresVision: boolean;
    useWebSearch: boolean;
    skipFreeGeminiOnWebSearch?: boolean;
    relayPresence?: RelayPresenceStatus;
    ignoreCooldown?: boolean;
  }
): { eligible: boolean; skipReason?: string } {
  if (opts.requiresVision && !target.supportsVision) {
    return { eligible: false, skipReason: 'no-vision' };
  }
  if (opts.useWebSearch && !target.supportsWebSearch) {
    return { eligible: false, skipReason: 'no-search' };
  }
  if (
    opts.useWebSearch &&
    !target.isRelay &&
    target.provider?.kind === 'gemini' &&
    target.isFreeTier &&
    (!target.supportsFreeTierWebSearch ||
      opts.skipFreeGeminiOnWebSearch ||
      isFreeTierGroundingRejected(target.provider.id))
  ) {
    return { eligible: false, skipReason: 'free-no-search' };
  }
  if (target.isRelay && opts.relayPresence === 'offline') {
    return { eligible: false, skipReason: 'relay-offline' };
  }
  if (!opts.ignoreCooldown && !target.isRelay && target.provider) {
    const cd = getActiveModelCooldown(target.provider.id, target.modelId, target.provider.apiKey);
    if (cd.active) {
      return { eligible: false, skipReason: cd.reason };
    }
  }
  return { eligible: true };
}

/**
 * Finds the next eligible enabled entry in the Auto-Failover chain for 1-tap
 * "Try Next in Chain" when Auto-Failover is OFF (or after a single-model failure).
 */
export function findNextEligibleFailoverCandidate(params: {
  settings: AppSettings;
  attemptedAgentIds: readonly string[];
  requiresVision: boolean;
  useWebSearch: boolean;
  relayPresence?: RelayPresenceStatus;
  tier?: SmartRouterTier;
}): ResolvedFailoverTarget | null {
  const { settings, attemptedAgentIds, requiresVision, useWebSearch, relayPresence } = params;
  const fallback = settings.preferences.fallback;
  const entries = fallback.entries ?? [];
  const attempted = new Set(attemptedAgentIds);

  for (const entry of entries) {
    const target = resolveFailoverEntryToTarget(entry, settings, requiresVision, params.tier);
    if (!target || attempted.has(target.agentId)) continue;
    const pre = checkCandidatePreFlight(target, {
      requiresVision,
      useWebSearch,
      skipFreeGeminiOnWebSearch: fallback.skipFreeGeminiOnWebSearch,
      relayPresence,
    });
    if (pre.eligible) return target;
  }
  return null;
}

/**
 * Optional tiny Direct-API AI Question Triage classifier (default OFF).
 * Sends a minimal non-streaming call (`maxOutputTokens: 16`, 6s timeout) to tag
 * `Quick` / `Standard` / `Deep` so MarginMD Router can dispatch to user-mapped pairs.
 */
export async function runAiQuestionTriage(params: {
  settings: AppSettings;
  selectedText: string;
  userText: string;
  presets?: readonly string[];
  signal?: AbortSignal;
}): Promise<SmartRouterTier | null> {
  const { settings, selectedText, userText, presets, signal } = params;
  const prefs = settings.preferences;
  if (!prefs.smartRouter.routerEnabled || !prefs.smartRouter.aiQuestionTriageEnabled) {
    return null;
  }

  // Pick configured triage agent, or fastest available Gemini / Direct API agent with key
  let provider: ProviderConfig | undefined;
  let modelId = '';
  const requested = prefs.smartRouter.triageAgentId?.trim();
  if (requested) {
    const parsed = parseAgentId(requested);
    if (parsed?.category === 'api') {
      provider = prefs.providers.find((p) => p.id === parsed.providerId && p.enabled);
      modelId = parsed.modelId;
    }
  }
  if (!provider) {
    provider = prefs.providers.find(
      (p) => p.kind === 'gemini' && p.enabled && Boolean(p.apiKey.trim())
    );
    modelId = 'gemini-3.5-flash-lite';
  }
  if (!provider) {
    provider = prefs.providers.find(
      (p) => p.enabled && (Boolean(p.apiKey.trim()) || p.kind === 'custom_openai')
    );
    modelId = provider?.models[0]?.id || '';
  }
  if (!provider || !modelId) return null;

  const tCtrl = createTimeoutController(signal, 6000);
  try {
    const snippet = selectedText.trim().slice(0, 320);
    const question = userText.trim().slice(0, 260);
    const presetStr = presets && presets.length > 0 ? `Presets: ${presets.join(', ')}` : '';
    const prompt = [
      'Classify this study question complexity into exactly one word: Quick, Standard, or Deep.',
      '- Quick: single fact, definition, mnemonic, brief clarification.',
      '- Standard: explanation, mechanism, clinical correlation, table summary.',
      '- Deep: multi-step diagnostic synthesis, complex differential reconciliation, tricky vignette.',
      presetStr,
      snippet ? `Highlight: "${snippet}"` : '',
      question ? `Question: "${question}"` : '',
      'Reply with ONLY one word: Quick, Standard, or Deep.',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await executeDirectProviderCall({
      provider,
      modelId,
      systemInstruction:
        'You are a fast question-complexity classifier. Output strictly one word: Quick, Standard, or Deep.',
      turns: [{ role: 'user', text: prompt }],
      pipeline: {
        ...prefs.pipeline,
        streamingEnabled: false,
        reasoningPreference: 'low',
        maxOutputTokens: 16,
      },
      briefMode: false,
      explicitThinkingLevel: 'auto',
      useWebSearch: false,
      signal: tCtrl.signal,
      timezone: prefs.limits.dailyResetTimezone,
    });
    const out = res.text.trim().toLowerCase();
    if (out.includes('deep')) return 'deep';
    if (out.includes('standard')) return 'standard';
    if (out.includes('quick')) return 'quick';
    return null;
  } catch {
    return null;
  } finally {
    tCtrl.cleanup();
  }
}

/**
 * Sends one self-contained prompt to a chosen API model, without the study context,
 * presets or automatic failover used for chat threads.
 */
export async function runPlainPrompt(params: {
  settings: AppSettings;
  providerId: string;
  modelId: string;
  prompt: string;
  thinking?: 'auto' | ThinkingLevel;
  signal?: AbortSignal;
}): Promise<SingleCallResult> {
  const { settings, providerId, modelId, prompt, signal } = params;
  const prefs = settings.preferences;
  const provider = prefs.providers.find((p) => p.id === providerId && p.enabled);
  if (!provider) {
    throw new AiPipelineError('The selected AI provider is not available.', 'missing_key');
  }
  const tCtrl = createTimeoutController(signal, 300_000);
  try {
    return await executeDirectProviderCall({
      provider,
      modelId,
      systemInstruction: 'Follow the instructions in the message exactly.',
      turns: [{ role: 'user', text: prompt }],
      // Long lessons need more room than a chat reply; some providers default to 4096.
      pipeline: { ...prefs.pipeline, maxOutputTokens: 16_000 },
      briefMode: false,
      explicitThinkingLevel: params.thinking ?? 'auto',
      useWebSearch: false,
      signal: tCtrl.signal,
      timezone: prefs.limits.dailyResetTimezone,
    });
  } catch (err) {
    if (tCtrl.didTimeout()) throw new AiPipelineError('The model took too long to answer.', 'timeout');
    throw err;
  } finally {
    tCtrl.cleanup();
  }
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
  /** Without the highlight, the page and their pictures */
  bare?: boolean;
  explicitThinkingLevel?: 'auto' | ThinkingLevel;
  relayRequestedModel?: RelayModelChoice;
  relayRequestedThinking?: ThinkingSelection | null;
  routingMode?: string;
  useWebSearch: boolean;
  requiresVision?: boolean;
  resolvedCropDataUrl?: string | null;
  extraCropImages?: Array<{ label: string; dataUrl: string }>;
  disableFallback?: boolean;
  relayPresence?: RelayPresenceStatus;
  skipAgentIds?: readonly string[];
  sideQuestionContext?: SideQuestionContext;
  signal?: AbortSignal;
  onTokenDelta?: (fullTextSoFar: string) => void;
  onStatusNotice?: (notice: string | null) => void;
  /** Fires with the agent actually being executed (primary first, then each failover hop) */
  onActiveAgent?: (agentId: string, label: string) => void;
  /** Optional executor injected by PC Relay module so fallback chain can invoke PC Relay cleanly */
  executePcRelay?: (
    prompt: string,
    signal?: AbortSignal,
    relayMeta?: {
      requestedModel?: RelayModelChoice;
      requestedThinking?: ThinkingSelection | null;
      routingMode?: string;
    }
  ) => Promise<{ text: string; resolvedModel: string; resolvedThinking?: string; relaySession?: RelaySessionReceipt }>;
}

export interface DispatchPipelineResult extends SingleCallResult {
  fallbackTriggered: boolean;
  fallbackReason?: string;
  failoverTrail?: FailoverTrailStep[];
  originalAgentId?: string;
  originalAgentLabel?: string;
}

/**
 * Full MarginMD AI Pipeline orchestrator:
 * - Cache-friendly prompt ordering (static Study Lens + preset rules at TOP; dynamic PDF context at bottom)
 * - Capability-aware Auto-Failover across pre-built free-first chain (Vision, Web Search, Free-Tier Grounding, Cooldowns)
 * - Strictly honors Auto-Failover OFF (single selected model only, stops cleanly on error)
 * - Stamps concise failover breadcrumb trail (e.g. `Hydrogen Free (429) → 3.8 Flash Free`)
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
    quotedText,
    briefMode,
    explicitThinkingLevel,
    relayRequestedModel,
    relayRequestedThinking,
    routingMode,
    useWebSearch,
    requiresVision = false,
    resolvedCropDataUrl,
    extraCropImages,
    disableFallback = false,
    relayPresence,
    skipAgentIds = [],
    sideQuestionContext,
    signal,
    onTokenDelta,
    onStatusNotice,
    onActiveAgent,
    executePcRelay,
  } = params;

  const presets = presetsToApply(params.presets, userText);
  const prefs = settings.preferences;
  const pipeline = prefs.pipeline;
  const fallback = prefs.fallback;
  const allowAutoFailover = !disableFallback && fallback.enabled;

  // Cache-friendly static system prompt: Study Lens + formatting rules + global addendum + Brief + static preset rules at TOP
  const systemInstruction = buildStaticSystemInstruction({
    modePrompt,
    pipeline,
    briefMode,
    presets: askPlainly(userText, presets).presets,
    hasQuotedText: Boolean(quotedText?.trim()),
  });

  // Dynamic PDF context + highlight + question at bottom
  const turnParams = {
    thread,
    studyContext,
    history,
    userText,
    presets,
    quotedText,
    briefMode,
    briefInstruction: pipeline.briefInstruction,
    sideQuestionContext,
    resolvedCropDataUrl,
    extraCropImages,
    presetsInSystemPrompt: Boolean(presets && presets.length > 0),
    bare: params.bare,
  };
  const turns = assembleConversationTurns(turnParams);

  const resolveDirectAgent = (agentId: string): ResolvedFailoverTarget | null => {
    const parsed = parseAgentId(agentId);
    if (!parsed) return null;
    if (parsed.category === 'relay') {
      const rawChoice: RelayModelChoice = relayRequestedModel ?? 'gemini_auto';
      const nativeRm = toNativeRelayModel(rawChoice);
      return {
        entryId: 'primary_relay',
        agentId: PC_RELAY_AGENT_ID,
        modelId: rawChoice,
        label: 'PC Relay · Gemini Web',
        shortLabel: formatShortTargetLabel({ isRelay: true, modelId: rawChoice, relayModel: nativeRm }),
        isRelay: true,
        relayModel: nativeRm,
        relayModelChoice: rawChoice,
        supportsVision: false,
        supportsWebSearch: true,
        supportsFreeTierWebSearch: true,
        isFreeTier: true,
      };
    }
    if (parsed.category !== 'api') return null;
    const provider = prefs.providers.find((p) => p.id === parsed.providerId);
    if (!provider) return null;
    const caps = getModelCapabilities(provider.kind, parsed.modelId);
    const isFree = isFreeTierProvider(provider, parsed.modelId);
    return {
      entryId: 'primary_api',
      agentId,
      provider,
      modelId: parsed.modelId,
      label: `${provider.label} / ${parsed.modelId}`,
      shortLabel: formatShortTargetLabel({
        isRelay: false,
        modelId: parsed.modelId,
        provider,
        isFreeTier: isFree,
      }),
      isRelay: false,
      supportsVision: caps.supportsVision,
      supportsWebSearch: caps.supportsWebSearch,
      supportsFreeTierWebSearch: caps.supportsFreeTierWebSearch,
      isFreeTier: isFree,
    };
  };

  const runSingleAttempt = async (
    target: ResolvedFailoverTarget,
    timeoutSec: number,
    isFallbackHop = false,
    isAutoChain = false
  ): Promise<SingleCallResult> => {
    const effectiveTimeoutSec = target.isRelay
      ? RELAY_SAFETY_LIMIT_SEC
      : Math.max(5, timeoutSec);
    const tCtrl = createTimeoutController(signal, effectiveTimeoutSec * 1000);
    try {
      if (target.isRelay) {
        if (!executePcRelay) {
          throw new AiPipelineError('PC Remote Relay is unavailable.', 'relay_offline');
        }
        // The relay supplies history only on a handoff. Never paste earlier image data
        // or duplicate the full transcript into an already live conversation.
        const relayTurns = history.length ? assembleConversationTurns({ ...turnParams, history: [] }) : turns;
        const compiledPrompt = `${systemInstruction}\n\n${relayTurns.map((t) => t.text).join('\n\n')}`;
        const hopRelayModel = isFallbackHop
          ? (target.relayModelChoice ?? 'gemini_auto')
          : relayRequestedModel;
        const hopRelayThinking = isFallbackHop
          ? (target.relayThinkingChoice ?? null)
          : relayRequestedThinking;
        const relayRes = await executePcRelay(compiledPrompt, tCtrl.signal, {
          requestedModel: hopRelayModel,
          requestedThinking: hopRelayThinking,
          routingMode: isAutoChain
            ? 'auto_chain:relay'
            : isFallbackHop
              ? 'failover:relay'
              : routingMode,
        });
        recordSessionCall({ costTier: 'relay', estimatedCostUsd: 0 });
        return {
          text: relayRes.text,
          relaySession: relayRes.relaySession,
          model: relayRes.resolvedModel,
          resolvedThinking: relayRes.resolvedThinking,
          providerId: 'pc_relay',
          providerLabel: 'PC Relay',
          agentId: PC_RELAY_AGENT_ID,
          groundingSources: [],
          estimatedCostUsd: 0,
          costTier: 'relay',
        };
      }
      const hopThinking =
        isFallbackHop && target.thinkingOverride
          ? target.thinkingOverride
          : explicitThinkingLevel;
      return await executeDirectProviderCall({
        provider: target.provider!,
        modelId: target.modelId,
        systemInstruction,
        turns,
        pipeline,
        briefMode,
        explicitThinkingLevel: hopThinking,
        useWebSearch,
        isFreeTierOverride: target.isFreeTier,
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
          `Request timed out after ${effectiveTimeoutSec}s (${target.label}).`,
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

  const localTriage = classifyQuestionTier({
    briefMode,
    selectedText: getEffectiveThreadExcerpt(thread),
    userText,
    presets,
    hasImage: requiresVision,
    threadDepth: history.length,
  });

  // --- Top-level Auto Chain mode: execute the configured Fallback Agent Chain from step #1 ---
  if (primaryAgentId === AUTO_CHAIN_AGENT_ID) {
    const chainEntries = fallback.entries ?? [];
    const autoTrail: FailoverTrailStep[] = [];
    const triedAgents = new Set<string>(skipAgentIds);
    let relayBlocked = triedAgents.has(PC_RELAY_AGENT_ID);
    let lastChainError: AiPipelineError | null = null;
    let firstFailureReason = '';
    let firstAttempted: ResolvedFailoverTarget | null = null;
    let hadRuntimeFailure = false;

    for (const entry of chainEntries) {
      const candidate = resolveFailoverEntryToTarget(
        entry,
        settings,
        requiresVision,
        localTriage.tier
      );
      if (!candidate || (candidate.isRelay && relayBlocked)) continue;
      const candidateKey = attemptKey(candidate.agentId, candidate.relayModelChoice);
      if (triedAgents.has(candidateKey)) continue;

      const pre = checkCandidatePreFlight(candidate, {
        requiresVision,
        useWebSearch,
        skipFreeGeminiOnWebSearch: fallback.skipFreeGeminiOnWebSearch,
        relayPresence,
      });
      if (!pre.eligible) {
        if (pre.skipReason) {
          autoTrail.push({ label: candidate.shortLabel, reason: pre.skipReason });
        }
        continue;
      }

      triedAgents.add(candidateKey);
      if (!firstAttempted) firstAttempted = candidate;
      if (hadRuntimeFailure && firstAttempted) {
        onStatusNotice?.(
          `${firstAttempted.shortLabel} (${firstFailureReason}) → Trying ${candidate.shortLabel}…`
        );
      } else {
        onStatusNotice?.(`Auto Chain → ${candidate.shortLabel}…`);
      }

      try {
        onActiveAgent?.(candidate.agentId, candidate.shortLabel);
        const res = await runSingleAttempt(candidate, fallback.timeoutSeconds, true, true);
        onStatusNotice?.(null);
        const completedTrail: FailoverTrailStep[] = [
          ...autoTrail,
          { label: candidate.shortLabel, reason: 'ok' },
        ];
        return {
          ...res,
          fallbackTriggered: hadRuntimeFailure,
          ...(hadRuntimeFailure
            ? {
                fallbackReason: firstFailureReason,
                originalAgentId: firstAttempted?.agentId,
                originalAgentLabel: firstAttempted?.label,
              }
            : {}),
          ...(autoTrail.length > 0 ? { failoverTrail: completedTrail } : {}),
        };
      } catch (chainErr) {
        if (chainErr instanceof AiPipelineError && chainErr.code === 'aborted') throw chainErr;
        const hopErr =
          chainErr instanceof AiPipelineError
            ? chainErr
            : new AiPipelineError(
                chainErr instanceof Error ? chainErr.message : 'Auto Chain step failed',
                'api_error'
              );
        if (candidate.isRelay && !isRelayModelFailure(hopErr)) relayBlocked = true;
        const reason = formatFailoverBadgeReason(hopErr);
        if (!firstFailureReason) firstFailureReason = reason;
        hadRuntimeFailure = true;
        autoTrail.push({ label: candidate.shortLabel, reason });
        lastChainError = hopErr;
      }
    }

    onStatusNotice?.(null);
    throw (
      lastChainError ??
      new AiPipelineError(
        'Auto Chain has no eligible enabled models right now. Configure an API key or enable steps in Settings → Fallback Agent Chain.',
        'missing_key'
      )
    );
  }

  const primaryResolved = resolveDirectAgent(primaryAgentId);
  if (!primaryResolved) {
    throw new AiPipelineError(
      'Selected AI agent is not configured. Open Settings → APIs to choose a valid agent.',
      'missing_key'
    );
  }

  const trail: FailoverTrailStep[] = [];
  let lastError: AiPipelineError | null = null;
  let skippedPrimaryPreFlight = false;

  // Pre-flight check on primary ONLY when Auto-Failover is ON (when OFF, strictly call the single selected model)
  if (allowAutoFailover) {
    const primaryPre = checkCandidatePreFlight(primaryResolved, {
      requiresVision,
      useWebSearch,
      skipFreeGeminiOnWebSearch: fallback.skipFreeGeminiOnWebSearch,
      relayPresence,
    });
    if (!primaryPre.eligible && primaryPre.skipReason) {
      skippedPrimaryPreFlight = true;
      trail.push({ label: primaryResolved.shortLabel, reason: primaryPre.skipReason });
      lastError = new AiPipelineError(
        `${primaryResolved.label} skipped (${primaryPre.skipReason}).`,
        primaryPre.skipReason === 'relay-offline' ? 'relay_offline' : 'rate_limit',
        {
          limitSource:
            primaryPre.skipReason === 'free-no-search' ? 'free_tier_grounding' : undefined,
        }
      );
    }
  }

  // Primary attempt + short jittered retries (PC Relay does its own single resend)
  if (!skippedPrimaryPreFlight) {
    const maxRetries = !allowAutoFailover || primaryResolved.isRelay ? 0 : fallback.primaryRetries;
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
        onActiveAgent?.(primaryResolved.agentId, primaryResolved.shortLabel);
        const res = await runSingleAttempt(primaryResolved, fallback.timeoutSeconds, false);
        onStatusNotice?.(null);
        return { ...res, fallbackTriggered: false };
      } catch (err) {
        const apiErr =
          err instanceof AiPipelineError
            ? err
            : new AiPipelineError(err instanceof Error ? err.message : 'Unexpected error', 'api_error');
        lastError = apiErr;
        if (apiErr.code === 'aborted') throw apiErr;
        // Never retry avoidable 400 / billing / auth / missing_key / grounding rejection
        if (
          apiErr.code === 'auth' ||
          apiErr.code === 'billing' ||
          apiErr.code === 'missing_key' ||
          apiErr.code === 'not_found' ||
          apiErr.status === 400 ||
          apiErr.limitSource === 'free_tier_grounding'
        ) {
          break;
        }
      }
    }

    if (lastError) {
      trail.push({
        label: primaryResolved.shortLabel,
        reason: formatFailoverBadgeReason(lastError),
      });
    }
  }

  // Capability-Aware Auto-Failover Chain execution (ONLY when Auto-Failover master toggle is ON)
  const chainEntries = fallback.entries ?? [];
  if (
    lastError &&
    allowAutoFailover &&
    chainEntries.length > 0 &&
    shouldTriggerFailover(lastError, fallback.triggers, primaryResolved.isRelay)
  ) {
    const primaryReason = trail[0]?.reason || formatFailoverBadgeReason(lastError);
    const triedAgents = new Set<string>([
      attemptKey(primaryAgentId, primaryResolved.relayModelChoice),
      ...skipAgentIds,
    ]);
    let relayBlocked =
      skipAgentIds.includes(PC_RELAY_AGENT_ID) ||
      (primaryResolved.isRelay && !isRelayModelFailure(lastError));

    for (const entry of chainEntries) {
      const candidate = resolveFailoverEntryToTarget(
        entry,
        settings,
        requiresVision,
        localTriage.tier
      );
      if (!candidate || (candidate.isRelay && relayBlocked)) continue;
      const candidateKey = attemptKey(candidate.agentId, candidate.relayModelChoice);
      if (triedAgents.has(candidateKey)) continue;

      const pre = checkCandidatePreFlight(candidate, {
        requiresVision,
        useWebSearch,
        skipFreeGeminiOnWebSearch: fallback.skipFreeGeminiOnWebSearch,
        relayPresence,
      });
      if (!pre.eligible) {
        continue;
      }

      triedAgents.add(candidateKey);
      onStatusNotice?.(
        `${primaryResolved.shortLabel} (${primaryReason}) → Trying ${candidate.shortLabel}…`
      );
      try {
        onActiveAgent?.(candidate.agentId, candidate.shortLabel);
        const res = await runSingleAttempt(candidate, fallback.timeoutSeconds, true);
        onStatusNotice?.(null);
        const completedTrail: FailoverTrailStep[] = [
          ...trail,
          { label: candidate.shortLabel, reason: 'ok' },
        ];
        return {
          ...res,
          fallbackTriggered: true,
          fallbackReason: primaryReason,
          failoverTrail: completedTrail,
          originalAgentId: primaryAgentId,
          originalAgentLabel: primaryResolved.label,
        };
      } catch (fbErr) {
        if (fbErr instanceof AiPipelineError && fbErr.code === 'aborted') throw fbErr;
        const hopErr =
          fbErr instanceof AiPipelineError
            ? fbErr
            : new AiPipelineError(fbErr instanceof Error ? fbErr.message : 'Failover error', 'api_error');
        if (candidate.isRelay && !isRelayModelFailure(hopErr)) relayBlocked = true;
        trail.push({
          label: candidate.shortLabel,
          reason: formatFailoverBadgeReason(hopErr),
        });
        lastError = hopErr;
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
    ...(prefs.fallback.enabled
      ? (prefs.fallback.entries ?? []).filter((e) => e.enabled && e.agentId).map((e) => e.agentId)
      : []),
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
