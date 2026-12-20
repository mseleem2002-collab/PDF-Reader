import React from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { getDefaultUpgradeLadder } from '../lib/modelCapabilities';
import { agentSupportsXhigh } from '../lib/smartRouter';
import type {
  NativeRelayModel,
  SmartRouterSettings,
  ThinkingLevel,
  UnifiedAgentOption,
  UpgradeLadderRung,
} from '../types';

interface Props {
  router: SmartRouterSettings;
  agentOptions: UnifiedAgentOption[];
  onChange: (next: SmartRouterSettings) => void;
}

const Switch: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
    <span>
      <span className="block text-xs font-semibold text-[var(--text-primary)]">
        {label}{' '}
        <span
          className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] ${
            checked ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
          }`}
        >
          {checked ? 'ON' : 'OFF'}
        </span>
      </span>
      <span className="text-[11px] text-[var(--text-muted)]">{description}</span>
    </span>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 shrink-0 accent-[#0f766e]"
    />
  </label>
);

const RELAY_MODELS = ['gemini_auto', 'hydrogen', 'neon', 'carbon'] as const;

export const RouterAndLadderEditor: React.FC<Props> = ({ router, agentOptions, onChange }) => {
  const apiOptions = agentOptions.filter((o) => o.category === 'api');
  const baselineAgentObj = apiOptions.find((o) => o.agentId === router.baselineAgentId) ?? null;
  const baselineSupportsXhigh = agentSupportsXhigh(baselineAgentObj);
  const effectiveBaselineThinking: 'auto' | ThinkingLevel =
    router.baselineThinking === 'xhigh' && !baselineSupportsXhigh
      ? 'high'
      : router.baselineThinking;
  const ladder = router.upgradeLadder ?? [];
  const setLadder = (next: UpgradeLadderRung[]) => onChange({ ...router, upgradeLadder: next });
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const withLabel = (r: UpgradeLadderRung): UpgradeLadderRung => {
    const th = cap(r.thinking === 'xhigh' ? 'xHigh' : r.thinking);
    if (r.targetType === 'relay') {
      const m = r.relayModel ?? 'neon';
      return { ...r, label: `PC Relay · ${m === 'gemini_auto' ? 'Auto' : cap(m)} (${th})` };
    }
    const o = apiOptions.find((x) => x.agentId === r.agentId);
    return { ...r, label: `${o ? o.displayName : r.agentId} (${th})` };
  };
  const patch = (id: string, p: Partial<UpgradeLadderRung>) =>
    setLadder(ladder.map((r) => (r.id === id ? withLabel({ ...r, ...p }) : r)));
  const move = (idx: number, d: -1 | 1) => {
    const j = idx + d;
    if (j < 0 || j >= ladder.length) return;
    const copy = [...ladder];
    const [it] = copy.splice(idx, 1);
    copy.splice(j, 0, it);
    setLadder(copy);
  };

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
      <div>
        <p className="text-xs font-semibold text-[var(--text-primary)]">MarginMD Router &amp; Upgrade Ladder</p>
        <p className="text-[11px] text-[var(--text-muted)]">
          Gemini Native always honors your chat-bar picker. The Router only supplies a value-first default
          when you haven&apos;t chosen explicitly.
        </p>
      </div>

      <Switch
        label="MarginMD Router"
        description="OFF = pure Gemini Native chat bar."
        checked={router.routerEnabled}
        onChange={(v) => onChange({ ...router, routerEnabled: v })}
      />
      <Switch
        label="Upgrade Answer Ladder"
        description="OFF hides the 1-tap Upgrade button on replies."
        checked={router.upgradeLadderEnabled}
        onChange={(v) => onChange({ ...router, upgradeLadderEnabled: v })}
      />
      <Switch
        label="AI Question Triage"
        description="Tiny fast Direct-API call tags Quick / Standard / Deep and routes to your mapped pairs."
        checked={router.aiQuestionTriageEnabled}
        onChange={(v) => onChange({ ...router, aiQuestionTriageEnabled: v })}
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] text-[var(--text-secondary)]">
          Value-First baseline model
          <select
            value={router.baselineAgentId}
            onChange={(e) => {
              const nextAgentId = e.target.value;
              const nextObj = apiOptions.find((o) => o.agentId === nextAgentId) ?? null;
              const nextThinking: 'auto' | ThinkingLevel =
                router.baselineThinking === 'xhigh' && !agentSupportsXhigh(nextObj)
                  ? 'high'
                  : router.baselineThinking;
              onChange({ ...router, baselineAgentId: nextAgentId, baselineThinking: nextThinking });
            }}
            className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
          >
            {apiOptions.map((o) => (
              <option key={o.agentId} value={o.agentId}>
                {o.providerLabel} · {o.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-[11px] text-[var(--text-secondary)]">
          Baseline thinking
          <select
            value={effectiveBaselineThinking}
            onChange={(e) =>
              onChange({ ...router, baselineThinking: e.target.value as 'auto' | ThinkingLevel })
            }
            className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
          >
            <option value="auto">Auto (Smart)</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            {baselineSupportsXhigh && <option value="xhigh">xHigh</option>}
          </select>
        </label>
      </div>

      {router.aiQuestionTriageEnabled && (
        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
          Triage classifier model
          <select
            value={router.triageAgentId ?? ''}
            onChange={(e) => onChange({ ...router, triageAgentId: e.target.value || undefined })}
            className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
          >
            <option value="">Baseline model</option>
            {apiOptions.map((o) => (
              <option key={o.agentId} value={o.agentId}>
                {o.providerLabel} · {o.displayName}
              </option>
            ))}
          </select>
          <span className="block text-[10.5px] text-[var(--text-muted)]">
            Quick / Standard / Deep pairs are mapped below under Direct API tiers.
          </span>
        </label>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            Quality-First Upgrade Ladder (lowest → highest)
          </p>
          <button
            type="button"
            onClick={() => setLadder(getDefaultUpgradeLadder())}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
          >
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        </div>
        {ladder.map((r, idx) => {
          const isRelay = r.targetType === 'relay';
          return (
            <div
              key={r.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs"
            >
              <input
                type="checkbox"
                aria-label={`Enable rung ${r.label}`}
                checked={r.enabled}
                onChange={(e) => patch(r.id, { enabled: e.target.checked })}
                className="h-4 w-4 accent-[#0f766e]"
              />
              <span className="font-mono-code text-[10px] text-[var(--text-muted)]">#{idx + 1}</span>
              <select
                aria-label="Rung target"
                value={r.targetType}
                onChange={(e) =>
                  patch(r.id, {
                    targetType: e.target.value as 'api' | 'relay',
                    agentId: e.target.value === 'relay' ? 'relay:gemini_web' : (apiOptions[0]?.agentId ?? r.agentId),
                    thinking: r.thinking === 'xhigh' && e.target.value === 'relay' ? 'high' : r.thinking,
                  })
                }
                className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1 py-0.5 text-[11px]"
              >
                <option value="api">Direct API</option>
                <option value="relay">PC Relay</option>
              </select>
              {isRelay ? (
                <select
                  aria-label="Relay model"
                  value={r.relayModel ?? 'neon'}
                  onChange={(e) => patch(r.id, { relayModel: e.target.value as NativeRelayModel })}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1 py-0.5 text-[11px]"
                >
                  {RELAY_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m === 'gemini_auto' ? 'Auto' : m.charAt(0).toUpperCase() + m.slice(1)}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  aria-label="Rung model"
                  value={r.agentId}
                  onChange={(e) => patch(r.id, { agentId: e.target.value })}
                  className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1 py-0.5 text-[11px]"
                >
                  {apiOptions.map((o) => (
                    <option key={o.agentId} value={o.agentId}>
                      {o.providerLabel} · {o.displayName}
                    </option>
                  ))}
                  {!apiOptions.some((o) => o.agentId === r.agentId) && (
                    <option value={r.agentId}>{r.agentId}</option>
                  )}
                </select>
              )}
              <select
                aria-label="Rung thinking"
                value={r.thinking}
                onChange={(e) => patch(r.id, { thinking: e.target.value as ThinkingLevel })}
                className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1 py-0.5 text-[11px]"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                {!isRelay && <option value="xhigh">xHigh</option>}
              </select>
              <span className="ml-auto flex items-center gap-1">
                <button type="button" aria-label="Move up" disabled={idx === 0} onClick={() => move(idx, -1)} className="rounded border border-[var(--border-subtle)] p-1 disabled:opacity-30">
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button type="button" aria-label="Move down" disabled={idx === ladder.length - 1} onClick={() => move(idx, 1)} className="rounded border border-[var(--border-subtle)] p-1 disabled:opacity-30">
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button type="button" aria-label="Remove rung" onClick={() => setLadder(ladder.filter((x) => x.id !== r.id))} className="rounded border border-[var(--border-subtle)] p-1 text-red-600">
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() =>
            setLadder([
              ...ladder,
              withLabel({
                id: `rung_custom_${Date.now().toString(36)}`,
                label: '',
                enabled: true,
                targetType: 'api',
                agentId: apiOptions[0]?.agentId ?? router.baselineAgentId,
                thinking: 'high',
              }),
            ])
          }
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium"
        >
          <Plus className="h-3 w-3" /> Add rung
        </button>
      </div>
    </div>
  );
};
