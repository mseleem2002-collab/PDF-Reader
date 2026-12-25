import React, { useEffect, useState } from 'react';
import { Activity, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import {
  evaluateAgentHealth,
  fetchOpenRouterKeyInfo,
  getDayKeyForTimezone,
  getSessionUsageSummary,
  resetAllCooldowns,
  resetSessionUsageSummary,
  subscribeSessionUsage,
  makeUsageKey,
  resetAllLocalUsageCounters,
  subscribeUsageRecords,
} from '../lib/usageLimits';
import type {
  LimitsSettings,
  LocalUsageRecord,
  ProviderConfig,
} from '../types';

interface LimitsDashboardProps {
  providers: ProviderConfig[];
  limits: LimitsSettings;
  onChangeLimits: (next: LimitsSettings) => void;
}

export const LimitsDashboard: React.FC<LimitsDashboardProps> = ({
  providers,
  limits,
  onChangeLimits,
}) => {
  const [usageRecords, setUsageRecords] = useState<Record<string, LocalUsageRecord>>({});
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [orRefreshing, setOrRefreshing] = useState<Record<string, boolean>>({});
  const [orError, setOrError] = useState<string | null>(null);
  const [session, setSession] = useState(getSessionUsageSummary);

  useEffect(() => subscribeSessionUsage(setSession), []);

  useEffect(() => {
    const unsub = subscribeUsageRecords(setUsageRecords);
    const interval = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => {
      unsub();
      window.clearInterval(interval);
    };
  }, []);

  const openRouterProviders = providers.filter(
    (p) => p.enabled && p.kind === 'openrouter' && p.apiKey.trim()
  );

  const handleRefreshOpenRouter = async (prov: ProviderConfig) => {
    setOrError(null);
    setOrRefreshing((prev) => ({ ...prev, [prov.id]: true }));
    try {
      await fetchOpenRouterKeyInfo(prov.id, prov.apiKey);
    } catch (err) {
      setOrError(err instanceof Error ? err.message : 'Could not fetch OpenRouter key status.');
    } finally {
      setOrRefreshing((prev) => ({ ...prev, [prov.id]: false }));
    }
  };

  const dayKey = getDayKeyForTimezone(limits.dailyResetTimezone, nowTick);
  const modelRecords = Object.values(usageRecords)
    .filter((r) => r.modelId !== '__account__')
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const updateCap = (usageKey: string, field: 'rpmCap' | 'rpdCap', raw: string) => {
    const num = raw.trim() ? Math.max(1, Math.round(Number(raw))) : undefined;
    const prev = limits.referenceCaps[usageKey] ?? {};
    onChangeLimits({
      ...limits,
      referenceCaps: {
        ...limits.referenceCaps,
        [usageKey]: { ...prev, [field]: Number.isFinite(num) ? num : undefined },
      },
    });
  };

  return (
    <div className="space-y-3">
      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={limits.showQuotaBadgesInPicker}
            onChange={(e) =>
              onChangeLimits({ ...limits, showQuotaBadgesInPicker: e.target.checked })
            }
            className="h-3.5 w-3.5 accent-[#0f766e]"
          />
          <span>Show a dot for what is left in the list of models</span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={limits.dailyResetTimezone}
            onChange={(e) =>
              onChangeLimits({
                ...limits,
                dailyResetTimezone: e.target.value as LimitsSettings['dailyResetTimezone'],
              })
            }
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
          >
            <option value="America/Los_Angeles">Daily reset: Pacific (Gemini)</option>
            <option value="UTC">Daily reset: UTC</option>
            <option value="local">Daily reset: Local time</option>
          </select>

          <button
            type="button"
            onClick={() => void resetAllLocalUsageCounters()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-red-400 hover:text-red-600"
          >
            <RotateCcw className="h-3 w-3" />
            Set counters to zero
          </button>
          <button
            type="button"
            onClick={() => void resetAllCooldowns()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]"
          >
            <RotateCcw className="h-3 w-3" />
            Forget waiting times
          </button>
        </div>
      </div>

      <div data-session-summary="true" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-[11px] text-[var(--text-secondary)]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-[var(--text-primary)]">Session summary</p>
          <button type="button" onClick={resetSessionUsageSummary} className="text-[11px] text-[var(--accent)] hover:underline">
            Reset session
          </button>
        </div>
        <p>
          {session.totalCalls} calls ({session.freeCalls} free · {session.relayCalls} relay · {session.paidCalls} paid)
        </p>
        <p className="font-mono-code">
          {session.inputTokens.toLocaleString()} in · {session.cachedTokens.toLocaleString()} cached ·{' '}
          {session.thinkingTokens.toLocaleString()} think · {session.outputTokens.toLocaleString()} out · est. $
          {session.estimatedCostUsd.toFixed(4)}
        </p>
      </div>

      {/* OpenRouter Live Credit Readouts */}
      {openRouterProviders.length > 0 && (
        <div className="space-y-1.5">
          {openRouterProviders.map((prov) => {
            const acctKey = makeUsageKey(prov.id, '__account__');
            const acct = usageRecords[acctKey]?.liveLimits;
            return (
              <div
                key={prov.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[var(--text-primary)]">{prov.label}</span>
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Live
                    </span>
                  </div>
                  {acct ? (
                    <p className="font-mono-code text-[11px] text-[var(--text-secondary)]">
                      Spend: ${(acct.creditUsage ?? 0).toFixed(4)}
                      {acct.creditLimit !== null && acct.creditLimit !== undefined
                        ? ` / $${acct.creditLimit.toFixed(2)} (Remaining: $${(
                            acct.creditRemaining ?? 0
                          ).toFixed(4)})`
                        : ' (Unlimited / pay-as-you-go)'}
                      {acct.limitResetWindow ? ` · Reset: ${acct.limitResetWindow}` : ''}
                    </p>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Tap Refresh to query OpenRouter <code>/api/v1/key</code> spend &amp; limits.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={orRefreshing[prov.id]}
                  onClick={() => void handleRefreshOpenRouter(prov)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  {orRefreshing[prov.id] ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  Refresh
                </button>
              </div>
            );
          })}
          {orError && <p className="text-[11px] text-red-600 dark:text-red-400">{orError}</p>}
        </div>
      )}

      {/* Per-Model Usage Meters */}
      {modelRecords.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
          <Activity className="mx-auto mb-1.5 h-5 w-5 opacity-60" />
          No API requests recorded yet. Live provider headers and local daily counters will appear
          here automatically.
        </div>
      ) : (
        <div className="space-y-2">
          {modelRecords.map((rec) => {
            const provLabel =
              providers.find((p) => p.id === rec.providerId)?.label || rec.providerId;
            const health = evaluateAgentHealth(
              rec.providerId,
              rec.modelId,
              limits,
              usageRecords,
              nowTick
            );
            const rpm = rec.minuteTimestamps.filter((t) => nowTick - t < 60_000).length;
            const todayReqs = rec.dayKey === dayKey ? rec.dailyRequests : 0;
            const todayIn = rec.dayKey === dayKey ? rec.dailyInputTokens : 0;
            const todayOut = rec.dayKey === dayKey ? rec.dailyOutputTokens : 0;
            const cap = limits.referenceCaps[rec.key];
            const hasLive = Boolean(
              rec.liveLimits &&
                (rec.liveLimits.limitRequests !== undefined ||
                  rec.liveLimits.remainingRequests !== undefined ||
                  rec.liveLimits.limitTokens !== undefined)
            );

            const dotClass =
              health.status === 'red'
                ? 'bg-red-500'
                : health.status === 'amber'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500';

            return (
              <div
                key={rec.key}
                className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {provLabel} · <span className="font-mono-code">{rec.modelId}</span>
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                        hasLive
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-[var(--bg-surface)] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]'
                      }`}
                    >
                      {hasLive ? 'Live' : 'Local est.'}
                    </span>
                  </div>
                  <span className="font-mono-code text-[10.5px] text-[var(--text-secondary)]">
                    {health.summaryText}
                  </span>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono-code text-[10.5px] text-[var(--text-secondary)]">
                  <span>RPM: {rpm}{cap?.rpmCap ? `/${cap.rpmCap}` : ''}</span>
                  <span>Today: {todayReqs}{cap?.rpdCap ? `/${cap.rpdCap}` : ''} req</span>
                  <span>Tokens today: {(todayIn + todayOut).toLocaleString()} ({todayIn.toLocaleString()} in / {todayOut.toLocaleString()} out)</span>
                </div>

                {hasLive && rec.liveLimits && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-[var(--bg-surface)] px-2 py-1 font-mono-code text-[10px] text-[var(--text-secondary)]">
                    {rec.liveLimits.remainingRequests !== undefined && (
                      <span>
                        Provider req left: {rec.liveLimits.remainingRequests}/
                        {rec.liveLimits.limitRequests ?? '?'}
                      </span>
                    )}
                    {rec.liveLimits.remainingTokens !== undefined && (
                      <span>
                        Tokens left: {rec.liveLimits.remainingTokens.toLocaleString()}/
                        {rec.liveLimits.limitTokens?.toLocaleString() ?? '?'}
                      </span>
                    )}
                    {rec.liveLimits.limitSource && (
                      <span className="text-amber-700 dark:text-amber-300">
                        Limit source: {rec.liveLimits.limitSource}
                      </span>
                    )}
                  </div>
                )}

                {/* User-editable reference caps */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10.5px] text-[var(--text-muted)]">
                  <span>Ref caps:</span>
                  <input
                    type="number"
                    min={1}
                    placeholder="RPM cap"
                    value={cap?.rpmCap ?? ''}
                    onChange={(e) => updateCap(rec.key, 'rpmCap', e.target.value)}
                    className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[10.5px] text-[var(--text-primary)]"
                  />
                  <input
                    type="number"
                    min={1}
                    placeholder="RPD cap"
                    value={cap?.rpdCap ?? ''}
                    onChange={(e) => updateCap(rec.key, 'rpdCap', e.target.value)}
                    className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[10.5px] text-[var(--text-primary)]"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
