import React, { useState } from 'react';
import { FailoverEntriesEditor } from './FailoverEntriesEditor';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { fetchProviderModels, testProviderConnection } from '../lib/aiPipeline';
import {
  PROVIDER_CATALOG,
  sanitizeApiKey,
} from '../lib/settings';
import type {
  FallbackSettings,
  FallbackTrigger,
  ProviderConfig,
  ProviderKind,
  UnifiedAgentOption,
} from '../types';

interface ProvidersManagerProps {
  providers: ProviderConfig[];
  syncApiKeysToCloud: boolean;
  showAdvanced: boolean;
  onChangeProviders: (next: ProviderConfig[]) => void;
  onToggleSyncKeys: (val: boolean) => void;
}

const PROVIDER_KIND_ORDER: ProviderKind[] = [
  'gemini',
  'openrouter',
  'groq',
  'openai',
  'anthropic',
  'deepseek',
  'xai',
  'mistral',
  'custom_openai',
];

export const ProvidersManager: React.FC<ProvidersManagerProps> = ({
  providers,
  syncApiKeysToCloud,
  showAdvanced,
  onChangeProviders,
  onToggleSyncKeys,
}) => {
  const [newKind, setNewKind] = useState<ProviderKind>('openrouter');
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [statusMap, setStatusMap] = useState<
    Record<string, { busy?: boolean; ok?: boolean; text?: string }>
  >({});
  const [customModelDrafts, setCustomModelDrafts] = useState<Record<string, string>>({});

  const handleAddProvider = () => {
    const meta = PROVIDER_CATALOG[newKind];
    const existingCount = providers.filter((p) => p.kind === newKind).length;
    const id = `${newKind}_${Date.now().toString(36)}`;
    const next: ProviderConfig = {
      id,
      kind: newKind,
      label: existingCount > 0 ? `${meta.defaultLabel} #${existingCount + 1}` : meta.defaultLabel,
      apiKey: '',
      baseUrl: meta.defaultBaseUrl,
      enabled: true,
      models: [...meta.defaultModels],
      customModelIds: [],
      useProxy: !meta.supportsCorsDirect,
      updatedAt: Date.now(),
    };
    onChangeProviders([...providers, next]);
  };

  const updateProvider = (id: string, patch: Partial<ProviderConfig>) => {
    onChangeProviders(
      providers.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p))
    );
  };

  const removeProvider = (id: string) => {
    if (providers.length <= 1) return;
    onChangeProviders(providers.filter((p) => p.id !== id));
  };

  const handleTest = async (prov: ProviderConfig) => {
    setStatusMap((prev) => ({ ...prev, [prov.id]: { busy: true, text: 'Testing connection…' } }));
    const res = await testProviderConnection(prov);
    setStatusMap((prev) => ({ ...prev, [prov.id]: { busy: false, ok: res.ok, text: res.detail } }));
  };

  const handleFetchModels = async (prov: ProviderConfig) => {
    setStatusMap((prev) => ({ ...prev, [prov.id]: { busy: true, text: 'Fetching models…' } }));
    try {
      const models = await fetchProviderModels(prov);
      if (models.length === 0) {
        setStatusMap((prev) => ({
          ...prev,
          [prov.id]: { busy: false, ok: false, text: 'No models returned by endpoint.' },
        }));
        return;
      }
      updateProvider(prov.id, { models });
      setStatusMap((prev) => ({
        ...prev,
        [prov.id]: { busy: false, ok: true, text: `Loaded ${models.length} models.` },
      }));
    } catch (err) {
      setStatusMap((prev) => ({
        ...prev,
        [prov.id]: {
          busy: false,
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to fetch models.',
        },
      }));
    }
  };

  const handleAddCustomModel = (prov: ProviderConfig) => {
    const raw = (customModelDrafts[prov.id] || '').trim();
    if (!raw) return;
    if (prov.customModelIds.includes(raw)) return;
    updateProvider(prov.id, { customModelIds: [...prov.customModelIds, raw] });
    setCustomModelDrafts((prev) => ({ ...prev, [prov.id]: '' }));
  };

  return (
    <div className="space-y-3">
      {/* Add Provider Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={newKind}
          onChange={(e) => setNewKind(e.target.value as ProviderKind)}
          className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
        >
          {PROVIDER_KIND_ORDER.map((k) => (
            <option key={k} value={k}>
              {PROVIDER_CATALOG[k].defaultLabel}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={handleAddProvider}
          className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Provider
        </button>
      </div>

      {/* Configured Providers */}
      <div className="space-y-2.5">
        {providers.map((prov) => {
          const meta = PROVIDER_CATALOG[prov.kind];
          const revealed = Boolean(revealedKeys[prov.id]);
          const st = statusMap[prov.id];

          return (
            <div
              key={prov.id}
              className={`space-y-2.5 rounded-xl border p-3 ${
                prov.enabled
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]'
                  : 'border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 opacity-70'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={prov.enabled}
                    onChange={(e) => updateProvider(prov.id, { enabled: e.target.checked })}
                    title="Enable or disable this provider"
                    className="h-3.5 w-3.5 accent-[#0f766e]"
                  />
                  <input
                    type="text"
                    value={prov.label}
                    onChange={(e) => updateProvider(prov.id, { label: e.target.value })}
                    className="min-w-[120px] flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] focus:outline-none"
                  />
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                    {prov.kind}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={st?.busy}
                    onClick={() => void handleTest(prov)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {st?.busy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <PlugZap className="h-3 w-3" />
                    )}
                    Test
                  </button>
                  {meta.supportsModelList && (
                    <button
                      type="button"
                      disabled={st?.busy}
                      onClick={() => void handleFetchModels(prov)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Models
                    </button>
                  )}
                  {providers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeProvider(prov.id)}
                      title="Remove provider"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-red-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* API Key Input */}
              <div className="relative">
                <input
                  type={revealed ? 'text' : 'password'}
                  value={prov.apiKey}
                  onChange={(e) => updateProvider(prov.id, { apiKey: sanitizeApiKey(e.target.value) })}
                  placeholder={meta.keyPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 pr-9 pl-2.5 font-mono-code text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setRevealedKeys((r) => ({ ...r, [prov.id]: !revealed }))}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  aria-label={revealed ? 'Hide API key' : 'Show API key'}
                >
                  {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>

              {/* Base URL & Proxy toggle (always shown for custom_openai, or in Advanced mode) */}
              {(prov.kind === 'custom_openai' || showAdvanced) && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="sm:col-span-2">
                    <span className="mb-0.5 block text-[10.5px] font-medium text-[var(--text-secondary)]">
                      Base URL
                    </span>
                    <input
                      type="text"
                      value={prov.baseUrl || meta.defaultBaseUrl}
                      onChange={(e) => updateProvider(prov.id, { baseUrl: e.target.value.trim() })}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono-code text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </label>
                  <label className="flex items-end gap-1.5 pb-1 text-[11px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={Boolean(prov.useProxy)}
                      onChange={(e) => updateProvider(prov.id, { useProxy: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[#0f766e]"
                    />
                    <span>Use CORS proxy</span>
                  </label>
                </div>
              )}

              {/* Custom Model IDs */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customModelDrafts[prov.id] || ''}
                    onChange={(e) =>
                      setCustomModelDrafts((prev) => ({ ...prev, [prov.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomModel(prov);
                      }
                    }}
                    placeholder="Add custom model ID (e.g. gemini-3-pro, qwen2.5:14b)…"
                    className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono-code text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddCustomModel(prov)}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    Add Model
                  </button>
                </div>

                {prov.customModelIds.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {prov.customModelIds.map((cid) => (
                      <span
                        key={cid}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 font-mono-code text-[10px] text-[var(--accent)]"
                      >
                        {cid}
                        <button
                          type="button"
                          onClick={() =>
                            updateProvider(prov.id, {
                              customModelIds: prov.customModelIds.filter((x) => x !== cid),
                            })
                          }
                          aria-label={`Remove ${cid}`}
                          className="hover:text-red-600"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {st?.text && (
                <p
                  className={`flex items-center gap-1 text-[11px] ${
                    st.ok
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : st.busy
                        ? 'text-[var(--text-muted)]'
                        : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {st.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : !st.busy ? (
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                  ) : null}
                  <span>{st.text}</span>
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Key Privacy Toggle */}
      <label className="flex items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={syncApiKeysToCloud}
          onChange={(e) => onToggleSyncKeys(e.target.checked)}
          className="mt-0.5 h-3.5 w-3.5 accent-[#0f766e]"
        />
        <span>
          <strong className="text-[var(--text-primary)]">Sync API keys across devices via Supabase</strong>{' '}
          (OFF by default — keys stay strictly local in browser storage unless opted in).
        </span>
      </label>
    </div>
  );
};

interface FallbackChainEditorProps {
  fallback: FallbackSettings;
  agentOptions: UnifiedAgentOption[];
  onChange: (next: FallbackSettings) => void;
}

const TRIGGER_LABELS: Array<{ id: FallbackTrigger; label: string }> = [
  { id: 'http_503', label: '503 High Demand' },
  { id: 'http_429', label: '429 Rate Limit' },
  { id: 'http_5xx', label: '5xx Server Errors' },
  { id: 'http_529', label: '529 Overload' },
  { id: 'timeout', label: 'Request Timeout' },
  { id: 'relay_offline', label: 'Relay Offline' },
];

export const FallbackChainEditor: React.FC<FallbackChainEditorProps> = ({
  fallback,
  agentOptions,
  onChange,
}) => {
  const [selectedToAdd, setSelectedToAdd] = useState('');

  const eligibleOptions = agentOptions.filter(
    (o) => o.category === 'api' || o.category === 'relay'
  );
  const labelForAgent = (agentId: string) => {
    const found = eligibleOptions.find((o) => o.agentId === agentId);
    return found ? `${found.providerLabel} · ${found.displayName}` : agentId;
  };

  const addToChain = () => {
    const target = selectedToAdd || eligibleOptions.find((o) => !fallback.chain.includes(o.agentId))?.agentId;
    if (!target || fallback.chain.includes(target)) return;
    onChange({ ...fallback, chain: [...fallback.chain, target] });
    setSelectedToAdd('');
  };

  const moveItem = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= fallback.chain.length) return;
    const copy = [...fallback.chain];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    onChange({ ...fallback, chain: copy });
  };

  return (
    <div className="space-y-3">
      <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2">
        <div>
          <span className="block text-xs font-semibold text-[var(--text-primary)]">
            Auto-Failover (ON / OFF)
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            ON: walks the chain below on 429, timeout, 5xx or relay failure. OFF: only the selected model
            runs; on failure you see the exact error plus a 1-tap Try Next in Chain button.
          </span>
        </div>
        <input
          type="checkbox"
          checked={fallback.enabled}
          onChange={(e) => onChange({ ...fallback, enabled: e.target.checked })}
          className="h-4 w-4 accent-[#0f766e]"
        />
      </label>

      <FailoverEntriesEditor fallback={fallback} agentOptions={agentOptions} onChange={onChange} />

      {/* Ordered Chain */}
      <div className="space-y-1.5">
        <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
          Ordered Fallback Agents (skips active primary &amp; text-only models during Vision OCR)
        </p>
        {fallback.chain.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
            No fallback agents added yet. Add one or more backup models below.
          </p>
        ) : (
          <div className="space-y-1">
            {fallback.chain.map((agentId, idx) => (
              <div
                key={agentId}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className="mr-1.5 font-mono-code text-[10px] text-[var(--text-muted)]">
                    #{idx + 1}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {labelForAgent(agentId)}
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === fallback.chain.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...fallback,
                        chain: fallback.chain.filter((id) => id !== agentId),
                      })
                    }
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-muted)] hover:text-red-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <select
            value={selectedToAdd}
            onChange={(e) => setSelectedToAdd(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">Choose agent to add to fallback chain…</option>
            {eligibleOptions
              .filter((o) => !fallback.chain.includes(o.agentId))
              .map((o) => (
                <option key={o.agentId} value={o.agentId}>
                  {o.providerLabel} · {o.displayName}
                </option>
              ))}
          </select>
          <button
            type="button"
            onClick={addToChain}
            className="rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d]"
          >
            Add
          </button>
        </div>
      </div>

      {/* Triggers */}
      <div className="space-y-1.5">
        <p className="flex items-center gap-1 text-[11px] font-semibold text-[var(--text-secondary)]">
          <ShieldAlert className="h-3.5 w-3.5 text-[var(--accent)]" />
          Failover Triggers
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {TRIGGER_LABELS.map((tr) => (
            <label
              key={tr.id}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <input
                type="checkbox"
                checked={Boolean(fallback.triggers[tr.id])}
                onChange={(e) =>
                  onChange({
                    ...fallback,
                    triggers: { ...fallback.triggers, [tr.id]: e.target.checked },
                  })
                }
                className="h-3.5 w-3.5 accent-[#0f766e]"
              />
              <span>{tr.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Retries & Timeout */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[11px]">
          <span className="block font-medium text-[var(--text-secondary)]">
            Primary Retries Before Failover
          </span>
          <select
            value={fallback.primaryRetries}
            onChange={(e) =>
              onChange({
                ...fallback,
                primaryRetries: Number(e.target.value) as 0 | 1 | 2,
              })
            }
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value={0}>0 (Instant failover)</option>
            <option value={1}>1 short jittered retry</option>
            <option value={2}>2 short jittered retries</option>
          </select>
        </label>

        <label className="space-y-1 text-[11px]">
          <span className="block font-medium text-[var(--text-secondary)]">
            Request Timeout (seconds)
          </span>
          <input
            type="number"
            min={5}
            max={180}
            value={fallback.timeoutSeconds}
            onChange={(e) =>
              onChange({
                ...fallback,
                timeoutSeconds: Math.max(5, Math.min(180, Number(e.target.value) || 30)),
              })
            }
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono-code text-xs text-[var(--text-primary)]"
          />
        </label>
      </div>
    </div>
  );
};
