import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { getDefaultFailoverChainEntries } from '../lib/modelCapabilities';
import { getActiveModelCooldown, resetAllCooldowns } from '../lib/usageLimits';
import type { FailoverChainEntry, FallbackSettings, UnifiedAgentOption } from '../types';

interface Props {
  fallback: FallbackSettings;
  agentOptions: UnifiedAgentOption[];
  onChange: (next: FallbackSettings) => void;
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
            Walked top-to-bottom on 429, timeout, network/5xx or PC Relay failure. Models that can&apos;t
            handle the request (vision, web search) are skipped automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEntries(getDefaultFailoverChainEntries())}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
        >
          <RotateCcw className="h-3 w-3" /> Reset chain
        </button>
      </div>

      <label className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
        <span>Skip Gemini Free API when Web Search is ON</span>
        <input
          type="checkbox"
          checked={fallback.skipFreeGeminiOnWebSearch ?? true}
          onChange={(e) => onChange({ ...fallback, skipFreeGeminiOnWebSearch: e.target.checked })}
          className="h-4 w-4 accent-[#0f766e]"
        />
      </label>

      <div className="space-y-1">
        {entries.map((e, idx) => {
          const cd = cooldownFor(e);
          return (
            <div
              key={e.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs"
            >
              <input
                type="checkbox"
                aria-label={`Enable ${e.label}`}
                checked={e.enabled}
                onChange={(ev) => patch(e.id, { enabled: ev.target.checked })}
                className="h-4 w-4 accent-[#0f766e]"
              />
              <span className="font-mono-code text-[10px] text-[var(--text-muted)]">#{idx + 1}</span>
              <select
                aria-label={`Agent for ${e.label}`}
                value={e.agentId}
                onChange={(ev) => patch(e.id, { agentId: ev.target.value, label: labelFor(e, ev.target.value) })}
                className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1 py-0.5 text-[11px]"
              >
                <option value="">{builtInName(e) ?? 'Auto-resolve'}</option>
                {eligible.map((o) => (
                  <option key={o.agentId} value={o.agentId}>
                    {o.providerLabel} · {o.displayName}
                  </option>
                ))}
              </select>
              {cd && (
                <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                  {cd}
                </span>
              )}
              <span className="ml-auto flex items-center gap-1">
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
                slotKind: 'custom',
                agentId: eligible[0]?.agentId ?? '',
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
