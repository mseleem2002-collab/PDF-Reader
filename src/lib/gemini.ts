import type {
  ChatMessage,
  GeminiModelInfo,
  GroundingSource,
  HighlightThread,
  ResolvedStudyContext,
} from '../types';
import { BRIEF_MODE_DIRECTIVE } from './modes';
import { getEffectiveThreadExcerpt } from './pdfTextOrganizer';
import { formatUserTurnForApi } from './presets';
import { sanitizeApiKey } from './settings';

const DIRECT_GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const PROXY_GEMINI_BASE = '/gemini-api/v1beta';

export const MAX_PAGE_CONTEXT_CHARS = 8000;

export type GeminiErrorCode =
  | 'missing_key'
  | 'rate_limit'
  | 'auth'
  | 'not_found'
  | 'network'
  | 'aborted'
  | 'api_error';

export class GeminiApiError extends Error {
  code: GeminiErrorCode;
  status?: number;

  constructor(message: string, code: GeminiErrorCode, status?: number) {
    super(message);
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = status;
  }
}

interface RawGeminiModel {
  name?: string;
  displayName?: string;
  description?: string;
  supportedGenerationMethods?: string[];
}

function redactSecret(text: string, secret: string): string {
  let out = text.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
  if (secret) {
    const encoded = encodeURIComponent(secret);
    out = out.split(secret).join('[REDACTED]');
    if (encoded !== secret) {
      out = out.split(encoded).join('[REDACTED]');
    }
  }
  return out;
}

function formatErrorDetail(err: unknown, apiKey: string): string {
  if (err instanceof Error) {
    const label = err.name && err.name !== 'Error' ? `${err.name}: ${err.message}` : err.message;
    return redactSecret(label || 'Unknown error', apiKey);
  }
  return redactSecret(String(err || 'Unknown error'), apiKey);
}

/**
 * Performs a Gemini API fetch cleanly:
 * - In DEV (`import.meta.env.DEV`), routes through the same-origin Vite dev proxy (`/gemini-api/v1beta/...`).
 * - In PROD (`import.meta.env.PROD`), calls `https://generativelanguage.googleapis.com/v1beta/...` directly.
 */
async function fetchGemini(
  pathAndQuery: string,
  apiKey: string,
  init?: RequestInit
): Promise<Response> {
  const baseUrl = import.meta.env.PROD ? DIRECT_GEMINI_BASE : PROXY_GEMINI_BASE;
  const url = `${baseUrl}${pathAndQuery}`;

  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const detail = formatErrorDetail(err, apiKey);
    throw new GeminiApiError(`Request failed (${detail}).`, 'network');
  }
}

function modelPriorityScore(id: string): number {
  const lower = id.toLowerCase();
  if (lower === 'gemini-2.5-flash') return 0;
  if (lower === 'gemini-2.5-flash-lite') return 1;
  if (lower.includes('2.5-flash')) return 2;
  if (lower === 'gemini-2.0-flash') return 3;
  if (lower.includes('flash-lite')) return 4;
  if (lower.includes('flash')) return 5;
  if (lower.includes('2.5-pro')) return 6;
  if (lower.includes('pro')) return 7;
  return 10;
}

export async function fetchAvailableModels(apiKey: string): Promise<GeminiModelInfo[]> {
  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    throw new GeminiApiError('Please enter your Gemini API key first.', 'missing_key');
  }

  let response: Response;
  try {
    response = await fetchGemini(
      `/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`,
      cleanKey
    );
  } catch (err) {
    if (err instanceof GeminiApiError) throw err;
    throw new GeminiApiError(
      `Failed to fetch models (${formatErrorDetail(err, cleanKey)}).`,
      'network'
    );
  }

  if (!response.ok) {
    const errText = redactSecret(await safeReadErrorMessage(response), cleanKey);
    const statusLabel = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
    if (response.status === 401 || response.status === 403 || response.status === 400) {
      throw new GeminiApiError(
        errText ? `${statusLabel}: ${errText}` : `${statusLabel}: API key rejected by Google Gemini.`,
        'auth',
        response.status
      );
    }
    throw new GeminiApiError(
      errText ? `${statusLabel}: ${errText}` : `${statusLabel}: Failed to fetch models.`,
      'api_error',
      response.status
    );
  }

  const data = (await response.json()) as { models?: RawGeminiModel[] };
  const models = (data.models ?? [])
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
      };
    })
    .filter((m) => !m.id.includes('embedding') && !m.id.includes('aqa'))
    .sort((a, b) => {
      const diff = modelPriorityScore(a.id) - modelPriorityScore(b.id);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

  return models;
}

type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

/**
 * Structures the 3-layer context block cleanly once per thread:
 *   1. SELECTED TARGET (exact highlight snippet and/or cropped box image)
 *   2. IMMEDIATE SURROUNDING CONTEXT (surrounding paragraph/bullets or box neighborhood)
 *   3. BROADER LESSON CONTEXT (Detected/pinned Topic + rolling 3-page window pp. X–Y)
 * Plus explicit dual-image labelling when sparse/scanned-page full-page fallback is attached.
 */
function buildContextParts(
  thread: HighlightThread,
  studyContext: ResolvedStudyContext
): GeminiPart[] {
  const parts: GeminiPart[] = [];
  const sections: string[] = [];

  // Layer 1: Selected Target
  const effectiveExcerpt = getEffectiveThreadExcerpt(thread).trim();
  const targetLines: string[] = ['### 1. SELECTED TARGET'];
  if (effectiveExcerpt) {
    targetLines.push(
      `Highlighted text on Page ${thread.pageNumber}:\n"""\n${effectiveExcerpt}\n"""`
    );
  } else if (thread.type === 'box') {
    targetLines.push(
      `The reader selected a specific diagram/table/region on Page ${thread.pageNumber} (attached below as "Specific highlighted/boxed area the user is asking about").`
    );
  }
  sections.push(targetLines.join('\n'));

  // Layer 2: Immediate Surrounding Context
  if (studyContext.contextRadius !== 'highlight_only') {
    if (studyContext.surroundingContext.trim()) {
      sections.push(
        `### 2. IMMEDIATE SURROUNDING CONTEXT\n"""\n${studyContext.surroundingContext.trim()}\n"""`
      );
    } else if (studyContext.usedFullPageFallback) {
      sections.push(
        '### 2. IMMEDIATE SURROUNDING CONTEXT\n(Sparse or image-only page — rely on the attached page/region image(s) and broader lesson context below.)'
      );
    }
  }

  // Layer 3: Broader Lesson Context (Topic + Rolling 3-Page Window)
  const lessonLines: string[] = [
    `### 3. BROADER LESSON CONTEXT (Topic + ${studyContext.pageRangeLabel})`,
    `Topic / Lesson: ${studyContext.topic}`,
    `PDF: ${studyContext.pdfName}`,
    `Current Page: ${studyContext.pageNumber}`,
  ];

  if (studyContext.previousPageExcerpt.trim()) {
    lessonLines.push(
      `\n[Previous Page — Page ${studyContext.pageNumber - 1} (top heading + lead-in)]:\n"""\n${studyContext.previousPageExcerpt.trim()}\n"""`
    );
  }
  if (studyContext.currentPageText.trim()) {
    lessonLines.push(
      `\n[Current Page — Page ${studyContext.pageNumber}]:\n"""\n${studyContext.currentPageText.trim()}\n"""`
    );
  }
  if (studyContext.nextPageExcerpt.trim()) {
    lessonLines.push(
      `\n[Next Page — Page ${studyContext.pageNumber + 1} (continuation)]:\n"""\n${studyContext.nextPageExcerpt.trim()}\n"""`
    );
  }
  sections.push(lessonLines.join('\n'));

  parts.push({ text: sections.join('\n\n') });

  // Attach full-page fallback image first (when page is scanned / sparse < 150 chars)
  if (studyContext.usedFullPageFallback && studyContext.fullPageFallbackDataUrl) {
    const parsedFull = parseDataUrl(studyContext.fullPageFallbackDataUrl);
    if (parsedFull) {
      parts.push({
        text: `Image — Full page for lesson context (Page ${studyContext.pageNumber}):`,
      });
      parts.push({
        inline_data: {
          mime_type: parsedFull.mimeType,
          data: parsedFull.base64,
        },
      });
    }
  }

  // Attach high-resolution cropped box image (when present)
  if (thread.cropDataUrl) {
    const parsedCrop = parseDataUrl(thread.cropDataUrl);
    if (parsedCrop) {
      parts.push({
        text: 'Image — Specific highlighted/boxed area the user is asking about:',
      });
      parts.push({
        inline_data: {
          mime_type: parsedCrop.mimeType,
          data: parsedCrop.base64,
        },
      });
    }
  }

  return parts;
}

export interface SendMessageParams {
  apiKey: string;
  modelId: string;
  systemPrompt: string;
  thread: HighlightThread;
  studyContext: ResolvedStudyContext;
  history: ChatMessage[];
  userText: string;
  presets?: string[];
  quotedText?: string;
  briefMode?: boolean;
  useWebSearch: boolean;
  signal?: AbortSignal;
}

export interface SendMessageResult {
  text: string;
  model: string;
  groundingSources: GroundingSource[];
}

/**
 * Calls the official Gemini REST API with 3-layer study context attached once
 * at the opening turn of the thread (never duplicated on follow-up turns).
 */
export async function sendHighlightMessage(params: SendMessageParams): Promise<SendMessageResult> {
  const {
    apiKey,
    modelId,
    systemPrompt,
    thread,
    studyContext,
    history,
    userText,
    presets,
    quotedText,
    briefMode,
    useWebSearch,
    signal,
  } = params;

  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    throw new GeminiApiError(
      'No Gemini API key configured. Open Settings to add your free Gemini API key.',
      'missing_key'
    );
  }

  const cleanModel = modelId.trim().replace(/^models\//, '') || 'gemini-2.5-flash';
  const contextParts = buildContextParts(thread, studyContext);
  const rawTurnText = formatUserTurnForApi({
    text: userText,
    presets,
    quotedText,
  });
  const assembledCurrentTurn = briefMode
    ? `${rawTurnText}\n\n${BRIEF_MODE_DIRECTIVE}`
    : rawTurnText;

  const contents: GeminiContent[] = [];

  if (history.length === 0) {
    contents.push({
      role: 'user',
      parts: [...contextParts, { text: `Reader question:\n${assembledCurrentTurn}` }],
    });
  } else {
    let contextAttached = false;
    for (const msg of history) {
      const turnText =
        msg.role === 'user'
          ? formatUserTurnForApi({
              text: msg.text,
              presets: msg.presets,
              quotedText: msg.quotedText,
            })
          : msg.text;
      if (!contextAttached && msg.role === 'user') {
        contents.push({
          role: 'user',
          parts: [...contextParts, { text: `Reader question:\n${turnText}` }],
        });
        contextAttached = true;
      } else {
        contents.push({
          role: msg.role,
          parts: [{ text: turnText }],
        });
      }
    }

    if (!contextAttached) {
      contents.unshift({
        role: 'user',
        parts: [...contextParts, { text: 'Please use the passage context above.' }],
      });
    }

    contents.push({
      role: 'user',
      parts: [{ text: assembledCurrentTurn }],
    });
  }

  const formattingRules =
    'Formatting rules: Never wrap gene names, proteins, Greek letters, ions, or clinical arrows in $ LaTeX syntax (no $APC$, no $\\beta$, no $\\rightarrow$). Use plain Unicode symbols (α, β, γ, δ, ε, κ, λ, μ, Δ, →, ←, ↔, ↑, ↓, ≥, ≤, ±, ×, ≈, Na⁺, K⁺, Ca²⁺, H⁺, HCO₃⁻) and standard Markdown italics (*APC*, *KRAS*, *TP53*). Reserve $$...$$ strictly for genuine multi-term mathematical equations. When using Markdown tables, keep every cell concise and scannable with short column headers and avoid raw HTML tags such as <br> where clean Markdown punctuation or bulleted sections work.';

  const systemSections = [systemPrompt.trim(), formattingRules];
  if (briefMode) {
    systemSections.push(BRIEF_MODE_DIRECTIVE);
  }
  const combinedSystemPrompt = systemSections.filter(Boolean).join('\n\n');

  const requestBody: Record<string, unknown> = {
    system_instruction: {
      parts: [{ text: combinedSystemPrompt }],
    },
    contents,
  };

  if (useWebSearch) {
    requestBody.tools = [{ google_search: {} }];
  }

  const pathAndQuery = `/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`;

  let response: Response;
  try {
    response = await fetchGemini(pathAndQuery, cleanKey, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new GeminiApiError('Request cancelled.', 'aborted');
    }
    if (err instanceof GeminiApiError) throw err;
    throw new GeminiApiError(
      `Gemini request failed (${formatErrorDetail(err, cleanKey)}).`,
      'network'
    );
  }

  if (!response.ok) {
    const errMsg = redactSecret(await safeReadErrorMessage(response), cleanKey);
    const statusLabel = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
    if (response.status === 429) {
      throw new GeminiApiError(
        errMsg
          ? `${statusLabel}: ${errMsg}`
          : `${statusLabel}: Rate limit reached. Wait a few seconds and retry, or switch to a Flash-Lite model.`,
        'rate_limit',
        429
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new GeminiApiError(
        errMsg
          ? `${statusLabel}: ${errMsg}`
          : `${statusLabel}: API key unauthorized. Check your key in Settings.`,
        'auth',
        response.status
      );
    }
    if (response.status === 404) {
      throw new GeminiApiError(
        errMsg
          ? `${statusLabel}: ${errMsg}`
          : `${statusLabel}: Model "${cleanModel}" was not found. Try fetching models in Settings.`,
        'not_found',
        404
      );
    }
    throw new GeminiApiError(
      errMsg ? `${statusLabel}: ${errMsg}` : `${statusLabel}: Gemini API error.`,
      'api_error',
      response.status
    );
  }

  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
      finishReason?: string;
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
    promptFeedback?: {
      blockReason?: string;
    };
  };

  const candidate = payload.candidates?.[0];
  const replyText =
    candidate?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() ?? '';

  if (!replyText) {
    const reason = payload.promptFeedback?.blockReason || candidate?.finishReason || 'empty response';
    throw new GeminiApiError(
      `Gemini returned no reply text (${reason}). Try rephrasing or switching models.`,
      'api_error'
    );
  }

  const seenUris = new Set<string>();
  const groundingSources: GroundingSource[] = [];
  for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    if (uri && !seenUris.has(uri)) {
      seenUris.add(uri);
      groundingSources.push({
        uri,
        title: chunk.web?.title?.trim() || formatDomainTitle(uri),
      });
    }
  }

  return {
    text: replyText,
    model: cleanModel,
    groundingSources,
  };
}

function formatDomainTitle(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, '');
  } catch {
    return uri;
  }
}

async function safeReadErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const json = JSON.parse(text) as { error?: { message?: string; status?: string } };
      if (json.error?.message) {
        return json.error.status
          ? `${json.error.status} — ${json.error.message}`
          : json.error.message;
      }
    } catch {
      // Not JSON; return compact text snippet
    }
    return text.slice(0, 240).trim();
  } catch {
    return '';
  }
}
