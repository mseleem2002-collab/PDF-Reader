import type {
  ChatMessage,
  ChatMessageVersion,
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
  UpgradeLadderRung,
} from '../types';
import {
  clampThinkingForCapability,
  formatCompactModelName,
  getDefaultUpgradeLadder,
} from './modelCapabilities';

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

const QUICK_PRESET_IDS = new Set([
  'brief',
  'define',
  'definition',
  'mnemonic',
  'pearls',
  'high_yield',
  'summary',
  'flashcard',
  'key_points',
]);

const DEEP_PRESET_IDS = new Set([
  'deep_mechanism',
  'mechanism',
  'differential',
  'vignette',
  'exam_trap',
  'compare',
  'diagram',
  'summary_figure',
  'illustration',
  'pathophysiology',
  'clinical_case',
]);

const DEEP_QUESTION_REGEX =
  /\b(differential|reconcile|contradict|step[\s-]*by[\s-]*step|pathophysiolog|mechanism\s+of|why\s+does|compare\s+and\s+contrast|distinguish\s+between|workup|algorithm|diagnostic\s+approach|vignette|critique|complex|multi[\s-]*step|integrate|management\s+algorithm)\b/i;

const STANDARD_QUESTION_REGEX =
  /\b(explain|how\s+does|clinical|management|treatment|diagnosis|features|causes|side\s+effects|complications|table|overview|interpret|meaning|significance)\b/i;

/**
 * Zero-API-call local complexity classifier (Quick / Standard / Deep) used whenever
 * `Auto (Smart)` thinking is active on Baseline thinking or a Fallback Agent Chain slot.
 */
export function classifyQuestionTier(input: SmartClassificationInput): SmartClassificationResult {
  const presets = (input.presets ?? []).map((p) => p.toLowerCase());
  const userText = (input.userText ?? '').trim();
  const selectedText = (input.selectedText ?? '').trim();
  const reasons: string[] = [];
  let score = 0;

  if (input.briefMode) {
    score -= 2;
    reasons.push('brief_mode');
  }

  if (presets.some((p) => DEEP_PRESET_IDS.has(p))) {
    score += 3;
    reasons.push('deep_preset');
  } else if (presets.length > 0 && presets.every((p) => QUICK_PRESET_IDS.has(p))) {
    score -= 2;
    reasons.push('quick_preset');
  } else if (presets.length >= 2) {
    score += 2;
    reasons.push('multi_preset');
  } else if (presets.length === 1) {
    score += 1;
    reasons.push('standard_preset');
  }

  if (input.hasImage) {
    score += 2;
    reasons.push('has_image');
  }

  if (DEEP_QUESTION_REGEX.test(userText)) {
    score += 3;
    reasons.push('deep_cue');
  } else if (STANDARD_QUESTION_REGEX.test(userText)) {
    score += 1;
    reasons.push('standard_cue');
  }

  const questionMarks = (userText.match(/\?/g) ?? []).length;
  if (questionMarks >= 2 || userText.length >= 200) {
    score += 2;
    reasons.push('long_or_multi_question');
  } else if (userText.length >= 75) {
    score += 1;
    reasons.push('moderate_question');
  }

  if (selectedText.length >= 900) {
    score += 2;
    reasons.push('long_highlight');
  } else if (selectedText.length >= 280) {
    score += 1;
    reasons.push('moderate_highlight');
  }

  if ((input.threadDepth ?? 0) >= 4) {
    score += 1;
    reasons.push('deep_thread');
  }

  if (score >= 4) {
    return { tier: 'deep', score, reasons };
  }
  if (score >= 1) {
    return { tier: 'standard', score, reasons };
  }
  return {
    tier: 'quick',
    score,
    reasons: reasons.length > 0 ? reasons : ['quick_default'],
  };
}

/**
 * Resolves `Auto (Smart)` thinking for either Direct API or PC Relay using MarginMD's
 * Quick / Standard / Deep tier mapping (defaulting to Low / Medium / High).
 */
export function resolveAutoSmartThinking(
  tier: SmartRouterTier,
  smartRouter: SmartRouterSettings | undefined,
  targetType: 'api' | 'relay'
): ThinkingLevel {
  const defaultByTier: Record<SmartRouterTier, ThinkingLevel> = {
    quick: 'low',
    standard: 'medium',
    deep: 'high',
  };
  if (targetType === 'relay') {
    const mapped = smartRouter?.relayTiers?.[tier]?.thinking;
    return mapped || defaultByTier[tier];
  }
  const mapped = smartRouter?.apiTiers?.[tier]?.thinking;
  return mapped || defaultByTier[tier];
}

export function getDefaultSmartRouterSettings(): SmartRouterSettings {
  return {
    routerEnabled: true,
    upgradeLadderEnabled: true,
    aiQuestionTriageEnabled: false,
    baselineAgentId: 'api:gemini-default:gemini-4-hydrogen',
    baselineThinking: 'low',
    triageAgentId: '',
    upgradeLadder: getDefaultUpgradeLadder(),
    relayTiers: {
      quick: { model: 'hydrogen', thinking: 'low' },
      standard: { model: 'hydrogen', thinking: 'medium' },
      deep: { model: 'hydrogen', thinking: 'high' },
    },
    apiTiers: {
      quick: { agentId: 'api:gemini-default:gemini-4-hydrogen', thinking: 'low' },
      standard: { agentId: 'api:gemini-default:gemini-4-hydrogen', thinking: 'medium' },
      deep: { agentId: 'api:gemini-default:gemini-4-hydrogen', thinking: 'high' },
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
  pc_default: 'PC default',
  extension_default: 'Use Extension Default',
  tab_default: 'Tab Default',
};

/**
 * Normalizes any persisted or legacy relay model value into one of the four native
 * Gemini Web models (`gemini_auto`, `hydrogen`, `neon`, `carbon`).
 */
export function normalizeNativeRelayModel(raw: string | undefined | null): NativeRelayModel {
  const clean = String(raw || '').trim().toLowerCase();
  if (
    clean === 'hydrogen' ||
    clean === 'gemini-4-hydrogen' ||
    clean === 'gemini-hydrogen' ||
    clean === 'fast'
  ) {
    return 'hydrogen';
  }
  if (
    clean === 'neon' ||
    clean === 'gemini-4-neon' ||
    clean === 'gemini-neon' ||
    clean === 'thinking'
  ) {
    return 'neon';
  }
  if (
    clean === 'carbon' ||
    clean === 'gemini-4-carbon' ||
    clean === 'gemini-carbon' ||
    clean === 'pro'
  ) {
    return 'carbon';
  }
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
      return 'Auto (Router)';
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
  return /hydrogen|neon|gemini-?4|claude-4|claude-opus-4|claude-sonnet-4/i.test(lower) &&
    !lower.includes('carbon') &&
    !lower.includes('flash-lite');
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
  const clamped = clampThinkingForCapability('gemini', modelId, requested);
  if (clamped) return clamped;
  const normalized: ThinkingLevel = requested === 'minimal' ? 'low' : requested;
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
  /** Whether MarginMD Router actively selected the pair */
  autoRouted: boolean;
  /** Classified tier if AI Question Triage ran */
  tier?: SmartRouterTier;
}

/**
 * Enforces clean separation between Gemini Native and MarginMD Router with strict priority:
 * 1. Explicit manual Jump / Upgrade / Try-Next (`skipRouter`) runs the exact requested target.
 * 2. When `smartRouter.routerEnabled` is OFF -> pure Gemini Native mode (strictly honors chat bar picker).
 * 3. When `isRelayAgent` is selected in the chat bar -> Gemini Native PC Relay behavior stays intact.
 * 4. When `smartRouter.routerEnabled` is ON on Direct API:
 *    - Priority 1 (Highest): Explicit manual chat-bar thinking (`low`/`medium`/`high`/`xhigh`)
 *    - Priority 2: Per-preset thinking/model overrides (e.g. `Deep mechanism` -> `Medium`)
 *    - Priority 3: Optional Direct-API AI Question Triage (ONLY if `aiQuestionTriageEnabled` is ON and `triageTier` was returned)
 *    - Priority 4: Default `Value-First` baseline (`Gemini 4 Hydrogen · Low`, or user-configured baseline)
 *    - Zero automatic escalation on medical keywords (`mechanism`, `management`, `compare`) or standard `Box` crops.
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
  classification?: SmartClassificationResult;
  triageTier?: SmartRouterTier | null;
  skipRouter?: boolean;
  routingTag?: 'upgrade' | 'manual_jump' | 'try_next_chain';
  /** Optional check whether baseline agent has credentials/is usable; falls back to primaryAgentId if false */
  baselineAvailable?: boolean;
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
    triageTier = null,
    skipRouter = false,
    routingTag,
    baselineAvailable = true,
  } = params;

  const presetHasThinking =
    presetThinkingOverride && presetThinkingOverride !== 'follow' ? presetThinkingOverride : null;

  // 0. Top-level Auto Chain runs the user's Fallback Agent Chain from step 1
  if (primaryAgentId === 'auto:chain') {
    const nativeModel =
      relayOverrideMode === 'extension_default' || relayOverrideMode === 'tab_default'
        ? relayOverrideMode
        : normalizeNativeRelayModel(chatBarRelayModel);
    const nativeThinking =
      nativeModel === 'gemini_auto' ||
      nativeModel === 'extension_default' ||
      nativeModel === 'tab_default'
        ? null
        : normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking);
    const explicitDirect: 'auto' | ThinkingLevel =
      chatBarThinking === 'low' ||
      chatBarThinking === 'medium' ||
      chatBarThinking === 'high' ||
      chatBarThinking === 'xhigh'
        ? chatBarThinking
        : presetHasThinking ?? 'auto';
    return {
      effectiveAgentId: 'auto:chain',
      requestedRelayModel: nativeModel,
      requestedRelayThinking: nativeThinking,
      directThinkingLevel: explicitDirect,
      routingMode: 'auto_chain',
      autoRouted: false,
    };
  }

  // 1. Explicit Upgrade / Manual Jump / Try Next in Chain bypasses Router completely
  if (skipRouter) {
    if (isRelayAgent) {
      const nativeModel = normalizeNativeRelayModel(chatBarRelayModel);
      if (nativeModel === 'gemini_auto') {
        return {
          effectiveAgentId: primaryAgentId,
          requestedRelayModel: 'gemini_auto',
          requestedRelayThinking: null,
          directThinkingLevel: 'auto',
          routingMode: routingTag || 'manual',
          autoRouted: false,
        };
      }
      const nativeThinking = normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking);
      return {
        effectiveAgentId: primaryAgentId,
        requestedRelayModel: nativeModel,
        requestedRelayThinking: nativeThinking,
        directThinkingLevel: nativeThinking,
        routingMode: routingTag || 'manual',
        autoRouted: false,
      };
    }
    const explicitDirect: 'auto' | ThinkingLevel =
      chatBarThinking === 'low' ||
      chatBarThinking === 'medium' ||
      chatBarThinking === 'high' ||
      chatBarThinking === 'xhigh'
        ? chatBarThinking
        : 'auto';
    return {
      effectiveAgentId: primaryAgentId,
      requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
      requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
      directThinkingLevel: explicitDirect,
      routingMode: routingTag || 'manual',
      autoRouted: false,
    };
  }

  // 2. Gemini Native PC Relay mode (always honors Pass 2 native Gemini Web pickers cleanly)
  if (isRelayAgent) {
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

  // 3. Direct API — Explicit manual chat-bar thinking ALWAYS has highest priority
  const isManualDirectThinking =
    chatBarThinking === 'low' ||
    chatBarThinking === 'medium' ||
    chatBarThinking === 'high' ||
    chatBarThinking === 'xhigh';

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

  // 4. MarginMD Router OFF -> pure Gemini Native mode on Direct API (strictly honors chat bar picker)
  if (!smartRouter.routerEnabled) {
    return {
      effectiveAgentId: presetAgentOverride || primaryAgentId,
      requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
      requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
      directThinkingLevel: presetHasThinking ?? 'auto',
      routingMode: presetHasThinking || presetAgentOverride ? 'preset' : 'native',
      autoRouted: false,
    };
  }

  // 5. MarginMD Router ON -> Per-preset overrides take priority over Triage & Value-First baseline
  const baselineAgent =
    baselineAvailable && smartRouter.baselineAgentId
      ? smartRouter.baselineAgentId
      : primaryAgentId;

  const localTier: SmartRouterTier = params.classification?.tier ?? 'quick';
  const resolvedBaselineThinking: ThinkingLevel =
    smartRouter.baselineThinking === 'auto'
      ? resolveAutoSmartThinking(localTier, smartRouter, 'api')
      : smartRouter.baselineThinking || 'low';

  if (presetAgentOverride || presetHasThinking) {
    return {
      effectiveAgentId: presetAgentOverride || baselineAgent,
      requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
      requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
      directThinkingLevel: presetHasThinking ?? resolvedBaselineThinking,
      routingMode: 'preset',
      autoRouted: false,
    };
  }

  // 6. Optional AI Question Triage (only when enabled AND classifier produced a tier)
  if (smartRouter.aiQuestionTriageEnabled && triageTier) {
    const tierCfg = smartRouter.apiTiers[triageTier];
    return {
      effectiveAgentId: tierCfg.agentId || baselineAgent,
      requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
      requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
      directThinkingLevel: tierCfg.thinking || resolvedBaselineThinking,
      routingMode: `triage:${triageTier}`,
      autoRouted: true,
      tier: triageTier,
    };
  }

  // 7. Default Value-First baseline (fixed level OR Auto (Smart) local triage)
  return {
    effectiveAgentId: baselineAgent,
    requestedRelayModel: normalizeNativeRelayModel(chatBarRelayModel),
    requestedRelayThinking: normalizeNativeRelayThinking(chatBarRelayThinking ?? chatBarThinking),
    directThinkingLevel: resolvedBaselineThinking,
    routingMode:
      smartRouter.baselineThinking === 'auto'
        ? `router:auto_smart:${localTier}`
        : 'router:baseline',
    autoRouted: true,
    ...(smartRouter.baselineThinking === 'auto' ? { tier: localTier } : {}),
  };
}

export function buildAutoFooterBadge(params: {
  autoRouted: boolean;
  isRelay: boolean;
  resolvedModel: string;
  resolvedThinking?: string | null;
}): string {
  const cleanModel = params.resolvedModel.replace(/^PC Relay\s*·\s*/i, '').trim() || 'Unknown';
  const rawThink = params.resolvedThinking?.trim() || '';
  const thinkLbl =
    rawThink && !/^managed by gemini$/i.test(rawThink) ? formatThinkingLabel(rawThink) : '';
  const alreadyHasThink =
    Boolean(thinkLbl) && cleanModel.toLowerCase().includes(`(${thinkLbl.toLowerCase()})`);
  const modelWithThink = thinkLbl && !alreadyHasThink ? `${cleanModel} (${thinkLbl})` : cleanModel;
  if (params.isRelay) {
    return params.autoRouted
      ? `Router → PC Relay · ${modelWithThink}`
      : `PC Relay · ${modelWithThink}`;
  }
  return params.autoRouted ? `Router → ${modelWithThink}` : modelWithThink;
}

// --- Same-Message Version Log Helpers ---

/**
 * Returns the normalized version array for any assistant message, remaining 100%
 * backward-compatible with legacy single-body messages.
 */
export function getMessageVersions(msg: ChatMessage): ChatMessageVersion[] {
  if (Array.isArray(msg.versions) && msg.versions.length > 0) {
    return msg.versions;
  }
  return [
    {
      id: msg.versionId || `${msg.id}_v0`,
      provider: msg.providerLabel || msg.sourceLabel || 'AI',
      providerId: msg.providerId,
      agentId: msg.agentId,
      model: msg.modelUsed || msg.model || 'Model',
      thinking: msg.resolvedThinking,
      markdown: msg.text,
      tokens: msg.tokens,
      estimatedCostUsd: msg.estimatedCostUsd,
      costTier: msg.costTier,
      failoverTrail: msg.failoverTrail,
      groundingSources: msg.groundingSources,
      routingMode: msg.routingMode,
      sourceLabel: msg.sourceLabel,
      relaySession: msg.relaySession,
      createdAt: msg.timestamp,
    },
  ];
}

export function getActiveVersionIndex(msg: ChatMessage): number {
  const versions = getMessageVersions(msg);
  if (typeof msg.activeVersionIndex === 'number') {
    return Math.max(0, Math.min(versions.length - 1, Math.floor(msg.activeVersionIndex)));
  }
  return versions.length - 1;
}

export function getActiveMessageVersion(msg: ChatMessage): ChatMessageVersion {
  const versions = getMessageVersions(msg);
  return versions[getActiveVersionIndex(msg)] ?? versions[0];
}

/**
 * Synchronizes top-level `ChatMessage` display fields with `versions[activeIndex]`
 * so legacy consumers (exports, search, quote jump, filters) always see the active version.
 */
export function materializeMessageActiveVersion(
  msg: ChatMessage,
  versions: ChatMessageVersion[],
  activeIndex: number
): ChatMessage {
  const clampedIdx = Math.max(0, Math.min(versions.length - 1, activeIndex));
  const active = versions[clampedIdx];
  if (!active) return msg;
  return {
    ...msg,
    text: active.markdown,
    versionId: active.id,
    versions,
    activeVersionIndex: clampedIdx,
    versionUpdatedAt: Date.now(),
    model: active.model,
    modelUsed: active.model,
    providerId: active.providerId ?? msg.providerId,
    providerLabel: active.provider || msg.providerLabel,
    agentId: active.agentId ?? msg.agentId,
    resolvedThinking: active.thinking,
    routingMode: active.routingMode,
    sourceLabel: active.sourceLabel,
    relaySession: active.relaySession,
    groundingSources:
      active.groundingSources && active.groundingSources.length > 0
        ? active.groundingSources
        : undefined,
    tokens: active.tokens,
    estimatedCostUsd: active.estimatedCostUsd,
    costTier: active.costTier,
    failoverTrail:
      active.failoverTrail && active.failoverTrail.length > 0 ? active.failoverTrail : undefined,
  };
}

/**
 * Formats a concise label for a version switcher pill.
 * For PC Relay versions, renders the exact reported `actualModel` string
 * (e.g. `PC Relay · Hydrogen`, `PC Relay · Neon (fallback from Hydrogen)`,
 * `PC Relay · Neon (PC default)`), appending `(<actualThinking>)` only when non-empty.
 */
export function formatVersionPillLabel(version: ChatMessageVersion): string {
  const isRelay =
    version.providerId === 'pc_relay' ||
    version.agentId === 'relay:gemini_web' ||
    version.costTier === 'relay';
  const rawThink = version.thinking?.trim() || '';
  const thinkLbl =
    rawThink && !/^managed by gemini$/i.test(rawThink) ? formatThinkingLabel(rawThink) : '';
  if (isRelay) {
    const cleanActual = (version.model || '').replace(/^PC Relay\s*·\s*/i, '').trim() || 'Unknown';
    const alreadyHasThink =
      Boolean(thinkLbl) && cleanActual.toLowerCase().includes(`(${thinkLbl.toLowerCase()})`);
    const withThink = thinkLbl && !alreadyHasThink ? `${cleanActual} (${thinkLbl})` : cleanActual;
    return `PC Relay · ${withThink}`;
  }
  const shortModel = formatCompactModelName(version.model);
  return thinkLbl ? `${shortModel} (${thinkLbl})` : shortModel;
}

/**
 * Parses a saved or reported model string (e.g. `PC Relay · HydrogenMedium (fallback from Hydrogen)`,
 * `Hydrogen (PC default)`, `NeonHigh`) into its normalized canonical base model string and any
 * concatenated or inline thinking suffix.
 */
function parseModelAndEmbeddedThinking(rawModel: string | undefined | null): {
  baseModelLower: string;
  embeddedThinkingLower: string;
} {
  let cleaned = String(rawModel || '')
    .replace(/^Router\s*→\s*/i, '')
    .replace(/^PC Relay\s*·\s*/i, '')
    .trim();

  // Extract thinking level if present inside parentheticals like "(Medium)" (ignoring fallback/default notes)
  let embeddedThinkingLower = '';
  const parenMatches = cleaned.match(/\(([^)]*)\)/g) ?? [];
  for (const rawParen of parenMatches) {
    const inner = rawParen.slice(1, -1).trim().toLowerCase();
    if (/^(x-?high|extra\s+high|high|medium|low|minimal)$/.test(inner)) {
      embeddedThinkingLower = inner.replace(/[\s-]+/g, '');
      if (embeddedThinkingLower === 'extrahigh') embeddedThinkingLower = 'xhigh';
    }
  }

  // Strip parenthetical annotations such as (PC default), (fallback from Hydrogen), (requested ...), (Medium)
  cleaned = cleaned.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();

  // Detect and strip concatenated or spaced trailing thinking suffix (e.g. HydrogenMedium, NeonHigh, CarbonLow, Hydrogen XHigh)
  const suffixMatch = cleaned.match(
    /^(.*?)(?:[\s·•-]+)?(x-?high|extra\s*high|medium|high|low)$/i
  );
  if (suffixMatch && suffixMatch[1] && suffixMatch[1].trim().length >= 3) {
    const candidateBase = suffixMatch[1].trim();
    if (/(?:hydrogen|neon|carbon|auto|gemini|flash|pro|fast|thinking)/i.test(candidateBase)) {
      cleaned = candidateBase;
      if (!embeddedThinkingLower) {
        const rawSuffix = suffixMatch[2].toLowerCase().replace(/[\s-]+/g, '');
        embeddedThinkingLower = rawSuffix === 'extrahigh' ? 'xhigh' : rawSuffix;
      }
    }
  }

  return {
    baseModelLower: cleaned.toLowerCase(),
    embeddedThinkingLower,
  };
}

function getModelTierRank(modelLower: string): number {
  if (!modelLower) return 0;
  if (/(?:^|\b)carbon(?:low|medium|high|x-?high)?(?:\b|$)/.test(modelLower) || modelLower.includes('gemini-4-carbon')) return 3;
  if (/(?:^|\b)neon(?:low|medium|high|x-?high)?(?:\b|$)/.test(modelLower) || modelLower.includes('gemini-4-neon')) return 2;
  if (/(?:^|\b)hydrogen(?:low|medium|high|x-?high)?(?:\b|$)/.test(modelLower) || modelLower.includes('gemini-4-hydrogen')) return 1;
  return 0;
}

function getThinkingRank(thinkingLower: string): number {
  switch (thinkingLower.replace(/[\s-]+/g, '')) {
    case 'low':
    case 'minimal':
      return 1;
    case 'medium':
      return 2;
    case 'high':
      return 3;
    case 'xhigh':
    case 'extrahigh':
      return 4;
    default:
      return 0;
  }
}

function getRungTierRank(rung: UpgradeLadderRung): number {
  if (rung.targetType === 'relay') {
    return getModelTierRank(rung.relayModel || 'neon');
  }
  const rungModelId = rung.agentId.split(':').slice(2).join(':').toLowerCase();
  return getModelTierRank(rungModelId);
}

/**
 * Finds the next enabled higher rung in the Quality-First Upgrade Ladder above the current
 * active version of an assistant reply.
 * Never offers `Hydrogen (Medium)` (or lower) if the actual answering model is already
 * `Hydrogen` at equal/higher thinking (including legacy `HydrogenMedium` / `(PC default)` strings
 * or PC Relay Hydrogen with unverified thinking) or a stronger tier (`Neon`, `Carbon`).
 */
export function findNextUpgradeLadderRung(
  ladder: readonly UpgradeLadderRung[],
  activeVersion: ChatMessageVersion,
  options?: { relayEnabled?: boolean }
): UpgradeLadderRung | null {
  const enabledRungs = ladder.filter((r) => {
    if (!r.enabled) return false;
    if (r.targetType === 'relay' && options?.relayEnabled === false) return false;
    return true;
  });
  if (enabledRungs.length === 0) return null;

  const curIsRelay =
    activeVersion.providerId === 'pc_relay' ||
    activeVersion.agentId === 'relay:gemini_web' ||
    activeVersion.costTier === 'relay';
  const { baseModelLower, embeddedThinkingLower } = parseModelAndEmbeddedThinking(
    activeVersion.model
  );
  const curTier = getModelTierRank(baseModelLower);
  const curThinkLower = (activeVersion.thinking || '').trim().toLowerCase();
  const explicitThinkRank = Math.max(
    getThinkingRank(curThinkLower),
    getThinkingRank(embeddedThinkingLower)
  );
  // If PC Relay answered with Hydrogen/Neon without a verifiable thinking picker on Gemini Web,
  // treat its effective thinking rank as at least Medium (2) for Hydrogen / High (3) for Neon so
  // we never offer a lateral/downgrade `Upgrade → Hydrogen (Medium)` button.
  const effectiveThinkRank =
    explicitThinkRank > 0
      ? explicitThinkRank
      : curIsRelay && curTier === 1
        ? 2
        : curIsRelay && curTier >= 2
          ? 3
          : 1;

  // Carbon is already top tier
  if (curTier >= 3) {
    return null;
  }

  // For any known tier (Hydrogen = 1, Neon = 2), pick the first enabled rung that is strictly stronger:
  // either a strictly higher model tier, OR the same model tier with strictly higher thinking rank.
  if (curTier >= 1) {
    for (const rung of enabledRungs) {
      const rungTier = getRungTierRank(rung);
      const rungThinkRank = getThinkingRank(rung.thinking.toLowerCase());
      if (rungTier > curTier) {
        return rung;
      }
      if (rungTier === curTier && rungThinkRank > effectiveThinkRank) {
        return rung;
      }
    }
    return null;
  }

  // If the current reply came from a non-ladder / lower-tier model (e.g., Auto, Unknown, 3.8 Flash, 2.5 Flash),
  // step to rung #2 (e.g. Hydrogen · Medium) if rung #1 is baseline Low, or rung #1 if only 1 rung exists.
  return enabledRungs[Math.min(1, enabledRungs.length - 1)] ?? enabledRungs[0] ?? null;
}

export function formatUpgradeRungShortLabel(rung: UpgradeLadderRung): string {
  const thinkLbl = formatThinkingLabel(rung.thinking);
  if (rung.targetType === 'relay') {
    const m = formatCompactModelName('', rung.relayModel || 'neon');
    return `${m} (${thinkLbl})`;
  }
  const modelId = rung.agentId.split(':').slice(2).join(':');
  const m = formatCompactModelName(modelId);
  return `${m} (${thinkLbl})`;
}
