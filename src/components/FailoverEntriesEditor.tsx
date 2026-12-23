import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { getDefaultFailoverChainEntries, getModelCapabilities } from '../lib/modelCapabilities';
import { PC_RELAY_AGENT_ID } from '../lib/settings';
import { getActiveModelCooldown, resetAllCooldowns } from '../lib/usageLimits';
import type {
  FailoverChainEntry,
  FailoverRelayModelChoice,
  FailoverThinkingChoice,
  FallbackSettings,
  ThinkingLevel,
  UnifiedAgentOption,
} from '../types';

interface Props {
  fallback: FallbackSettings;
  agentOptions: UnifiedAgentOption[];
  onChange: (next: FallbackSettings) => void;
}

const RELAY_SLOT_MODELS: Array<{ id: FailoverRelayModelChoice; label: string }> = [
  { id: 'my_tiers', label: 'My tiers (by question)' },
  { id: 'hydrogen', label: 'Hydrogen' },
  { id: 'neon', label: 'Neon' },
  { id: 'carbon', label: 'Carbon' },
  { id: 'gemini_auto', label: 'Gemini Auto' },
  { id: 'pc_default', label: 'PC default' },
];

const RELAY_THINKING_OPTIONS: Array<{ id: FailoverThinkingChoice; label: string }> = [
  { id: 'auto', label: 'Auto (Smart)' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

function formatThinkingOptionLabel(level: ThinkingLevel): string {
  if (level === 'xhigh') return 'xHigh';
  return level.charAt(0).toUpperCase() + level.slice(1);
}

/** Independently editable, capability-aware, free-first Auto-Failover chain. */
export const FailoverEntriesEditor: React.FC<Props> = ({ fallback, agentOptions, onChange }) => {
  const entries = fallback.entries ?? [];
  const [cooldownNote, setCooldownNote] = useState('');
  const [, setTick] = useState(0);

  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 15000);
    return () => window.clearInterval(t);
  }, []);

  const eligible = agentOptions.filter((o) => o.category === 'api' || o.category === 'relay');

  const setEntries = (next: FailoverChainEntry[]) => onChange({ ...fallback, entries: next });
  const patch = (id: string, p: Partial<FailoverChainEntry>) =>
    setEntries(entries.map((e) => (e.id === id ? { ...e, ...p } : e)));
  const builtInName = (e: FailoverChainEntry): string | null =>
    e.slotKind === 'secondary_free'
      ? 'Secondary Free API (Groq / OpenRouter) · Auto-resolve'
      : e.slotKind === 'paid_api'
        ? 'Paid Direct API · Auto-resolve'
        : null;
  const labelFor = (e: FailoverChainEntry, agentId: string): string => {
    const o = eligible.find((x) => x.agentId === agentId);
    if (o) return `${o.providerLabel} · ${o.displayName}`;
    return builtInName(e) ?? 'Auto-resolve';
  };
  const move = (idx: number, d: -1 | 1) => {
    const j = idx + d;
    if (j < 0 || j >= entries.length) return;
    const copy = [...entries];
    const [it] = copy.splice(idx, 1);
    copy.splice(j, 0, it);
    setEntries(copy);
  };

  const handleResetChain = () => {
    const existingOpenAi = entries.find((e) => {
      const lower = `${e.agentId || ''} ${e.modelId || ''} ${e.label || ''}`.toLowerCase();
      return lower.includes('gpt-6.3-astra-healthcare');
    });
    const catalogOpenAi = !existingOpenAi
      ? eligible.find((o) => o.modelId.toLowerCase().includes('gpt-6.3-astra-healthcare'))
      : undefined;
    const preserved: FailoverChainEntry | null = existingOpenAi
      ? existingOpenAi
      : catalogOpenAi
        ? {
            id: 'fo_openai_astra_healthcare',
            label: `${catalogOpenAi.providerLabel} · ${catalogOpenAi.displayName}`,
            enabled: true,
            slotKind: 'custom',
            agentId: catalogOpenAi.agentId,
            modelId: catalogOpenAi.modelId,
            isFreeTier: false,
          }
        : null;
    setEntries(getDefaultFailoverChainEntries(preserved));
  };

  const cooldownFor = (e: FailoverChainEntry): string | null => {
    const opt = eligible.find((o) => o.agentId === e.agentId);
    if (!opt) return null;
    try {
      const cd = getActiveModelCooldown(opt.providerId, opt.modelId);
      if (!cd.active) return null;
      return `cooldown: ${cd.kind ?? 'active'}${cd.remainingSec ? ` ${cd.remainingSec}s` : ''}`;
    } catch {
      return null;
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[var(--text-primary)]">Auto-Failover Chain (free-first)</p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Walked top-to-bottom in Auto Chain or on 429, timeout, network/5xx, or PC Relay offline/failure.
            Incompatible models (vision, web search) and offline PC Relay are skipped instantly.
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetChain}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
        >
          <RotateCcw className="h-3 w-3" /> Reset chain
        </button>
      </div>

      <label className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
        <span>Skip Gemini Free API when Web Search is ON</span>
        <input
          type="checkbox"
          checked={fallback.skipFreeGeminiOnWebSearch ?? false}
          onChange={(e) => onChange({ ...fallback, skipFreeGeminiOnWebSearch: e.target.checked })}
          className="h-4 w-4 accent-[#0f766e]"
        />
      </label>

      <div className="space-y-1.5">
        {entries.map((e, idx) => {
          const cd = cooldownFor(e);
          const isRelaySlot = e.slotKind === 'pc_relay' || e.agentId === PC_RELAY_AGENT_ID;
          const matchedOpt = eligible.find((o) => o.agentId === e.agentId);
          const apiCaps =
            !isRelaySlot && matchedOpt && matchedOpt.providerKind
              ? getModelCapabilities(matchedOpt.providerKind, matchedOpt.modelId)
              : null;
          const supportedApiThinking = apiCaps?.supportedThinkingLevels ?? [];
          const showApiThinkingPicker = !isRelaySlot && supportedApiThinking.length > 0;

          const currentRelayModel: FailoverRelayModelChoice = e.relayModel ?? 'hydrogen';
          const relayThinkingDisabled =
            currentRelayModel === 'gemini_auto' ||
            currentRelayModel === 'pc_default' ||
            currentRelayModel === 'my_tiers';
          const currentSlotThinking: FailoverThinkingChoice =
            e.thinkingLevel ?? e.thinking ?? 'auto';
          const effectiveApiThinking: FailoverThinkingChoice =
            currentSlotThinking !== 'auto' && !supportedApiThinking.includes(currentSlotThinking)
              ? (supportedApiThinking[supportedApiThinking.length - 1] ?? 'auto')
              : currentSlotThinking;

          return (
            <div
              key={e.id}
              className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="checkbox"
                  aria-label={`Enable ${e.label}`}
                  checked={e.enabled}
                  onChange={(ev) => patch(e.id, { enabled: ev.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#0f766e]"
                />
                <span className="shrink-0 font-mono-code text-[10px] text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
                <select
                  aria-label={`Agent for ${e.label}`}
                  value={e.agentId}
                  onChange={(ev) => {
                    const nextAgentId = ev.target.value;
                    const nextIsRelay = nextAgentId === PC_RELAY_AGENT_ID;
                    const nextOpt = eligible.find((x) => x.agentId === nextAgentId);
                    patch(e.id, {
                      agentId: nextAgentId,
                      modelId: nextOpt?.category === 'api' ? nextOpt.modelId : undefined,
                      slotKind: nextIsRelay
                        ? 'pc_relay'
                        : nextAgentId
                          ? e.slotKind === 'pc_relay'
                            ? 'custom'
                            : e.slotKind
                          : e.slotKind,
                      label: labelFor(e, nextAgentId),
                      ...(nextIsRelay && !e.relayModel
                        ? { relayModel: 'my_tiers', thinkingLevel: 'auto', thinking: 'auto' }
                        : {}),
                    });
                  }}
                  className="min-w-[140px] flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px]"
                >
                  <option value="">{builtInName(e) ?? 'Auto-resolve'}</option>
                  {eligible.map((o) => (
                    <option key={o.agentId} value={o.agentId}>
                      {o.providerLabel} · {o.displayName}
                    </option>
                  ))}
                  {e.agentId && !eligible.some((o) => o.agentId === e.agentId) && (
                    <option value={e.agentId}>{e.label || e.agentId}</option>
                  )}
                </select>
                {cd && (
                  <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                    {cd}
                  </span>
                )}
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Move up"
                    disabled={idx === 0}
                    onClick={() => move(idx, -1)}
                    className="rounded border border-[var(--border-subtle)] p-1 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    disabled={idx === entries.length - 1}
                    onClick={() => move(idx, 1)}
                    className="rounded border border-[var(--border-subtle)] p-1 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove slot"
                    onClick={() => setEntries(entries.filter((x) => x.id !== e.id))}
                    className="rounded border border-[var(--border-subtle)] p-1 text-red-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              </div>

              {/* Per-slot inline Model & Thinking controls (cleanly wrapped for iPad width) */}
              {isRelaySlot && (
                <div className="flex flex-wrap items-center gap-1.5 pl-6">
                  <label className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-secondary)]">
                    <span className="font-medium text-[var(--text-muted)]">Model</span>
                    <select
                      aria-label={`PC Relay model for slot ${idx + 1}`}
                      value={currentRelayModel}
                      onChange={(ev) =>
                        patch(e.id, { relayModel: ev.target.value as FailoverRelayModelChoice })
                      }
                      className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                    >
                      {RELAY_SLOT_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {!relayThinkingDisabled && (
                    <label className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-muted)]">Thinking</span>
                      <select
                        aria-label={`PC Relay thinking for slot ${idx + 1}`}
                        value={currentSlotThinking === 'xhigh' ? 'high' : currentSlotThinking}
                        onChange={(ev) => {
                          const nextThink = ev.target.value as FailoverThinkingChoice;
                          patch(e.id, { thinkingLevel: nextThink, thinking: nextThink });
                        }}
                        className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                      >
                        {RELAY_THINKING_OPTIONS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}

              {showApiThinkingPicker && (
                <div className="flex flex-wrap items-center gap-1.5 pl-6">
                  <label className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-secondary)]">
                    <span className="font-medium text-[var(--text-muted)]">Thinking</span>
                    <select
                      aria-label={`Thinking level for ${e.label}`}
                      value={effectiveApiThinking}
                      onChange={(ev) => {
                        const nextThink = ev.target.value as FailoverThinkingChoice;
                        patch(e.id, { thinkingLevel: nextThink, thinking: nextThink });
                      }}
                      className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                    >
                      <option value="auto">Auto (Smart)</option>
                      {supportedApiThinking.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {formatThinkingOptionLabel(lvl)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            setEntries([
              ...entries,
              {
                id: `fo_custom_${Date.now().toString(36)}`,
                label: eligible[0] ? `${eligible[0].providerLabel} · ${eligible[0].displayName}` : 'Auto-resolve',
                enabled: true,
                slotKind: eligible[0]?.agentId === PC_RELAY_AGENT_ID ? 'pc_relay' : 'custom',
                agentId: eligible[0]?.agentId ?? '',
                ...(eligible[0]?.agentId === PC_RELAY_AGENT_ID
                  ? { relayModel: 'my_tiers', thinkingLevel: 'auto', thinking: 'auto' }
                  : {}),
              } as FailoverChainEntry,
            ])
          }
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium"
        >
          <Plus className="h-3 w-3" /> Add slot
        </button>
        <button
          type="button"
          onClick={async () => {
            const n = await resetAllCooldowns();
            setCooldownNote(`Cleared ${n} cooldown${n === 1 ? '' : 's'}`);
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium"
        >
          Reset Cooldowns
        </button>
        {cooldownNote && <span className="text-[11px] text-[var(--text-muted)]">{cooldownNote}</span>}
      </div>
    </div>
  );
};
