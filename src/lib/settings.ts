import type { AppSettings, GeminiModelInfo } from '../types';

const SETTINGS_STORAGE_KEY = 'marginmd_settings_v1';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a clear, grounded medical tutor helping a medical graduate understand internal medicine concepts for the first time (MRCP Part 1 level). Explain mechanisms and clinical logic in plain English so the reader actually understands why things happen—avoid unnecessary molecular jargon unless it directly explains the clinical feature or drug action. Be concise, structured, and direct. Flag 1–2 common misconceptions or UK/NICE exam traps when relevant.';

export const DEFAULT_MODELS: GeminiModelInfo[] = [
  {
    id: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    description: 'Fast, balanced model suited for study explanations and diagram reading.',
  },
  {
    id: 'gemini-2.5-flash-lite',
    displayName: 'Gemini 2.5 Flash-Lite',
    description: 'Ultra-lightweight model with generous free-tier throughput.',
  },
  {
    id: 'gemini-2.0-flash',
    displayName: 'Gemini 2.0 Flash',
    description: 'Reliable fast multimodal Flash model.',
  },
];

export function getDefaultSettings(): AppSettings {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  return {
    apiKey: '',
    selectedModel: 'gemini-2.5-flash',
    manualModelOverride: '',
    availableModels: DEFAULT_MODELS,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    theme: prefersDark ? 'dark' : 'light',
    autoSendOnNewHighlight: 'off',
    swipeInputMode: 'touch-and-pen',
  };
}

/**
 * Strips leading/trailing whitespace and any non-printable/whitespace characters
 * that can sneak in when pasting API keys (e.g. on iPad/mobile) and break requests.
 */
export function sanitizeApiKey(raw: string): string {
  return raw.trim().replace(/[^\x21-\x7E]/g, '');
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const validAutoSend =
      parsed.autoSendOnNewHighlight === 'off' ||
      parsed.autoSendOnNewHighlight === 'general_elaboration' ||
      parsed.autoSendOnNewHighlight === 'auto_decide'
        ? parsed.autoSendOnNewHighlight
        : defaults.autoSendOnNewHighlight;
    const validSwipeInput =
      parsed.swipeInputMode === 'touch-and-pen' || parsed.swipeInputMode === 'pen-only'
        ? parsed.swipeInputMode
        : defaults.swipeInputMode;
    return {
      apiKey: typeof parsed.apiKey === 'string' ? sanitizeApiKey(parsed.apiKey) : defaults.apiKey,
      selectedModel:
        typeof parsed.selectedModel === 'string' && parsed.selectedModel.trim()
          ? parsed.selectedModel.trim()
          : defaults.selectedModel,
      manualModelOverride:
        typeof parsed.manualModelOverride === 'string' ? parsed.manualModelOverride.trim() : '',
      availableModels:
        Array.isArray(parsed.availableModels) && parsed.availableModels.length > 0
          ? parsed.availableModels
          : defaults.availableModels,
      systemPrompt:
        typeof parsed.systemPrompt === 'string' && parsed.systemPrompt.trim()
          ? parsed.systemPrompt
          : defaults.systemPrompt,
      theme: parsed.theme === 'dark' || parsed.theme === 'light' ? parsed.theme : defaults.theme,
      autoSendOnNewHighlight: validAutoSend,
      swipeInputMode: validSwipeInput,
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    const sanitized: AppSettings = {
      ...settings,
      apiKey: sanitizeApiKey(settings.apiKey),
      selectedModel: settings.selectedModel.trim() || 'gemini-2.5-flash',
      manualModelOverride: settings.manualModelOverride.trim(),
    };
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getActiveModelId(settings: AppSettings): string {
  const override = settings.manualModelOverride.trim();
  if (override) {
    return override.replace(/^models\//, '');
  }
  return (settings.selectedModel || 'gemini-2.5-flash').replace(/^models\//, '');
}
