import type {
  FailoverChainEntry,
  MessageTokenUsage,
  NativeRelayModel,
  ProviderConfig,
  ProviderKind,
  ThinkingLevel,
  UpgradeLadderRung,
} from '../types';

export type ThinkingParamType =
  | 'gemini_thinking_level'
  | 'gemini_thinking_budget'
  | 'anthropic_thinking'
  | 'openai_reasoning_effort'
  | 'deepseek_thinking'
  | 'relay_native'
  | 'none';

export interface ModelCapabilitySpec {
  supportsVision: boolean;
  supportsWebSearch: boolean;
  /** Whether Gemini Free API supports Google Search grounding on this model */
  supportsFreeTierWebSearch: boolean;
  thinkingParamType: ThinkingParamType;
  supportedThinkingLevels: readonly ThinkingLevel[];
  /** Approximate USD per 1M tokens for paid Direct API estimation */
  inputCostPer1M: number;
  cachedInputCostPer1M: number;
  outputCostPer1M: number;
  thinkingCostPer1M: number;
}

const ALL_LEVELS: readonly ThinkingLevel[] = ['low', 'medium', 'high', 'xhigh'];
const THREE_LEVELS: readonly ThinkingLevel[] = ['low', 'medium', 'high'];
const NO_LEVELS: readonly ThinkingLevel[] = [];

/**
 * Declarative per-model capability and cost specification map.
 * Used for pre-flight failover guards, thinking parameter clamping/omission,
 * and Direct API cost estimation.
 */
export function getModelCapabilities(
  kind: ProviderKind | 'relay',
  modelId: string
): ModelCapabilitySpec {
  const lower = (modelId || '').trim().toLowerCase().replace(/^models\//, '');

  if (kind === 'relay') {
    return {
      supportsVision: false,
      supportsWebSearch: true,
      supportsFreeTierWebSearch: true,
      thinkingParamType: 'relay_native',
      supportedThinkingLevels: THREE_LEVELS,
      inputCostPer1M: 0,
      cachedInputCostPer1M: 0,
      outputCostPer1M: 0,
      thinkingCostPer1M: 0,
    };
  }

  if (kind === 'gemini') {
    // Gemini 4 Hydrogen — supports low / medium / high / xhigh (never minimal)
    if (lower.includes('hydrogen') || /gemini-?4.*flash/i.test(lower)) {
      return {
        supportsVision: true,
        supportsWebSearch: true,
        supportsFreeTierWebSearch: true,
        thinkingParamType: 'gemini_thinking_level',
        supportedThinkingLevels: ALL_LEVELS,
        inputCostPer1M: 0.3,
        cachedInputCostPer1M: 0.075,
        outputCostPer1M: 2.5,
        thinkingCostPer1M: 2.5,
      };
    }

    // Gemini 4 Neon / Carbon / Gemini 4 Pro
    if (lower.includes('neon') || lower.includes('carbon') || /gemini-?4/i.test(lower)) {
      return {
        supportsVision: true,
        supportsWebSearch: true,
        supportsFreeTierWebSearch: true,
        thinkingParamType: 'gemini_thinking_level',
        supportedThinkingLevels: lower.includes('carbon') ? THREE_LEVELS : ALL_LEVELS,
        inputCostPer1M: lower.includes('carbon') ? 2.5 : 1.25,
        cachedInputCostPer1M: lower.includes('carbon') ? 0.625 : 0.3125,
        outputCostPer1M: lower.includes('carbon') ? 15.0 : 10.0,
        thinkingCostPer1M: lower.includes('carbon') ? 15.0 : 10.0,
      };
    }

    // Gemini 3.8 / 3.6 / 3.x Flash-Lite — fast lightweight, omit thinking config on Flash-Lite
    if (/gemini-?3.*flash-?lite/i.test(lower) || lower.includes('flash-lite')) {
      return {
        supportsVision: true,
        supportsWebSearch: false,
        supportsFreeTierWebSearch: false,
        thinkingParamType: 'none',
        supportedThinkingLevels: NO_LEVELS,
        inputCostPer1M: 0.1,
        cachedInputCostPer1M: 0.025,
        outputCostPer1M: 0.4,
        thinkingCostPer1M: 0.4,
      };
    }

    // Gemini 3.x Flash / Pro
    if (/gemini-?3/i.test(lower)) {
      return {
        supportsVision: true,
        supportsWebSearch: true,
        supportsFreeTierWebSearch: true,
        thinkingParamType: 'gemini_thinking_level',
        supportedThinkingLevels: THREE_LEVELS,
        inputCostPer1M: lower.includes('pro') ? 1.25 : 0.3,
        cachedInputCostPer1M: lower.includes('pro') ? 0.3125 : 0.075,
        outputCostPer1M: lower.includes('pro') ? 10.0 : 2.5,
        thinkingCostPer1M: lower.includes('pro') ? 10.0 : 2.5,
      };
    }

    // Gemini 2.5 Flash / Pro (thinkingBudget)
    if (/gemini-?2\.5/i.test(lower)) {
      const isPro = lower.includes('pro');
      return {
        supportsVision: true,
        supportsWebSearch: true,
        supportsFreeTierWebSearch: !lower.includes('lite'),
        thinkingParamType: 'gemini_thinking_budget',
        supportedThinkingLevels: THREE_LEVELS,
        inputCostPer1M: isPro ? 1.25 : 0.3,
        cachedInputCostPer1M: isPro ? 0.3125 : 0.075,
        outputCostPer1M: isPro ? 10.0 : 2.5,
        thinkingCostPer1M: isPro ? 10.0 : 2.5,
      };
    }

    // Gemini 2.0 / older non-reasoning models
    return {
      supportsVision: true,
      supportsWebSearch: true,
      supportsFreeTierWebSearch: true,
      thinkingParamType: 'none',
      supportedThinkingLevels: NO_LEVELS,
      inputCostPer1M: 0.1,
      cachedInputCostPer1M: 0.025,
      outputCostPer1M: 0.4,
      thinkingCostPer1M: 0.4,
    };
  }

  if (kind === 'anthropic') {
    const supportsThinking = /claude-(3-7|4|sonnet-4|opus-4)/i.test(lower);
    const isOpus = lower.includes('opus');
    const isHaiku = lower.includes('haiku');
    return {
      supportsVision: true,
      supportsWebSearch: false,
      supportsFreeTierWebSearch: false,
      thinkingParamType: supportsThinking ? 'anthropic_thinking' : 'none',
      supportedThinkingLevels: supportsThinking ? ALL_LEVELS : NO_LEVELS,
      inputCostPer1M: isOpus ? 15.0 : isHaiku ? 0.8 : 3.0,
      cachedInputCostPer1M: isOpus ? 1.5 : isHaiku ? 0.08 : 0.3,
      outputCostPer1M: isOpus ? 75.0 : isHaiku ? 4.0 : 15.0,
      thinkingCostPer1M: isOpus ? 75.0 : isHaiku ? 4.0 : 15.0,
    };
  }

  if (kind === 'openai') {
    const isReasoning = /^(o[134]|gpt-5)/i.test(lower);
    const isMini = lower.includes('mini') || lower.includes('nano');
    return {
      supportsVision: /4o|4\.1|o[34]|gpt-5|vision/i.test(lower),
      supportsWebSearch: lower.includes('search'),
      supportsFreeTierWebSearch: false,
      thinkingParamType: isReasoning ? 'openai_reasoning_effort' : 'none',
      supportedThinkingLevels: isReasoning ? THREE_LEVELS : NO_LEVELS,
      inputCostPer1M: isMini ? 0.4 : 2.5,
      cachedInputCostPer1M: isMini ? 0.1 : 0.625,
      outputCostPer1M: isMini ? 1.6 : 10.0,
      thinkingCostPer1M: isMini ? 1.6 : 10.0,
    };
  }

  if (kind === 'deepseek') {
    const isReasoner = lower.includes('reasoner') || lower.includes('r1');
    return {
      supportsVision: false,
      supportsWebSearch: false,
      supportsFreeTierWebSearch: false,
      thinkingParamType: isReasoner ? 'none' : 'deepseek_thinking',
      supportedThinkingLevels: isReasoner ? NO_LEVELS : THREE_LEVELS,
      inputCostPer1M: isReasoner ? 0.55 : 0.27,
      cachedInputCostPer1M: isReasoner ? 0.14 : 0.07,
      outputCostPer1M: isReasoner ? 2.19 : 1.1,
      thinkingCostPer1M: isReasoner ? 2.19 : 1.1,
    };
  }

  if (kind === 'groq') {
    const supportsVision = /vision|llama-4|pixtral|llava/i.test(lower);
    return {
      supportsVision,
      supportsWebSearch: false,
      supportsFreeTierWebSearch: false,
      thinkingParamType: 'none',
      supportedThinkingLevels: NO_LEVELS,
      inputCostPer1M: 0,
      cachedInputCostPer1M: 0,
      outputCostPer1M: 0,
      thinkingCostPer1M: 0,
    };
  }

  if (kind === 'openrouter') {
    const supportsVision =
      /vision|4o|4\.1|o[34]|gpt-5|claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku|gemini|pixtral|llava|llama-4|qwen.*vl|mistral-medium|mistral-small/i.test(
        lower
      );
    const isFree = lower.includes(':free');
    const isReasoning = /o[134]|gpt-5|thinking|reason/i.test(lower);
    return {
      supportsVision,
      supportsWebSearch: true,
      supportsFreeTierWebSearch: true,
      thinkingParamType: isReasoning ? 'openai_reasoning_effort' : 'none',
      supportedThinkingLevels: isReasoning ? THREE_LEVELS : NO_LEVELS,
      inputCostPer1M: isFree ? 0 : 0.5,
      cachedInputCostPer1M: isFree ? 0 : 0.125,
      outputCostPer1M: isFree ? 0 : 2.0,
      thinkingCostPer1M: isFree ? 0 : 2.0,
    };
  }

  // xAI, Mistral, Custom OpenAI
  const supportsVision =
    /vision|4o|4\.1|o[34]|claude|gemini|pixtral|llava|llama-4|qwen.*vl|mistral-medium|mistral-small/i.test(
      lower
    );
  const supportsWebSearch =
    (kind === 'xai' && lower.includes('grok')) ||
    lower.includes(':online') ||
    lower.includes('search');
  return {
    supportsVision,
    supportsWebSearch,
    supportsFreeTierWebSearch: false,
    thinkingParamType: 'none',
    supportedThinkingLevels: NO_LEVELS,
    inputCostPer1M: kind === 'custom_openai' ? 0 : 0.5,
    cachedInputCostPer1M: kind === 'custom_openai' ? 0 : 0.125,
    outputCostPer1M: kind === 'custom_openai' ? 0 : 2.0,
    thinkingCostPer1M: kind === 'custom_openai' ? 0 : 2.0,
  };
}

/**
 * Clamps or omits a requested thinking level against a model's declared capabilities.
 * Returns `null` when the model does not accept thinking parameters so avoidable HTTP 400
 * errors never occur.
 */
export function clampThinkingForCapability(
  kind: ProviderKind | 'relay',
  modelId: string,
  requested: ThinkingLevel | 'minimal' | 'auto' | undefined | null
): ThinkingLevel | null {
  if (!requested || requested === 'auto') return null;
  const spec = getModelCapabilities(kind, modelId);
  if (spec.thinkingParamType === 'none' || spec.supportedThinkingLevels.length === 0) {
    return null;
  }
  const normalized: ThinkingLevel = requested === 'minimal' ? 'low' : requested;
  if (spec.supportedThinkingLevels.includes(normalized)) {
    return normalized;
  }
  if (normalized === 'xhigh' && spec.supportedThinkingLevels.includes('high')) {
    return 'high';
  }
  return spec.supportedThinkingLevels[spec.supportedThinkingLevels.length - 1] ?? null;
}

/**
 * Determines whether a provider configuration is considered Free Tier vs Paid Direct API.
 */
export function isFreeTierProvider(provider: ProviderConfig, modelId: string): boolean {
  const lowerModel = modelId.toLowerCase();
  if (lowerModel.includes(':free')) return true;
  if (provider.billingTier === 'paid') return false;
  if (provider.billingTier === 'free') return true;
  // Default: default Google Gemini & Groq free slots are treated as Free Tier unless user marks Paid
  if (provider.kind === 'gemini' && provider.id === 'gemini-default') return true;
  if (provider.kind === 'groq' || provider.kind === 'custom_openai') return true;
  return false;
}

/**
 * Estimates USD cost for a Direct API reply based on actual token counts and model pricing.
 * Returns `0` for Free Tier / PC Relay replies.
 */
export function estimateMessageCostUsd(params: {
  providerKind: ProviderKind | 'relay';
  modelId: string;
  tokens?: MessageTokenUsage;
  isFreeTier?: boolean;
}): { costUsd: number; costTier: 'free' | 'paid' | 'relay' } {
  if (params.providerKind === 'relay') {
    return { costUsd: 0, costTier: 'relay' };
  }
  if (params.isFreeTier) {
    return { costUsd: 0, costTier: 'free' };
  }
  const tokens = params.tokens;
  if (!tokens) {
    return { costUsd: 0, costTier: 'paid' };
  }
  const spec = getModelCapabilities(params.providerKind, params.modelId);
  const uncachedInput = Math.max(0, (tokens.input || 0) - (tokens.cached || 0));
  const cachedInput = Math.max(0, tokens.cached || 0);
  const thinking = Math.max(0, tokens.thinking || 0);
  const output = Math.max(0, tokens.output || 0);

  const cost =
    (uncachedInput / 1_000_000) * spec.inputCostPer1M +
    (cachedInput / 1_000_000) * spec.cachedInputCostPer1M +
    (thinking / 1_000_000) * spec.thinkingCostPer1M +
    (output / 1_000_000) * spec.outputCostPer1M;

  return {
    costUsd: Number(cost.toFixed(6)),
    costTier: spec.inputCostPer1M === 0 && spec.outputCostPer1M === 0 ? 'free' : 'paid',
  };
}

export function formatCostUsd(costUsd: number | null | undefined, costTier?: string): string {
  if (costTier === 'relay') return 'PC Relay';
  if (costTier === 'external') return 'External';
  if (costTier === 'free' || costUsd === 0) return 'Free Tier';
  if (typeof costUsd !== 'number' || !Number.isFinite(costUsd)) return 'Direct API';
  if (costUsd < 0.0001) return '<$0.0001';
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  return `$${costUsd.toFixed(3)}`;
}

export function formatShortTokenCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatCompactModelName(modelId: string, relayModel?: NativeRelayModel): string {
  if (relayModel) {
    switch (relayModel) {
      case 'hydrogen':
        return 'Hydrogen';
      case 'neon':
        return 'Neon';
      case 'carbon':
        return 'Carbon';
      default:
        return 'Gemini Auto';
    }
  }
  const clean = (modelId || '').replace(/^models\//, '').trim();
  const lower = clean.toLowerCase();
  if (lower === 'gemini-4-hydrogen') return 'Hydrogen';
  if (lower === 'gemini-4-neon') return 'Neon';
  if (lower === 'gemini-4-carbon') return 'Carbon';
  if (lower === 'gemini-3.8-flash') return '3.8 Flash';
  if (lower === 'gemini-3.5-flash-lite') return '3.5 Flash-Lite';
  if (lower === 'gemini-3.6-flash') return '3.6 Flash';
  if (lower === 'gemini-2.5-flash') return '2.5 Flash';
  if (lower === 'gemini-2.5-flash-lite') return '2.5 Flash-Lite';
  if (lower === 'gemini-2.0-flash') return '2.0 Flash';
  return clean || 'Model';
}

export function getDefaultUpgradeLadder(): UpgradeLadderRung[] {
  return [
    {
      id: 'rung_hydrogen_low',
      label: 'Gemini 4 Hydrogen · Low (Free Direct API)',
      enabled: true,
      targetType: 'api',
      agentId: 'api:gemini-default:gemini-4-hydrogen',
      thinking: 'low',
      tierTag: 'free_api',
    },
    {
      id: 'rung_hydrogen_med',
      label: 'Gemini 4 Hydrogen · Medium (Free Direct API)',
      enabled: true,
      targetType: 'api',
      agentId: 'api:gemini-default:gemini-4-hydrogen',
      thinking: 'medium',
      tierTag: 'free_api',
    },
    {
      id: 'rung_hydrogen_high',
      label: 'Gemini 4 Hydrogen · High (Free Direct API)',
      enabled: true,
      targetType: 'api',
      agentId: 'api:gemini-default:gemini-4-hydrogen',
      thinking: 'high',
      tierTag: 'free_api',
    },
    {
      id: 'rung_neon_high',
      label: 'Gemini 4 Neon · High (PC Relay)',
      enabled: true,
      targetType: 'relay',
      agentId: 'relay:gemini_web',
      relayModel: 'neon',
      thinking: 'high',
      tierTag: 'pc_relay',
    },
    {
      id: 'rung_hydrogen_xhigh',
      label: 'Gemini 4 Hydrogen · xHigh (Direct API)',
      enabled: false,
      targetType: 'api',
      agentId: 'api:gemini-default:gemini-4-hydrogen',
      thinking: 'xhigh',
      tierTag: 'free_api',
    },
    {
      id: 'rung_carbon_high',
      label: 'Gemini 4 Carbon · High (PC Relay)',
      enabled: false,
      targetType: 'relay',
      agentId: 'relay:gemini_web',
      relayModel: 'carbon',
      thinking: 'high',
      tierTag: 'pc_relay',
    },
  ];
}

export function getDefaultFailoverChainEntries(
  preservedOpenAiEntry?: FailoverChainEntry | null
): FailoverChainEntry[] {
  const entries: FailoverChainEntry[] = [
    {
      id: 'fo_pc_relay',
      label: 'PC Relay · Gemini Web',
      enabled: true,
      slotKind: 'pc_relay',
      agentId: 'relay:gemini_web',
      relayModel: 'hydrogen',
      thinkingLevel: 'auto',
      thinking: 'auto',
      isFreeTier: true,
    },
    {
      id: 'fo_hydrogen_free',
      label: 'Google Gemini · Gemini 4 Hydrogen',
      enabled: true,
      slotKind: 'gemini_free',
      agentId: 'api:gemini-default:gemini-4-hydrogen',
      modelId: 'gemini-4-hydrogen',
      thinkingLevel: 'auto',
      thinking: 'auto',
      isFreeTier: true,
    },
    {
      id: 'fo_38_flash_free',
      label: 'Google Gemini · Gemini 3.8 Flash',
      enabled: true,
      slotKind: 'gemini_free',
      agentId: 'api:gemini-default:gemini-3.8-flash',
      modelId: 'gemini-3.8-flash',
      thinkingLevel: 'auto',
      thinking: 'auto',
      isFreeTier: true,
    },
    {
      id: 'fo_35_flash_lite_free',
      label: 'Google Gemini · Gemini 3.5 Flash-Lite',
      enabled: true,
      slotKind: 'gemini_free',
      agentId: 'api:gemini-default:gemini-3.5-flash-lite',
      modelId: 'gemini-3.5-flash-lite',
      isFreeTier: true,
    },
  ];

  if (preservedOpenAiEntry) {
    entries.push(preservedOpenAiEntry);
  }

  entries.push({
    id: 'fo_paid_api',
    label: 'Paid Direct API · Auto-resolve',
    enabled: false,
    slotKind: 'paid_api',
    agentId: '',
    isFreeTier: false,
  });

  return entries;
}
