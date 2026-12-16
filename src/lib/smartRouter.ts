import type {
  NativeRelayModel,
  NativeRelayThinking,
  PresetThinkingOverride,
  RelayModelChoice,
  RelayOverrideMode,
  SmartRouterSettings,
  SmartRouterTier,
  ThinkingLevel,
  ThinkingSelection,
  UnifiedAgentOption,
} from '../types';

export interface SmartClassificationInput {
  briefMode?: boolean;
  selectedText?: string;
  userText?: string;
  presets?: readonly string[];
  hasImage?: boolean;
  threadDepth?: number;
}

export interface SmartClassificationResult {
  tier: SmartRouterTier;
  score: number;
  reasons: string[];
}

const DEEP_CLINICAL_CUE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'differentiate', regex: /\b(differentiate|differential|ddx|distinguish)\b/i },
  { label: 'compare', regex: /\b(compare|comparison|contrast|versus|vs\.?)\b/i },
  { label: 'mechanism', regex: /\b(mechanism|pathophysiology|pathogenesis|pathway|cascade)\b/i },
  { label: 'vignette', regex: /\b(vignette|case|patient presents|year-old|\byo\b)\b/i },
  { label: 'management', regex: /\b(management|treat|treatment|therapy|first-line|regimen|algorithm)\b/i },
  { label: 'guidelines', regex: /\b(guideline|guidelines|nice|aha|esc|criteria|staging|score)\b/i },
  { label: 'reconcile', regex: /\b(reconcile|contradict|discrepancy|conflict|exception)\b/i },
  { label: 'calculate', regex: /\b(calculate|calculation|formula|sensitivity|specificity|nnt|anion gap|osmolar)\b/i },
  { label: 'why', regex: /\b(why|explain why|rationale|cause-and-effect)\b/i },
  { label: 'diagram', regex: /\b(diagram|flowchart|mermaid|svg|table|matrix)\b/i },
];

const QUICK_LOOKUP_REGEX =
  /\b(define|definition|what is|mnemonic|abbreviation|acronym|normal range|units|translate|tldr|tl;dr|key takeaway)\b/i;

const DEEP_PRESET_IDS = new Set([
  'differentials',
  'mechanism',
  'management',
  'why',
  'red_flags',
  'exam_pearls',
  'diagram',
  'flowchart',
  'mermaid',
  'compare',
  'vignette',
]);

const QUICK_PRESET_IDS = new Set(['define', 'key_takeaways', 'memory_hook', 'tldr', 'brief']);

/**
 * Zero-API-call client-side classifier that routes each outgoing prompt into
 * `quick`, `standard`, or `deep` based on Brief toggle, highlight + prompt length,
 * image attachment, clinical complexity cues, presets, and thread depth.
 */
export function classifyQuestionTier(input: SmartClassificationInput): SmartClassificationResult {
  let score = 0;
  const reasons: string[] = [];

  const combinedText = `${input.selectedText ?? ''}\n${input.userText ?? ''}`.trim();
  const totalLen = combinedText.length;

  if (input.briefMode) {
    score -= 2;
    reasons.push('brief_mode');
  }

  if (totalLen > 900) {
    score += 2;
    reasons.push('long_passage');
  } else if (totalLen > 350) {
    score += 1;
    reasons.push('medium_passage');
  } else if (totalLen < 110 && !input.hasImage && (!input.presets || input.presets.length === 0)) {
    score -= 1;
    reasons.push('short_prompt');
  }

  if (input.hasImage) {
    score += 2;
    reasons.push('image_attached');
  }

  let cueHits = 0;
  for (const cue of DEEP_CLINICAL_CUE_PATTERNS) {
    if (cue.regex.test(combinedText)) {
      cueHits += 1;
      reasons.push(`cue:${cue.label}`);
      if (cueHits >= 4) break;
    }
  }
  score += cueHits;

  if (cueHits === 0 && QUICK_LOOKUP_REGEX.test(combinedText) && totalLen < 450) {
    score -= 1;
    reasons.push('quick_lookup');
  }

  const presetIds = input.presets ?? [];
  if (presetIds.length >= 2) {
    score += 1;
    reasons.push('multi_preset');
  }
  if (presetIds.some((id) => DEEP_PRESET_IDS.has(id.toLowerCase()))) {
    score += 1;
    reasons.push('deep_preset');
  } else if (
    presetIds.length === 1 &&
    QUICK_PRESET_IDS.has(presetIds[0].toLowerCase()) &&
    cueHits === 0
  ) {
    score -= 1;
    reasons.push('quick_preset');
  }

  const depth = input.threadDepth ?? 0;
  if (depth >= 6) {
    score += 2;
    reasons.push('deep_thread');
  } else if (depth >= 2) {
    score += 1;
    reasons.push('followup_thread');
  }

  const tier: SmartRouterTier = score <= -1 ? 'quick' : score <= 2 ? 'standard' : 'deep';
  return { tier, score, reasons };
}

export function getDefaultSmartRouterSettings(): SmartRouterSettings {
  return {
    relayTiers: {
      quick: { model: 'hydrogen', thinking: 'low' },
      standard: { model: 'hydrogen', thinking: 'medium' },
      deep: { model: 'hydrogen', thinking: 'high' },
    },
    apiTiers: {
      quick: { agentId: '', thinking: 'low' },
      standard: { agentId: '', thinking: 'medium' },
      deep: { agentId: '', thinking: 'high' },
    },
  };
}

export const NATIVE_RELAY_MODELS: readonly NativeRelayModel[] = [
  'gemini_auto',
  'hydrogen',
  'neon',
  'carbon',
];

export const NATIVE_RELAY_THINKING_LEVELS: readonly NativeRelayThinking[] = [
  'low',
  'medium',
  'high',
];

export const RELAY_MODEL_LABELS: Record<RelayModelChoice, string> = {
  gemini_auto: 'Auto',
  hydrogen: 'Hydrogen',
  neon: 'Neon',
  carbon: 'Carbon',
  extension_default: 'Use Extension Default',
  tab_default: 'Tab Default',
};

/**
 * Normalizes any persisted or legacy relay model value into one of the four native
 * Gemini Web models (`gemini_auto`, `hydrogen`, `neon`, `carbon`).
 */
export function normalizeNativeRelayModel(raw: string | undefined | null): NativeRelayModel {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'hydrogen' || clean === 'fast') return 'hydrogen';
  if (clean === 'neon' || clean === 'thinking') return 'neon';
  if (clean === 'carbon' || clean === 'pro') return 'carbon';
  return 'gemini_auto';
}

/**
 * Normalizes any persisted relay thinking value into one of the three native
 * Gemini Web thinking depths (`low`, `medium`, `high`), defaulting to `low`.
 */
export function normalizeNativeRelayThinking(raw: string | undefined | null): NativeRelayThinking {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'medium') return 'medium';
  if (clean === 'high' || clean === 'xhigh') return 'high';
  return 'low';
}

export function formatRelayModelLabel(choice: string | undefined | null): string {
  if (!choice) return 'Gemini Web';
  const key = choice as RelayModelChoice;
  return RELAY_MODEL_LABELS[key] ?? choice;
}

export function formatThinkingLabel(level: string | undefined | null): string {
  if (!level) return '';
  switch (level.toLowerCase()) {
    case 'auto':
    case 'auto_smart':
      return 'Auto (Smart)';
    case 'managed_by_gemini':
    case 'managed by gemini':
      return 'Managed by Gemini';
    case 'extension_default':
      return 'Ext. Default';
    case 'tab_default':
      return 'Tab Default';
    case 'low':
    case 'minimal':
      return 'Low';
    case 'medium':
      return 'Medium';
    case 'high':
      return 'High';
    case 'xhigh':
      return 'xHigh';
    default:
      return level;
  }
}

/**
 * Reports whether a Direct API model ID supports `xHigh` thinking depth.
 * Strictly FALSE for PC Relay and unsupported Direct API models.
 */
export function modelSupportsXhigh(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  const lower = modelId.toLowerCase();
  return /hydrogen|neon|carbon|gemini-?4|o[34]|gpt-5|claude-4|claude-opus-4|claude-sonnet-4/i.test(
    lower
  );
}

export function agentSupportsXhigh(agent: UnifiedAgentOption | undefined | null): boolean {
  if (!agent || agent.category !== 'api') return false;
  return modelSupportsXhigh(agent.modelId);
}

/**
 * Clamps thinking levels cleanly for Direct API models.
 * Specifically guards `gemini-4-hydrogen`: NEVER returns `minimal` (maps `minimal` -> `low`),
 * preserving `low` | `medium` | `high` | `xhigh` where supported.
 */
export function clampThinkingLevelForDirectModel(
  modelId: string,
  requested: ThinkingLevel | 'minimal'
): ThinkingLevel {
  const lower = modelId.toLowerCase();
  const normalized: ThinkingLevel = requested === 'minimal' ? 'low' : requested;

  // Gemini 4 Hydrogen explicitly supports low / medium / high / xhigh (never minimal)
  if (lower.includes('hydrogen')) {
    return normalized;
  }

  if (normalized === 'xhigh' && !modelSupportsXhigh(modelId)) {
    return 'high';
  }
  return normalized;
}

export interface ResolvedRoutePlan {
  /** Final agentId to invoke (Direct API or `relay:gemini_web`) */
  effectiveAgentId: string;
  /** For PC Relay jobs: model sent to `bridge_jobs.requested_model` */
  requestedRelayModel: RelayModelChoice;
  /** For PC Relay jobs: thinking sent to `bridge_jobs.requested_thinking` (null when Gemini Auto manages it) */
  requestedRelayThinking: ThinkingSelection | null;
  /** For Direct API calls: resolved thinking level (or `'auto'` for model default) */
  directThinkingLevel: 'auto' | ThinkingLevel;
  /** Clean `routing_mode` stamp for `bridge_jobs` and footer */
  routingMode: string;
  /** Whether Smart Auto Router actively chose the tier */
  autoRouted: boolean;
  /** Classified tier if auto-routed */
  tier?: SmartRouterTier;
}

/**
 * Enforces strict priority:
 * 1. Explicit manual model/thinking choice in the chat bar ALWAYS overrides preset defaults
 *    and automatic routing.
 * 2. Preset defaults only apply when the chat bar is in automatic mode (never overriding
 *    an explicit manual chat-bar selection or Gemini Web's locked `Auto` thinking state).
 * 3. Smart Auto Router applies only for Direct API `auto` mode.
 */
export function resolveSmartRoutePlan(params: {
  primaryAgentId: string;
  isRelayAgent: boolean;
  relayOverrideMode?: RelayOverrideMode;
  chatBarRelayModel: NativeRelayModel;
  chatBarRelayThinking?: NativeRelayThinking;
  chatBarThinking: ThinkingSelection;
  presetAgentOverride?: string;
  presetThinkingOverride?: PresetThinkingOverride;
  smartRouter: SmartRouterSettings;
  classification: SmartClassificationResult;
}): ResolvedRoutePlan {
  const {
    primaryAgentId,
    isRelayAgent,
    relayOverrideMode = 'chat_bar',
    chatBarRelayModel,
    chatBarRelayThinking,
    chatBarThinking,
    presetAgentOverride,
    presetThinkingOverride,
    smartRouter,
    classification,
  } = params;

  const tier = classification.tier;
  const presetHasThinking =
    presetThinkingOverride && presetThinkingOverride !== 'follow' ? presetThinkingOverride : null;

  if (isRelayAgent) {
    // Settings -> PC Relay explicit delegation to Extension Default or Tab Default
    if (relayOverrideMode === 'extension_default' || relayOverrideMode === 'tab_default') {
      return {
        effectiveAgentId: primaryAgentId,
        requestedRelayModel: relayOverrideMode,
        requestedRelayThinking: relayOverrideMode,
        directThinkingLevel: 'auto',
        routingMode: relayOverrideMode,
        autoRouted: false,
      };
    }

    const nativeModel = normalizeNativeRelayModel(chatBarRelayModel);

    // Native Gemini Auto: select Auto on gemini.google.com and NEVER touch thinking dropdown
    if (nativeModel === 'gemini_auto') {
      return {
        effectiveAgentId: primaryAgentId,
        requestedRelayModel: 'gemini_auto',
        requestedRelayThinking: null,
        directThinkingLevel: 'auto',
        routingMode: 'gemini_auto',
        autoRouted: false,
      };
    }

    // Explicit manual native Gemini model (Hydrogen / Neon / Carbon) + manual thinking (Low / Medium / High)
    // Strictly overrides any preset defaults or automatic routing.
    const nativeThinking = normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking);
    return {
      effectiveAgentId: primaryAgentId,
      requestedRelayModel: nativeModel,
      requestedRelayThinking: nativeThinking,
      directThinkingLevel: nativeThinking,
      routingMode: 'manual',
      autoRouted: false,
    };
  }

  // Direct API routing
  const apiTierCfg = smartRouter.apiTiers[tier];
  const isManualDirectThinking =
    chatBarThinking === 'low' ||
    chatBarThinking === 'medium' ||
    chatBarThinking === 'high' ||
    chatBarThinking === 'xhigh';

  // Strict priority: explicit manual chat-bar thinking overrides preset defaults and Smart Auto Router
  if (isManualDirectThinking) {
    return {
      effectiveAgentId: primaryAgentId,
      requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
      requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
      directThinkingLevel: chatBarThinking,
      routingMode: 'manual',
      autoRouted: false,
    };
  }

  // Chat bar is on Auto (Smart) for Direct API: allow preset defaults first, then Smart Auto Router
  const effectiveAgentId =
    presetAgentOverride || (apiTierCfg.agentId ? apiTierCfg.agentId : primaryAgentId);
  const directThinkingLevel: 'auto' | ThinkingLevel = presetHasThinking ?? apiTierCfg.thinking;
  const autoRouted = !presetHasThinking;

  return {
    effectiveAgentId,
    requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
    requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
    directThinkingLevel,
    routingMode: autoRouted ? `auto:${tier}` : 'preset',
    autoRouted,
    tier: autoRouted ? tier : undefined,
  };
}

export function buildAutoFooterBadge(params: {
  autoRouted: boolean;
  isRelay: boolean;
  resolvedModel: string;
  resolvedThinking?: string | null;
}): string {
  const cleanModel = params.resolvedModel.replace(/^PC Relay\s*·\s*/i, '').trim() || 'Gemini Web';
  const rawThink = params.resolvedThinking?.trim() || '';
  const thinkLbl =
    rawThink && !/^managed by gemini$/i.test(rawThink) ? formatThinkingLabel(rawThink) : '';
  const modelWithThink = thinkLbl ? `${cleanModel} (${thinkLbl})` : cleanModel;
  if (params.isRelay) {
    return params.autoRouted
      ? `Auto → PC Relay · ${modelWithThink}`
      : `PC Relay · ${modelWithThink}`;
  }
  return params.autoRouted ? `Auto → ${modelWithThink}` : modelWithThink;
}
