import { DEFAULT_BIN_DAYS, readBinDays } from './recycleBin';
import { readInterface } from './layout';
import { readBookmarks } from './bookmarks';
import { IMAGE_RESULT_COUNTS } from '../types';
import type {
  HighlightLook,
  AppSettings,
  BridgeJobRetentionHours,
  ExternalBridgeTarget,
  FailoverChainEntry,
  FallbackSettings,
  GeminiModelInfo,
  HighlightPaletteSettings,
  LimitsSettings,
  NestedAccentStyle,
  OcrSettings,
  PcRelaySettings,
  PdfRenderSharpness,
  PencilOnlyModes,
  PipelineSettings,
  PreferencesConfig,
  PromptWrapperConfig,
  RelayModelChoice,
  ProviderConfig,
  ProviderKind,
  SmartRouterSettings,
  SwipeInputMode,
  UnifiedAgentOption,
} from '../types';
import { clampContextMaxChars } from './context';
import {
  getDefaultFailoverChainEntries,
  getDefaultUpgradeLadder,
  getModelCapabilities,
} from './modelCapabilities';
import {
  formatRelayModelLabel,
  getDefaultSmartRouterSettings,
  normalizeNativeRelayModel,
  normalizeNativeRelayThinking,
  normalizeRelayPick,
} from './smartRouter';
import { BRIEF_MODE_DIRECTIVE, BUILT_IN_MODES, DEFAULT_MODE_ID } from './modes';

const SETTINGS_STORAGE_KEY = 'marginmd_settings_v1';
const PDF_MODE_MAP_KEY = 'marginmd_pdf_mode_map_v1';

export const DEFAULT_SYSTEM_PROMPT = BUILT_IN_MODES[0].prompt;

export const DEFAULT_MODELS: GeminiModelInfo[] = [
  {
    id: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    description: 'Value-First default: fast, high-accuracy reasoning with Low / Medium / High / xHigh thinking.',
    supportsVision: true,
    supportsWebSearch: true,
  },
  {
    id: 'gemini-3.8-flash',
    displayName: 'Gemini 3.8 Flash',
    description: 'Fast multimodal free-tier Flash model with strong medical clarity.',
    supportsVision: true,
    supportsWebSearch: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash-Lite',
    description: 'Ultra-lightweight model with generous free-tier throughput.',
    supportsVision: true,
    supportsWebSearch: false,
  },
  {
    id: 'gemini-4-neon',
    displayName: 'Gemini 4 Neon',
    description: 'Deep clinical reasoning model for complex differentials and vignettes.',
    supportsVision: true,
    supportsWebSearch: true,
  },
  {
    id: 'gemini-4-carbon',
    displayName: 'Gemini 4 Carbon',
    description: 'Flagship deep-synthesis Gemini 4 model.',
    supportsVision: true,
    supportsWebSearch: true,
  },
  {
    id: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    description: 'Balanced multimodal model suited for study explanations and diagram reading.',
    supportsVision: true,
    supportsWebSearch: true,
  },
  {
    id: 'gemini-2.5-flash-lite',
    displayName: 'Gemini 2.5 Flash-Lite',
    description: 'Lightweight Gemini 2.5 model with high throughput.',
    supportsVision: true,
    supportsWebSearch: false,
  },
];

export interface ProviderPresetMeta {
  kind: ProviderKind;
  defaultLabel: string;
  defaultBaseUrl: string;
  supportsCorsDirect: boolean;
  supportsModelList: boolean;
  defaultModels: GeminiModelInfo[];
  keyPlaceholder: string;
}

export const PROVIDER_CATALOG: Record<ProviderKind, ProviderPresetMeta> = {
  gemini: {
    kind: 'gemini',
    defaultLabel: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    supportsCorsDirect: true,
    supportsModelList: true,
    defaultModels: DEFAULT_MODELS,
    keyPlaceholder: 'AIzaSy…',
  },
  openrouter: {
    kind: 'openrouter',
    defaultLabel: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    supportsCorsDirect: true,
    supportsModelList: true,
    defaultModels: [
      { id: 'google/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash (OR)', supportsVision: true, supportsWebSearch: true },
      { id: 'anthropic/claude-sonnet-4', displayName: 'Claude Sonnet 4 (OR)', supportsVision: true, supportsWebSearch: true },
      { id: 'openai/gpt-4o-mini', displayName: 'GPT-4o Mini (OR)', supportsVision: true, supportsWebSearch: false },
      { id: 'deepseek/deepseek-chat-v3-0324', displayName: 'DeepSeek V3 (OR)', supportsVision: false, supportsWebSearch: false },
    ],
    keyPlaceholder: 'sk-or-v1-…',
  },
  groq: {
    kind: 'groq',
    defaultLabel: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    supportsCorsDirect: true,
    supportsModelList: true,
    defaultModels: [
      { id: 'llama-3.3-70b-versatile', displayName: 'Llama 3.3 70B', supportsVision: false, supportsWebSearch: false },
      { id: 'meta-llama/llama-4-scout-17b-16e-instruct', displayName: 'Llama 4 Scout (Vision)', supportsVision: true, supportsWebSearch: false },
      { id: 'qwen-qwq-32b', displayName: 'Qwen QwQ 32B', supportsVision: false, supportsWebSearch: false },
    ],
    keyPlaceholder: 'gsk_…',
  },
  openai: {
    kind: 'openai',
    defaultLabel: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    supportsCorsDirect: true,
    supportsModelList: true,
    defaultModels: [
      { id: 'gpt-4.1-mini', displayName: 'GPT-4.1 Mini', supportsVision: true, supportsWebSearch: false },
      { id: 'gpt-4.1', displayName: 'GPT-4.1', supportsVision: true, supportsWebSearch: false },
      { id: 'o4-mini', displayName: 'o4-mini', supportsVision: true, supportsWebSearch: false },
    ],
    keyPlaceholder: 'sk-proj-…',
  },
  anthropic: {
    kind: 'anthropic',
    defaultLabel: 'Anthropic (Claude)',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    supportsCorsDirect: false,
    supportsModelList: true,
    defaultModels: [
      { id: 'claude-sonnet-4-20250514', displayName: 'Claude Sonnet 4', supportsVision: true, supportsWebSearch: false },
      { id: 'claude-3-7-sonnet-20250219', displayName: 'Claude 3.7 Sonnet', supportsVision: true, supportsWebSearch: false },
      { id: 'claude-3-5-haiku-20241022', displayName: 'Claude 3.5 Haiku', supportsVision: true, supportsWebSearch: false },
    ],
    keyPlaceholder: 'sk-ant-…',
  },
  deepseek: {
    kind: 'deepseek',
    defaultLabel: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    supportsCorsDirect: false,
    supportsModelList: true,
    defaultModels: [
      { id: 'deepseek-chat', displayName: 'DeepSeek Chat (V3)', supportsVision: false, supportsWebSearch: false },
      { id: 'deepseek-reasoner', displayName: 'DeepSeek Reasoner (R1)', supportsVision: false, supportsWebSearch: false },
    ],
    keyPlaceholder: 'sk-…',
  },
  xai: {
    kind: 'xai',
    defaultLabel: 'xAI (Grok)',
    defaultBaseUrl: 'https://api.x.ai/v1',
    supportsCorsDirect: true,
    supportsModelList: true,
    defaultModels: [
      { id: 'grok-3-mini', displayName: 'Grok 3 Mini', supportsVision: false, supportsWebSearch: false },
      { id: 'grok-3', displayName: 'Grok 3', supportsVision: false, supportsWebSearch: false },
      { id: 'grok-2-vision-1212', displayName: 'Grok 2 Vision', supportsVision: true, supportsWebSearch: false },
    ],
    keyPlaceholder: 'xai-…',
  },
  mistral: {
    kind: 'mistral',
    defaultLabel: 'Mistral',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    supportsCorsDirect: true,
    supportsModelList: true,
    defaultModels: [
      { id: 'mistral-medium-latest', displayName: 'Mistral Medium', supportsVision: true, supportsWebSearch: false },
      { id: 'mistral-small-latest', displayName: 'Mistral Small', supportsVision: true, supportsWebSearch: false },
      { id: 'pixtral-large-latest', displayName: 'Pixtral Large (Vision)', supportsVision: true, supportsWebSearch: false },
    ],
    keyPlaceholder: 'mistral-…',
  },
  custom_openai: {
    kind: 'custom_openai',
    defaultLabel: 'Custom OpenAI-Compatible',
    defaultBaseUrl: 'http://localhost:11434/v1',
    supportsCorsDirect: false,
    supportsModelList: true,
    defaultModels: [
      { id: 'llama3.2', displayName: 'llama3.2', supportsVision: false, supportsWebSearch: false, isCustom: true },
    ],
    keyPlaceholder: '(optional API key)',
  },
};

export const BUILT_IN_EXTERNAL_TARGETS: readonly ExternalBridgeTarget[] = [
  {
    id: 'gemini_app',
    label: 'Gemini App',
    urlTemplate: 'https://gemini.google.com/app',
    supportsUrlPrefill: false,
    isBuiltIn: true,
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    urlTemplate: 'https://chatgpt.com/?q={{prompt}}',
    supportsUrlPrefill: true,
    isBuiltIn: true,
  },
  {
    id: 'claude',
    label: 'Claude',
    urlTemplate: 'https://claude.ai/new?q={{prompt}}',
    supportsUrlPrefill: true,
    isBuiltIn: true,
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    urlTemplate: 'https://www.perplexity.ai/search?q={{prompt}}',
    supportsUrlPrefill: true,
    isBuiltIn: true,
  },
];

/** The page first and the highlight next to the request, because what stands last weighs most */
export const DEFAULT_PROMPT_WRAPPER_TEMPLATE = [
  '{{mode_block}}',
  '{{formatting_block}}',
  '{{surrounding_block}}',
  '### Highlighted Passage (Page {{page_number}} · {{topic}})',
  '"""',
  '{{highlight}}',
  '"""',
  '### Request',
  '{{question}}',
].join('\n\n');

/** Devices keep a full copy of the template. One that is still the earlier default follows the current one. */
const EARLIER_WRAPPER_TEMPLATE =
  '{{mode_block}} {{formatting_block}} ### Highlighted Passage (Page {{page_number}} · {{topic}}) """ {{highlight}} """ {{surrounding_block}} ### Request {{question}}';

function currentWrapper(stored: Partial<PromptWrapperConfig> | undefined, def: PromptWrapperConfig): PromptWrapperConfig {
  const wrapper = { ...def, ...stored };
  const plain = (wrapper.template ?? '')
    .replace(/^### Surrounding Context[^\n]*\n\s*(?=\{\{surrounding_block\}\})/m, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain === EARLIER_WRAPPER_TEMPLATE ? { ...wrapper, template: def.template } : wrapper;
}

export function getDefaultPromptWrapper(): PromptWrapperConfig {
  return {
    includeSurroundingContext: true,
    includeActiveMode: true,
    includeFormattingRules: true,
    template: DEFAULT_PROMPT_WRAPPER_TEMPLATE,
  };
}

export function getDefaultPipelineSettings(): PipelineSettings {
  return {
    streamingEnabled: true,
    reasoningPreference: 'low_on_brief',
    contextRadius: 'standard',
    contextMaxChars: 1800,
    briefInstruction: BRIEF_MODE_DIRECTIVE,
    globalSystemAddendum: '',
    temperatureMode: 'default',
    customTemperature: 0.3,
    maxOutputTokens: null,
  };
}

export const CURRENT_FALLBACK_CHAIN_VERSION = 3;

export function getDefaultFallbackSettings(): FallbackSettings {
  const entries = getDefaultFailoverChainEntries();
  return {
    enabled: true,
    chainVersion: CURRENT_FALLBACK_CHAIN_VERSION,
    chain: entries.filter((e) => e.enabled && e.agentId).map((e) => e.agentId),
    entries,
    skipFreeGeminiOnWebSearch: false,
    triggers: {
      http_503: true,
      http_429: true,
      http_5xx: true,
      http_529: true,
      timeout: true,
      relay_offline: true,
      relay_error: true,
    },
    primaryRetries: 0,
    timeoutSeconds: 90,
  };
}

export function getDefaultLimitsSettings(): LimitsSettings {
  return {
    showQuotaBadgesInPicker: true,
    dailyResetTimezone: 'America/Los_Angeles',
    referenceCaps: {},
  };
}

export function getDefaultPcRelaySettings(): PcRelaySettings {
  return {
    enabled: false,
    pairingToken: '',
    overrideMode: 'chat_bar',
    defaultModelChoice: 'gemini_auto',
    defaultThinkingChoice: 'low',
    sessionMode: 'reuse_active',
    upgradeBehavior: 'clean_slate',
    partitionMode: 'temporary',
    notebookUrl: '',
    notebookRotateEvery: 5,
    boundRotateEvery: 10,
    timeoutSeconds: 120,
    queueMode: 'sequential',
    pruneRetentionHours: 168,
    wrapper: getDefaultPromptWrapper(),
  };
}

export function getDefaultHighlightPalette(): HighlightPaletteSettings {
  return {
    colors: [
      { name: 'Amber', semanticLabel: 'Key Fact', hex: '#d97706', opacity: 0.27 },
      { name: 'Sky Blue', semanticLabel: 'Mechanism', hex: '#0284c7', opacity: 0.3 },
      { name: 'Rose', semanticLabel: 'Side Effect', hex: '#db2777', opacity: 0.32 },
      { name: 'Emerald', semanticLabel: 'Exam Trap', hex: '#059669', opacity: 0.34 },
    ],
    defaultColorIndex: 0,
    nestedOpacity: 0.27,
    borderContrast: 1,
    nestedAccentEnabled: true,
    nestedAccentStyle: 'underline',
  };
}

export function getDefaultPencilOnlyModes(
  legacySwipeInputMode?: SwipeInputMode
): PencilOnlyModes {
  return {
    text: false,
    swipe: legacySwipeInputMode === 'pen-only',
    textbox: false,
    box: false,
  };
}

export function getDefaultOcrSettings(): OcrSettings {
  return {
    autoOcrScannedPages: true,
    languagePack: 'eng',
    boxVisionTrigger: 'auto_sparse',
  };
}

export function createDefaultGeminiProvider(
  apiKey = '',
  models: GeminiModelInfo[] = DEFAULT_MODELS
): ProviderConfig {
  return {
    id: 'gemini-default',
    kind: 'gemini',
    label: 'Google Gemini',
    apiKey: sanitizeApiKey(apiKey),
    baseUrl: PROVIDER_CATALOG.gemini.defaultBaseUrl,
    enabled: true,
    models: models.length > 0 ? models : DEFAULT_MODELS,
    customModelIds: [],
    useProxy: false,
    billingTier: 'free',
    updatedAt: Date.now(),
  };
}

export function makeApiAgentId(providerId: string, modelId: string): string {
  return `api:${providerId}:${modelId.trim().replace(/^models\//, '')}`;
}

export function makeExternalAgentId(targetId: string): string {
  return `external:${targetId}`;
}

export const AUTO_CHAIN_AGENT_ID = 'auto:chain';
export const PC_RELAY_AGENT_ID = 'relay:gemini_web';

export function parseAgentId(agentId: string):
  | { category: 'auto_chain'; targetId: 'chain' }
  | { category: 'api'; providerId: string; modelId: string }
  | { category: 'external'; targetId: string }
  | { category: 'relay'; targetId: 'gemini_web' }
  | null {
  if (!agentId || typeof agentId !== 'string') return null;
  if (agentId === AUTO_CHAIN_AGENT_ID) {
    return { category: 'auto_chain', targetId: 'chain' };
  }
  if (agentId === PC_RELAY_AGENT_ID) {
    return { category: 'relay', targetId: 'gemini_web' };
  }
  if (agentId.startsWith('external:')) {
    return { category: 'external', targetId: agentId.slice('external:'.length) };
  }
  if (agentId.startsWith('api:')) {
    const rest = agentId.slice('api:'.length);
    const colonIdx = rest.indexOf(':');
    if (colonIdx === -1) return null;
    const providerId = rest.slice(0, colonIdx);
    const modelId = rest.slice(colonIdx + 1);
    if (!providerId || !modelId) return null;
    return { category: 'api', providerId, modelId };
  }
  return null;
}

export function getDefaultPreferences(
  legacyApiKey = '',
  legacyModel = 'gemini-4-hydrogen',
  legacyModels: GeminiModelInfo[] = DEFAULT_MODELS,
  legacySwipeInputMode?: SwipeInputMode
): PreferencesConfig {
  const cleanModel = legacyModel.trim().replace(/^models\//, '') || 'gemini-4-hydrogen';
  const defaultAgentId = makeApiAgentId('gemini-default', cleanModel);
  return {
    providers: [createDefaultGeminiProvider(legacyApiKey, legacyModels)],
    activeAgentId: defaultAgentId,
    activeThinking: 'auto',
    activeRelayModel: 'gemini_auto',
    visionAgentId: defaultAgentId,
    syncApiKeysToCloud: false,
    pipeline: getDefaultPipelineSettings(),
    smartRouter: getDefaultSmartRouterSettings(),
    limits: getDefaultLimitsSettings(),
    fallback: getDefaultFallbackSettings(),
    pcRelay: getDefaultPcRelaySettings(),
    imageSearch: {
      primary: 'serper', autoFallback: true, num: 10,
      searchLayout: 'docked', viewerLayout: 'fullscreen',
    },
    externalBridge: {
      visibility: 'always',
      splitViewMode: false,
      defaultSourceLabel: 'Gemini App',
      customTargets: [],
      wrapper: getDefaultPromptWrapper(),
    },
    replySelectionAction: 'both',
    defaultSideQuestionLayout: 'docked',
    newReplyScrollBehavior: 'preserve_pill',
    showStickyAddressingHeaders: true,
    footerShowMode: true,
    footerShowModel: true,
    footerShowTimestamp: true,
    footerShowBrief: true,
    presetDrawerBehavior: 'auto_collapse',
    defaultWebSearch: false,
    chatDensity: 'standard',
    completionToast: true,
    completionChime: false,
    palette: getDefaultHighlightPalette(),
    highlightLooks: { ai: 'block', plain: 'band' },
    plainColorNames: {},
    bookmarks: {},
    pdfRenderSharpness: 'sharp',
    showAiContextOnPage: false,
    pencilOnlyModes: getDefaultPencilOnlyModes(legacySwipeInputMode),
    pdfReadingFilter: 'original',
    defaultSplitWidth: 460,
    sidebarPosition: 'right',
    defaultZoomMode: 'fit_width',
    modePersistence: 'per_pdf',
    toolbarVisibility: {
      showExportImport: true,
      showTopicPill: true,
      showZoomControls: true,
      showHighlightsToggle: true,
    },
    interface: { saved: [] },
    showThreadBadges: true,
    showSideNoteBadges: true,
    badgePlacement: 'margin_gutter',
    badgeSize: 'compact',
    badgeStyle: 'count',
    badgeConnector: 'hover_tap',
    defaultSelectionTool: 'text',
    swipeSnapSensitivity: 'medium',
    tableColumnContainment: true,
    normalizeSelectionSpaces: true,
    autoOpenSidebarOnHighlight: true,
    smartWordPaintSwipe: true,
    tapRangeAndDoubleTapBlock: true,
    ipadNativeTextStabilization: true,
    boxNativeTextExtraction: true,
    ocr: getDefaultOcrSettings(),
    passmed: { enabled: false, books: {} },
    recycleBinDays: DEFAULT_BIN_DAYS,
    simplePresets: false,
    notes: { badgeTap: 'open', badgeKinds: false, showBadges: true, badgeScale: 1, topicButton: true, pictureInk: 'inside', pictureOverlap: false, boardPaper: 'last', boardPaperInPreview: false },
    updatedAt: 0,
  };
}

export function getDefaultSettings(): AppSettings {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  return {
    apiKey: '',
    selectedModel: 'gemini-4-hydrogen',
    manualModelOverride: '',
    availableModels: DEFAULT_MODELS,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    activeModeId: DEFAULT_MODE_ID,
    briefMode: false,
    theme: prefersDark ? 'dark' : 'light',
    autoSendOnNewHighlight: 'off',
    swipeInputMode: 'touch-and-pen',
    preferences: getDefaultPreferences(),
  };
}

/**
 * Strips leading/trailing whitespace and any non-printable/whitespace characters
 * that can sneak in when pasting API keys (e.g. on iPad/mobile) and break requests.
 */
export function sanitizeApiKey(raw: string): string {
  return raw.trim().replace(/[^\x21-\x7E]/g, '');
}

export function inferModelCapabilities(
  kind: ProviderKind,
  modelId: string
): { supportsVision: boolean; supportsWebSearch: boolean } {
  const spec = getModelCapabilities(kind, modelId);
  return {
    supportsVision: spec.supportsVision,
    supportsWebSearch: spec.supportsWebSearch,
  };
}

/**
 * Returns true for specialized, image-generation, video, audio, or TTS models that should be
 * grouped at the bottom of the composer dropdown so they never bury everyday text/reasoning models.
 */
export function isSpecializedOrMediaModel(modelId: string): boolean {
  const lower = (modelId || '').trim().toLowerCase();
  if (!lower) return false;
  return /(?:^|[-_/:])(image|imagen|tts|preview-tts|audio|native-audio|video|veo|lyria|speech|whisper|transcribe|robotics|computer-use|live|aqa|embedding|moderation)(?:$|[-_/:0-9])/i.test(
    lower
  );
}

/**
 * Ranks core Direct API models so newest and most useful everyday text/reasoning models appear first.
 */
function rankCoreDirectModel(kind: ProviderKind, modelId: string, originalIdx: number): number {
  const lower = (modelId || '').trim().toLowerCase();
  if (kind === 'gemini') {
    if (lower === 'gemini-4-hydrogen') return 0;
    if (lower === 'gemini-4-neon') return 1;
    if (lower === 'gemini-4-carbon') return 2;
    if (/^gemini-4(?:\.|-|$)/.test(lower)) return 3;
    if (/^gemini-3\.8/.test(lower)) return 10;
    if (/^gemini-3\.6/.test(lower)) return 11;
    if (/^gemini-3\.5-flash(?!-lite)/.test(lower)) return 12;
    if (/^gemini-3\.5-flash-lite/.test(lower)) return 13;
    if (/^gemini-3\.5/.test(lower)) return 14;
    if (/^gemini-3\.1-flash-lite/.test(lower)) return 15;
    if (/^gemini-3(?:\.|-|$)/.test(lower)) return 16;
    if (lower === 'gemini-2.5-pro') return 20;
    if (lower === 'gemini-2.5-flash') return 21;
    if (lower === 'gemini-2.5-flash-lite') return 22;
    if (/^gemini-2\.5/.test(lower)) return 23;
    if (/^gemini-2\.0/.test(lower)) return 30;
    if (/^gemini-1\./.test(lower)) return 40;
    return 35 + originalIdx * 0.001;
  }
  return 100 + originalIdx * 0.001;
}

/**
 * Builds the flat unified list of enabled agents in composer priority order:
 * 1. Auto Chain (top-level automatic Fallback Agent Chain)
 * 2. PC Relay · Gemini Web (pinned at #2 whenever PC Relay is enabled)
 * 3. Core Direct API text/reasoning models (newest/most useful first)
 * 4. Specialized / Media / TTS Direct API models (grouped at the bottom)
 * 5. External Bridge targets (when visibility === 'always')
 */
export function buildUnifiedAgentOptions(settings: AppSettings): UnifiedAgentOption[] {
  const options: UnifiedAgentOption[] = [];
  const specializedApiOptions: UnifiedAgentOption[] = [];
  const prefs = settings.preferences;

  // 1. Top-level Auto Chain pinned at #1
  options.push({
    agentId: AUTO_CHAIN_AGENT_ID,
    category: 'auto_chain',
    providerId: 'auto_chain',
    providerLabel: 'Automatic',
    modelId: 'auto_chain',
    displayName: 'Auto Chain',
    supportsVision: true,
    supportsWebSearch: true,
  });

  // 2. PC Relay · Gemini Web pinned right at #2 whenever enabled
  if (prefs.pcRelay.enabled) {
    options.push({
      agentId: PC_RELAY_AGENT_ID,
      category: 'relay',
      providerId: 'pc_relay',
      providerLabel: 'PC Remote Relay',
      modelId: prefs.pcRelay.defaultModelChoice,
      displayName: 'PC Relay · Gemini Web',
      supportsVision: false,
      supportsWebSearch: true,
    });
  }

  // 3. Core Direct API text/reasoning models (newest/most useful first) + 4. Specialized/Media/TTS collected for bottom
  for (const prov of prefs.providers) {
    if (!prov.enabled) continue;
    const seen = new Set<string>();
    const allModels: GeminiModelInfo[] = [...prov.models];
    if (prov.kind === 'gemini' && prov.id === 'gemini-default') {
      for (const dm of DEFAULT_MODELS) {
        if (!allModels.some((m) => m.id === dm.id)) {
          allModels.push(dm);
        }
      }
    }
    for (const cid of prov.customModelIds ?? []) {
      const clean = cid.trim();
      if (clean && !allModels.some((m) => m.id === clean)) {
        const caps = inferModelCapabilities(prov.kind, clean);
        allModels.push({
          id: clean,
          displayName: clean,
          isCustom: true,
          ...caps,
        });
      }
    }
    // Include legacy manualModelOverride on default Gemini provider if populated
    if (prov.id === 'gemini-default' && settings.manualModelOverride.trim()) {
      const ov = settings.manualModelOverride.trim().replace(/^models\//, '');
      if (!allModels.some((m) => m.id === ov)) {
        allModels.unshift({
          id: ov,
          displayName: `${ov} (Override)`,
          supportsVision: true,
          supportsWebSearch: true,
          isCustom: true,
        });
      }
    }

    const coreForProvider: Array<{ opt: UnifiedAgentOption; rank: number; idx: number }> = [];
    let idxCounter = 0;

    for (const m of allModels) {
      const cleanId = m.id.trim().replace(/^models\//, '');
      if (!cleanId || seen.has(cleanId)) continue;
      seen.add(cleanId);
      const inferred = inferModelCapabilities(prov.kind, cleanId);
      const isMedia = isSpecializedOrMediaModel(cleanId);
      const opt: UnifiedAgentOption = {
        agentId: makeApiAgentId(prov.id, cleanId),
        category: 'api',
        providerId: prov.id,
        providerKind: prov.kind,
        providerLabel: isMedia
          ? 'Specialized / Media & TTS'
          : prov.label || PROVIDER_CATALOG[prov.kind].defaultLabel,
        modelId: cleanId,
        displayName: m.displayName || cleanId,
        supportsVision: m.supportsVision ?? inferred.supportsVision,
        supportsWebSearch: m.supportsWebSearch ?? inferred.supportsWebSearch,
      };
      if (isMedia) {
        specializedApiOptions.push(opt);
      } else {
        coreForProvider.push({
          opt,
          rank: rankCoreDirectModel(prov.kind, cleanId, idxCounter),
          idx: idxCounter,
        });
      }
      idxCounter += 1;
    }

    coreForProvider.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx));
    for (const item of coreForProvider) {
      options.push(item.opt);
    }
  }

  // 4. Specialized / media / TTS models grouped at the very bottom of Direct API models
  for (const specOpt of specializedApiOptions) {
    options.push(specOpt);
  }

  // 5. External Bridge targets (when always visible)
  if (prefs.externalBridge.visibility === 'always') {
    const targets = [...BUILT_IN_EXTERNAL_TARGETS, ...(prefs.externalBridge.customTargets ?? [])];
    for (const t of targets) {
      options.push({
        agentId: makeExternalAgentId(t.id),
        category: 'external',
        providerId: 'external_bridge',
        providerLabel: 'External Bridge',
        modelId: t.id,
        displayName: t.label,
        supportsVision: false,
        supportsWebSearch: true,
      });
    }
  }

  return options;
}

export function getAllExternalTargets(prefs: PreferencesConfig): ExternalBridgeTarget[] {
  return [...BUILT_IN_EXTERNAL_TARGETS, ...(prefs.externalBridge.customTargets ?? [])];
}

function normalizeBridgeRetentionHours(raw: unknown): BridgeJobRetentionHours {
  if (raw === 24 || raw === 48 || raw === 168 || raw === 336 || raw === 720) {
    return raw;
  }
  return 168;
}

/** Rewrites retired/invalid Gemini model IDs inside any serialized settings blob. */
export function sanitizeLegacyGeminiIds(text: string): string {
  return text
    .replace(/gemini-3\.6-flash-lite/g, 'gemini-3.5-flash-lite')
    .replace(/gemini-3\.7-flash(-lite)?/g, 'gemini-3.8-flash')
    .replace(/gemini-3\.5-flash(?!-lite)/g, 'gemini-3.6-flash')
    .replace(/gemini-4-argon/g, 'gemini-4-carbon');
}

const readLook = (raw: unknown, otherwise: HighlightLook): HighlightLook =>
  raw === 'block' || raw === 'band' || raw === 'underline' ? raw : otherwise;

export function mergePreferencesWithDefaults(
  rawInput: Partial<PreferencesConfig> | undefined,
  legacyApiKey: string,
  legacyModelInput: string,
  legacyModels: GeminiModelInfo[],
  legacySwipeInputMode?: SwipeInputMode
): PreferencesConfig {
  const legacyModel = sanitizeLegacyGeminiIds(legacyModelInput);
  const raw: Partial<PreferencesConfig> | undefined =
    rawInput && typeof rawInput === 'object'
      ? (JSON.parse(sanitizeLegacyGeminiIds(JSON.stringify(rawInput))) as Partial<PreferencesConfig>)
      : rawInput;
  const def = getDefaultPreferences(legacyApiKey, legacyModel, legacyModels, legacySwipeInputMode);
  if (!raw || typeof raw !== 'object') return def;

  let providers: ProviderConfig[] =
    Array.isArray(raw.providers) && raw.providers.length > 0
      ? raw.providers.map((p) => ({
          ...p,
          apiKey: sanitizeApiKey(p.apiKey || ''),
          models: Array.isArray(p.models) && p.models.length > 0
            ? p.models
            : PROVIDER_CATALOG[p.kind]?.defaultModels ?? [],
          customModelIds: Array.isArray(p.customModelIds) ? p.customModelIds : [],
          enabled: p.enabled !== false,
          billingTier:
            p.billingTier ??
            (p.id === 'gemini-default' || p.kind === 'groq' || p.kind === 'custom_openai'
              ? 'free'
              : undefined),
          updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
        }))
      : def.providers;

  // Keep legacy default Gemini provider synced if user only had legacy apiKey
  const defaultGemini = providers.find((p) => p.id === 'gemini-default');
  if (defaultGemini && !defaultGemini.apiKey && legacyApiKey) {
    providers = providers.map((p) =>
      p.id === 'gemini-default' ? { ...p, apiKey: sanitizeApiKey(legacyApiKey) } : p
    );
  }

  const mergedRadius = raw.pipeline?.contextRadius ?? def.pipeline.contextRadius;
  const pipeline: PipelineSettings = {
    ...def.pipeline,
    ...(raw.pipeline ?? {}),
    contextRadius: mergedRadius,
    contextMaxChars: clampContextMaxChars(mergedRadius, raw.pipeline?.contextMaxChars),
  };

  const normalizeFailoverEntry = (entry: FailoverChainEntry): FailoverChainEntry => {
    const rawThink = entry.thinkingLevel ?? entry.thinking;
    const validThink =
      rawThink === 'auto' ||
      rawThink === 'low' ||
      rawThink === 'medium' ||
      rawThink === 'high' ||
      rawThink === 'xhigh'
        ? rawThink
        : undefined;
    const rawRelayModel = entry.relayModel;
    const validRelayModel =
      rawRelayModel === 'my_tiers' ||
      rawRelayModel === 'pc_default' ||
      rawRelayModel === 'gemini_auto' ||
      rawRelayModel === 'hydrogen' ||
      rawRelayModel === 'neon' ||
      rawRelayModel === 'carbon'
        ? rawRelayModel
        : undefined;
    return {
      ...entry,
      ...(validRelayModel ? { relayModel: validRelayModel } : {}),
      ...(validThink ? { thinkingLevel: validThink, thinking: validThink } : {}),
    };
  };

  const findPreservedOpenAiSlot = (
    existingEntries: readonly FailoverChainEntry[]
  ): FailoverChainEntry | null => {
    const fromSaved = existingEntries.find((e) => {
      const aid = (e.agentId || '').toLowerCase();
      const mid = (e.modelId || '').toLowerCase();
      const lbl = (e.label || '').toLowerCase();
      return (
        aid.includes('gpt-6.3-astra-healthcare') ||
        mid.includes('gpt-6.3-astra-healthcare') ||
        lbl.includes('gpt-6.3-astra-healthcare')
      );
    });
    if (fromSaved) return normalizeFailoverEntry(fromSaved);

    const openAiProv = providers.find((p) => p.kind === 'openai' && p.enabled);
    if (openAiProv) {
      const hasAstra =
        openAiProv.models.some((m) => m.id.toLowerCase().includes('gpt-6.3-astra-healthcare')) ||
        (openAiProv.customModelIds ?? []).some((id) =>
          id.toLowerCase().includes('gpt-6.3-astra-healthcare')
        );
      if (hasAstra) {
        return {
          id: 'fo_openai_astra_healthcare',
          label: `${openAiProv.label || 'OpenAI'} · gpt-6.3-astra-healthcare`,
          enabled: true,
          slotKind: 'custom',
          agentId: makeApiAgentId(openAiProv.id, 'gpt-6.3-astra-healthcare'),
          modelId: 'gpt-6.3-astra-healthcare',
          isFreeTier: false,
        };
      }
    }
    return null;
  };

  const LEGACY_DEFAULT_SLOT_IDS = new Set([
    'fo_hydrogen_free',
    'fo_38_flash_free',
    'fo_36_flash_lite_free',
    'fo_35_flash_lite_free',
    'fo_secondary_free',
    'fo_pc_relay',
    'fo_paid_api',
  ]);

  const shouldMigrateLegacyFallbackEntries = (existingEntries: readonly FailoverChainEntry[]): boolean => {
    if (existingEntries.length === 0) return true;
    const hasDeprecatedOrRedundantDefault = existingEntries.some((e) => {
      const idOrModel = `${e.agentId || ''} ${e.modelId || ''}`.toLowerCase();
      return (
        idOrModel.includes('gemini-flash-lite-latest') ||
        idOrModel.includes('gemini-2.5-') ||
        idOrModel.includes('gemini-4-argon')
      );
    });
    if (hasDeprecatedOrRedundantDefault) return true;
    // Matches previous built-in default chain (with or without an added gpt-6.3-astra-healthcare slot)
    const allBuiltInOrOpenAi = existingEntries.every((e) => {
      if (LEGACY_DEFAULT_SLOT_IDS.has(e.id)) return true;
      const lower = `${e.agentId || ''} ${e.modelId || ''} ${e.label || ''}`.toLowerCase();
      return lower.includes('gpt-6.3-astra-healthcare');
    });
    return allBuiltInOrOpenAi;
  };

  // Migrate legacy fallback chain to structured FailoverChainEntry[] while preserving user intent
  const hasStructuredEntries =
    Array.isArray(raw.fallback?.entries) && raw.fallback.entries.length > 0;
  const savedChainVersion = typeof raw.fallback?.chainVersion === 'number' ? raw.fallback.chainVersion : 0;
  let mergedEntries: FailoverChainEntry[];
  let mergedFallbackEnabled: boolean;

  if (hasStructuredEntries) {
    const rawEntries = raw.fallback!.entries.map(normalizeFailoverEntry);
    if (
      savedChainVersion < 2 &&
      shouldMigrateLegacyFallbackEntries(rawEntries)
    ) {
      const preservedOpenAi = findPreservedOpenAiSlot(rawEntries);
      mergedEntries = getDefaultFailoverChainEntries(preservedOpenAi);
    } else {
      mergedEntries = rawEntries;
    }
    mergedFallbackEnabled =
      typeof raw.fallback?.enabled === 'boolean' ? raw.fallback.enabled : def.fallback.enabled;
  } else if (Array.isArray(raw.fallback?.chain) && raw.fallback.chain.length > 0) {
    const customEntries: FailoverChainEntry[] = raw.fallback.chain.map((agentId, idx) => ({
      id: `fo_legacy_${idx}_${agentId.replace(/[^a-z0-9]/gi, '_')}`,
      label: agentId === PC_RELAY_AGENT_ID ? 'PC Relay · Gemini Web' : agentId,
      enabled: true,
      slotKind: agentId === PC_RELAY_AGENT_ID ? 'pc_relay' : 'custom',
      agentId,
      ...(agentId === PC_RELAY_AGENT_ID
        ? { relayModel: 'my_tiers' as const, thinkingLevel: 'auto' as const, thinking: 'auto' as const }
        : {}),
      isFreeTier: agentId.startsWith('api:gemini-default:') || agentId === PC_RELAY_AGENT_ID,
    }));
    const existingIds = new Set(customEntries.map((e) => e.agentId));
    mergedEntries = [
      ...customEntries,
      ...def.fallback.entries.filter((e) => !e.agentId || !existingIds.has(e.agentId)),
    ];
    mergedFallbackEnabled =
      typeof raw.fallback?.enabled === 'boolean' ? raw.fallback.enabled : true;
  } else {
    const preservedOpenAi = findPreservedOpenAiSlot([]);
    mergedEntries = getDefaultFailoverChainEntries(preservedOpenAi);
    // Out-of-the-box default ON when upgrading from unconfigured legacy fallback
    mergedFallbackEnabled = def.fallback.enabled;
  }

  // Version 3 (December 2026): relay steps left on the old default follow the reader's tiers,
  // and untouched old defaults for timeout and retries move to the new ones.
  const upgradingToV3 = savedChainVersion < 3;
  if (upgradingToV3) {
    mergedEntries = mergedEntries.map((e) =>
      (e.slotKind === 'pc_relay' || e.agentId === PC_RELAY_AGENT_ID) &&
      e.relayModel === 'hydrogen' &&
      (e.thinkingLevel ?? e.thinking) === 'auto'
        ? { ...e, relayModel: 'my_tiers' as const }
        : e
    );
  }
  const oldDefaultTiming =
    upgradingToV3 && raw.fallback?.timeoutSeconds === 30 && raw.fallback?.primaryRetries === 1;

  const fallback: FallbackSettings = {
    ...def.fallback,
    ...(raw.fallback ?? {}),
    ...(oldDefaultTiming
      ? { timeoutSeconds: def.fallback.timeoutSeconds, primaryRetries: def.fallback.primaryRetries }
      : {}),
    enabled: mergedFallbackEnabled,
    chainVersion: Math.max(savedChainVersion, CURRENT_FALLBACK_CHAIN_VERSION),
    entries: mergedEntries,
    chain: mergedEntries.filter((e) => e.enabled && e.agentId).map((e) => e.agentId),
    triggers: {
      ...def.fallback.triggers,
      ...(raw.fallback?.triggers ?? {}),
    },
  };

  const limits: LimitsSettings = {
    ...def.limits,
    ...(raw.limits ?? {}),
    referenceCaps: {
      ...(raw.limits?.referenceCaps ?? {}),
    },
  };

  const rawRelayModel = (raw.pcRelay?.defaultModelChoice ?? raw.activeRelayModel) as string | undefined;
  const inferredOverrideMode =
    raw.pcRelay?.overrideMode === 'chat_bar' ||
    raw.pcRelay?.overrideMode === 'extension_default' ||
    raw.pcRelay?.overrideMode === 'tab_default'
      ? raw.pcRelay.overrideMode
      : rawRelayModel === 'extension_default' || rawRelayModel === 'tab_default'
        ? rawRelayModel
        : def.pcRelay.overrideMode;
  const normalizedRelayModel = normalizeRelayPick(raw.activeRelayModel ?? raw.pcRelay?.defaultModelChoice);
  const normalizedRelayThinking = normalizeNativeRelayThinking(raw.pcRelay?.defaultThinkingChoice);

  const pcRelay: PcRelaySettings = {
    ...def.pcRelay,
    ...(raw.pcRelay ?? {}),
    sessionMode: raw.pcRelay?.sessionMode === 'fresh_per_turn' ? 'fresh_per_turn' : 'reuse_active',
    upgradeBehavior: raw.pcRelay?.upgradeBehavior === 'in_place' ? 'in_place' : 'clean_slate',
    overrideMode: inferredOverrideMode,
    defaultModelChoice: normalizedRelayModel,
    defaultThinkingChoice: normalizedRelayThinking,
    pruneRetentionHours:
      raw.pcRelay?.pruneRetentionHours !== undefined
        ? normalizeBridgeRetentionHours(raw.pcRelay.pruneRetentionHours)
        : def.pcRelay.pruneRetentionHours,
    wrapper: currentWrapper(raw.pcRelay?.wrapper, def.pcRelay.wrapper),
  };

  const externalBridge = {
    ...def.externalBridge,
    ...(raw.externalBridge ?? {}),
    customTargets: Array.isArray(raw.externalBridge?.customTargets)
      ? raw.externalBridge.customTargets
      : [],
    wrapper: currentWrapper(raw.externalBridge?.wrapper, def.externalBridge.wrapper),
  };

  const legacyNestedOp =
    typeof raw.palette?.nestedOpacity === 'number' && Number.isFinite(raw.palette.nestedOpacity)
      ? Math.max(0.1, Math.min(0.75, raw.palette.nestedOpacity))
      : def.palette.nestedOpacity;

  const rawColors =
    Array.isArray(raw.palette?.colors) && raw.palette.colors.length >= 4
      ? raw.palette.colors
      : def.palette.colors;

  const normalizedColors = rawColors.map((c, idx) => {
    const fallbackColor = def.palette.colors[idx % def.palette.colors.length];
    const rawOp = typeof c?.opacity === 'number' && Number.isFinite(c.opacity) ? c.opacity : undefined;
    const clampedOp =
      rawOp !== undefined
        ? Math.max(0.1, Math.min(0.75, rawOp))
        : legacyNestedOp;
    return {
      name: typeof c?.name === 'string' && c.name.trim() ? c.name.trim() : fallbackColor.name,
      semanticLabel:
        typeof c?.semanticLabel === 'string' ? c.semanticLabel : fallbackColor.semanticLabel,
      hex: typeof c?.hex === 'string' && c.hex.trim() ? c.hex.trim() : fallbackColor.hex,
      opacity: Number(clampedOp.toFixed(2)),
    };
  });

  const rawAccentStyle = raw.palette?.nestedAccentStyle;
  const nestedAccentStyle: NestedAccentStyle =
    rawAccentStyle === 'underline' || rawAccentStyle === 'border' || rawAccentStyle === 'ring'
      ? rawAccentStyle
      : (def.palette.nestedAccentStyle ?? 'underline');

  const palette: HighlightPaletteSettings = {
    ...def.palette,
    ...(raw.palette ?? {}),
    colors: normalizedColors,
    nestedOpacity: Number(legacyNestedOp.toFixed(2)),
    nestedAccentEnabled:
      typeof raw.palette?.nestedAccentEnabled === 'boolean'
        ? raw.palette.nestedAccentEnabled
        : false,
    nestedAccentStyle,
  };

  const rawSharpness = raw.pdfRenderSharpness;
  const pdfRenderSharpness: PdfRenderSharpness =
    rawSharpness === 'balanced' || rawSharpness === 'sharp' || rawSharpness === 'ultra'
      ? rawSharpness
      : def.pdfRenderSharpness;

  const showAiContextOnPage =
    typeof raw.showAiContextOnPage === 'boolean'
      ? raw.showAiContextOnPage
      : def.showAiContextOnPage;

  const pencilOnlyModes: PencilOnlyModes = {
    text:
      typeof raw.pencilOnlyModes?.text === 'boolean'
        ? raw.pencilOnlyModes.text
        : def.pencilOnlyModes.text,
    swipe:
      typeof raw.pencilOnlyModes?.swipe === 'boolean'
        ? raw.pencilOnlyModes.swipe
        : def.pencilOnlyModes.swipe,
    textbox:
      typeof raw.pencilOnlyModes?.textbox === 'boolean'
        ? raw.pencilOnlyModes.textbox
        : def.pencilOnlyModes.textbox,
    box:
      typeof raw.pencilOnlyModes?.box === 'boolean'
        ? raw.pencilOnlyModes.box
        : def.pencilOnlyModes.box,
  };

  const toolbarVisibility = {
    ...def.toolbarVisibility,
    ...(raw.toolbarVisibility ?? {}),
  };

  const ocr: OcrSettings = {
    ...def.ocr,
    ...(raw.ocr ?? {}),
    ...(raw.ocr?.autoChosen ? {} : { autoOcrScannedPages: true }),
  };

  const normalizeTierModel = (m: string | undefined): RelayModelChoice => {
    if (m === 'extension_default' || m === 'tab_default') return m;
    return normalizeNativeRelayModel(m);
  };

  // The old defaults were Hydrogen for every tier, but the model was never used. Only an untouched table moves.
  const rawTiers = raw.smartRouter?.relayTiers;
  const untouchedOldTiers =
    upgradingToV3 &&
    rawTiers?.quick?.model === 'hydrogen' && rawTiers.quick.thinking === 'low' &&
    rawTiers.standard?.model === 'hydrogen' && rawTiers.standard.thinking === 'medium' &&
    rawTiers.deep?.model === 'hydrogen' && rawTiers.deep.thinking === 'high';

  const smartRouter: SmartRouterSettings = {
    routerEnabled:
      typeof raw.smartRouter?.routerEnabled === 'boolean'
        ? raw.smartRouter.routerEnabled
        : def.smartRouter.routerEnabled,
    upgradeLadderEnabled:
      typeof raw.smartRouter?.upgradeLadderEnabled === 'boolean'
        ? raw.smartRouter.upgradeLadderEnabled
        : def.smartRouter.upgradeLadderEnabled,
    aiQuestionTriageEnabled:
      typeof raw.smartRouter?.aiQuestionTriageEnabled === 'boolean'
        ? raw.smartRouter.aiQuestionTriageEnabled
        : def.smartRouter.aiQuestionTriageEnabled,
    baselineAgentId:
      typeof raw.smartRouter?.baselineAgentId === 'string' && raw.smartRouter.baselineAgentId.trim()
        ? raw.smartRouter.baselineAgentId.trim()
        : def.smartRouter.baselineAgentId,
    baselineThinking: raw.smartRouter?.baselineThinking ?? def.smartRouter.baselineThinking,
    triageAgentId:
      typeof raw.smartRouter?.triageAgentId === 'string'
        ? raw.smartRouter.triageAgentId.trim()
        : def.smartRouter.triageAgentId,
    upgradeLadder:
      Array.isArray(raw.smartRouter?.upgradeLadder) && raw.smartRouter.upgradeLadder.length > 0
        ? raw.smartRouter.upgradeLadder
        : getDefaultUpgradeLadder(),
    relayTiers: {
      quick: {
        model: normalizeTierModel(raw.smartRouter?.relayTiers?.quick?.model ?? def.smartRouter.relayTiers.quick.model),
        thinking: normalizeNativeRelayThinking(
          raw.smartRouter?.relayTiers?.quick?.thinking ?? def.smartRouter.relayTiers.quick.thinking
        ),
      },
      standard: {
        model: normalizeTierModel(raw.smartRouter?.relayTiers?.standard?.model ?? def.smartRouter.relayTiers.standard.model),
        thinking: normalizeNativeRelayThinking(
          raw.smartRouter?.relayTiers?.standard?.thinking ?? def.smartRouter.relayTiers.standard.thinking
        ),
      },
      deep: {
        model: untouchedOldTiers
          ? def.smartRouter.relayTiers.deep.model
          : normalizeTierModel(rawTiers?.deep?.model ?? def.smartRouter.relayTiers.deep.model),
        thinking: normalizeNativeRelayThinking(
          raw.smartRouter?.relayTiers?.deep?.thinking ?? def.smartRouter.relayTiers.deep.thinking
        ),
      },
    },
    apiTiers: {
      quick: {
        ...def.smartRouter.apiTiers.quick,
        ...(raw.smartRouter?.apiTiers?.quick ?? {}),
      },
      standard: {
        ...def.smartRouter.apiTiers.standard,
        ...(raw.smartRouter?.apiTiers?.standard ?? {}),
      },
      deep: {
        ...def.smartRouter.apiTiers.deep,
        ...(raw.smartRouter?.apiTiers?.deep ?? {}),
      },
    },
  };

  return {
    ...def,
    ...raw,
    providers,
    activeAgentId:
      typeof raw.activeAgentId === 'string' && raw.activeAgentId.trim()
        ? raw.activeAgentId.trim()
        : def.activeAgentId,
    activeThinking: raw.activeThinking ?? def.activeThinking,
    activeRelayModel: normalizedRelayModel,
    visionAgentId:
      typeof raw.visionAgentId === 'string' && raw.visionAgentId.trim()
        ? raw.visionAgentId.trim()
        : def.visionAgentId,
    pipeline,
    smartRouter,
    limits,
    fallback,
    pcRelay,
    imageSearch: {
      searchLayout: raw.imageSearch?.searchLayout === 'floating' ? 'floating' : def.imageSearch.searchLayout,
      viewerLayout: raw.imageSearch?.viewerLayout === 'floating' ? 'floating' : def.imageSearch.viewerLayout,
      primary: raw.imageSearch?.primary === 'pc_relay' ? 'pc_relay' : 'serper',
      autoFallback: raw.imageSearch?.autoFallback !== false,
      // Both legacy choices (8 and 12) migrate to 10 on local load and cloud sync.
      num: IMAGE_RESULT_COUNTS.find(n => n === raw.imageSearch?.num) ?? def.imageSearch.num,
    },
    externalBridge,
    palette,
    highlightLooks: {
      ai: readLook(raw.highlightLooks?.ai, 'block'),
      plain: readLook(raw.highlightLooks?.plain, 'band'),
    },
    plainColorNames: Object.fromEntries(
      Object.entries(raw.plainColorNames ?? {}).filter(([color, name]) => /^#[0-9a-f]{6}$/i.test(color) && typeof name === 'string' && name.trim())
    ),
    bookmarks: readBookmarks(raw.bookmarks),
    pdfRenderSharpness,
    showAiContextOnPage,
    pencilOnlyModes,
    toolbarVisibility,
    interface: readInterface(raw.interface),
    smartWordPaintSwipe:
      typeof raw.smartWordPaintSwipe === 'boolean'
        ? raw.smartWordPaintSwipe
        : def.smartWordPaintSwipe,
    tapRangeAndDoubleTapBlock:
      typeof raw.tapRangeAndDoubleTapBlock === 'boolean'
        ? raw.tapRangeAndDoubleTapBlock
        : def.tapRangeAndDoubleTapBlock,
    ipadNativeTextStabilization:
      typeof raw.ipadNativeTextStabilization === 'boolean'
        ? raw.ipadNativeTextStabilization
        : def.ipadNativeTextStabilization,
    boxNativeTextExtraction:
      typeof raw.boxNativeTextExtraction === 'boolean'
        ? raw.boxNativeTextExtraction
        : def.boxNativeTextExtraction,
    ocr,
    passmed: {
      enabled: raw.passmed?.enabled === true,
      books: raw.passmed?.books ?? def.passmed.books,
    },
    recycleBinDays: readBinDays(raw.recycleBinDays),
    simplePresets: raw.simplePresets === true,
    // One switch was for both before
    showSideNoteBadges: typeof raw.showSideNoteBadges === 'boolean' ? raw.showSideNoteBadges : raw.showThreadBadges !== false,
    notes: {
      badgeTap: raw.notes?.badgeTap === 'preview' ? 'preview' : 'open',
      badgeKinds: raw.notes?.badgeKinds === true,
      showBadges: raw.notes?.showBadges !== false,
      badgeScale: typeof raw.notes?.badgeScale === 'number' ? Math.min(1.5, Math.max(0.4, raw.notes.badgeScale)) || 1 : 1,
      topicButton: raw.notes?.topicButton !== false,
      pictureInk: raw.notes?.pictureInk === 'across' ? 'across' : 'inside',
      pictureOverlap: raw.notes?.pictureOverlap === true,
      boardPaper: raw.notes?.boardPaper === 'blank' ? 'blank' : 'last',
      boardPaperInPreview: raw.notes?.boardPaperInPreview === true,
    },
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : def.updatedAt,
  };
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(sanitizeLegacyGeminiIds(raw)) as Partial<AppSettings>;
    const validAutoSend =
      typeof parsed.autoSendOnNewHighlight === 'string' && parsed.autoSendOnNewHighlight.trim()
        ? parsed.autoSendOnNewHighlight.trim()
        : defaults.autoSendOnNewHighlight;
    const validSwipeInput =
      parsed.swipeInputMode === 'touch-and-pen' || parsed.swipeInputMode === 'pen-only'
        ? parsed.swipeInputMode
        : defaults.swipeInputMode;

    const apiKey = typeof parsed.apiKey === 'string' ? sanitizeApiKey(parsed.apiKey) : defaults.apiKey;
    const selectedModel =
      typeof parsed.selectedModel === 'string' && parsed.selectedModel.trim()
        ? parsed.selectedModel.trim()
        : defaults.selectedModel;
    const availableModels =
      Array.isArray(parsed.availableModels) && parsed.availableModels.length > 0
        ? parsed.availableModels
        : defaults.availableModels;

    const preferences = mergePreferencesWithDefaults(
      parsed.preferences,
      apiKey,
      selectedModel,
      availableModels,
      validSwipeInput
    );

    // Keep legacy swipeInputMode aligned with per-mode pencilOnlyModes.swipe
    const syncedSwipeInput: SwipeInputMode = preferences.pencilOnlyModes.swipe
      ? 'pen-only'
      : 'touch-and-pen';

    // Sync legacy apiKey from gemini-default provider if present
    const defaultGemini = preferences.providers.find((p) => p.id === 'gemini-default');
    const syncedApiKey = defaultGemini?.apiKey || apiKey;

    return {
      apiKey: syncedApiKey,
      selectedModel,
      manualModelOverride:
        typeof parsed.manualModelOverride === 'string' ? parsed.manualModelOverride.trim() : '',
      availableModels,
      systemPrompt:
        typeof parsed.systemPrompt === 'string' && parsed.systemPrompt.trim()
          ? parsed.systemPrompt
          : defaults.systemPrompt,
      activeModeId:
        typeof parsed.activeModeId === 'string' && parsed.activeModeId.trim()
          ? parsed.activeModeId.trim()
          : defaults.activeModeId,
      briefMode: Boolean(parsed.briefMode),
      theme: parsed.theme === 'dark' || parsed.theme === 'light' ? parsed.theme : defaults.theme,
      autoSendOnNewHighlight: validAutoSend,
      swipeInputMode: syncedSwipeInput,
      preferences,
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    // Keep gemini-default provider and legacy top-level fields in sync
    const defaultGemini = settings.preferences.providers.find((p) => p.id === 'gemini-default');
    const sanitizedKey = sanitizeApiKey(defaultGemini?.apiKey ?? settings.apiKey);

    const sanitizedProviders = settings.preferences.providers.map((p) => ({
      ...p,
      apiKey: sanitizeApiKey(p.apiKey),
    }));

    const sanitized: AppSettings = {
      ...settings,
      apiKey: sanitizedKey,
      selectedModel: settings.selectedModel.trim() || 'gemini-2.5-flash',
      manualModelOverride: settings.manualModelOverride.trim(),
      activeModeId: settings.activeModeId.trim() || DEFAULT_MODE_ID,
      briefMode: Boolean(settings.briefMode),
      preferences: {
        ...settings.preferences,
        providers: sanitizedProviders,
      },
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
  const parsed = parseAgentId(settings.preferences.activeAgentId);
  if (parsed?.category === 'auto_chain') {
    return 'Auto Chain';
  }
  if (parsed?.category === 'api') {
    return parsed.modelId;
  }
  if (parsed?.category === 'relay') {
    const { overrideMode } = settings.preferences.pcRelay;
    const pick = settings.preferences.activeRelayModel;
    return `PC Relay · ${
      overrideMode !== 'chat_bar'
        ? formatRelayModelLabel(overrideMode)
        : pick === 'my_tiers'
          ? 'My tiers'
          : formatRelayModelLabel(pick)
    }`;
  }
  if (parsed?.category === 'external') {
    const target = getAllExternalTargets(settings.preferences).find((t) => t.id === parsed.targetId);
    return target?.label || parsed.targetId;
  }
  return (settings.selectedModel || 'gemini-2.5-flash').replace(/^models\//, '');
}

export function getActiveAgentId(settings: AppSettings): string {
  if (settings.manualModelOverride.trim()) {
    return makeApiAgentId('gemini-default', settings.manualModelOverride.trim());
  }
  return (
    settings.preferences.activeAgentId ||
    makeApiAgentId('gemini-default', settings.selectedModel || 'gemini-2.5-flash')
  );
}

export function hasAnyConfiguredApiKey(settings: AppSettings): boolean {
  if (settings.apiKey.trim()) return true;
  return settings.preferences.providers.some(
    (p) => p.enabled && (p.apiKey.trim().length > 0 || p.kind === 'custom_openai')
  );
}

/**
 * Strips API keys from preferences for safe export or default cloud sync unless opted in.
 */
export function stripSecretsFromPreferences(prefs: PreferencesConfig): PreferencesConfig {
  return {
    ...prefs,
    providers: prefs.providers.map((p) => ({
      ...p,
      apiKey: '',
    })),
  };
}

/**
 * Per-PDF Mode preference helper (localStorage fallback alongside IndexedDB `pdfs.lastModeId`
 * so even huge uncached PDFs still remember their own last selected Mode automatically).
 */
export function getSavedModeForPdf(pdfFingerprint: string): string | null {
  try {
    const raw = localStorage.getItem(PDF_MODE_MAP_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    const val = map[pdfFingerprint];
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setSavedModeForPdf(pdfFingerprint: string, modeId: string): void {
  try {
    const raw = localStorage.getItem(PDF_MODE_MAP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[pdfFingerprint] = modeId;
    localStorage.setItem(PDF_MODE_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}
