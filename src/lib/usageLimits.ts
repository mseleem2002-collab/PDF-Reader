import type {
  LimitsSettings,
  LocalUsageRecord,
  ProviderRateLimitSnapshot,
} from '../types';
import {
  clearAllUsageRecords,
  getAllUsageRecords,
  saveUsageRecord,
} from './db';

type UsageListener = (records: Record<string, LocalUsageRecord>) => void;

const listeners = new Set<UsageListener>();
let memoryCache: Record<string, LocalUsageRecord> = {};
let hydrated = false;

export function makeUsageKey(providerId: string, modelId: string): string {
  return `${providerId}::${modelId.trim().replace(/^models\//, '')}`;
}

export function getDayKeyForTimezone(
  tz: LimitsSettings['dailyResetTimezone'],
  now = Date.now()
): string {
  try {
    if (tz === 'UTC') {
      return new Date(now).toISOString().slice(0, 10);
    }
    if (tz === 'America/Los_Angeles') {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(now));
      const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
      const m = parts.find((p) => p.type === 'month')?.value ?? '01';
      const d = parts.find((p) => p.type === 'day')?.value ?? '01';
      return `${y}-${m}-${d}`;
    }
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}

function notifyListeners(): void {
  const snapshot = { ...memoryCache };
  for (const fn of listeners) {
    fn(snapshot);
  }
}

export function subscribeUsageRecords(listener: UsageListener): () => void {
  listeners.add(listener);
  if (!hydrated) {
    void hydrateUsageRecords();
  } else {
    listener({ ...memoryCache });
  }
  return () => {
    listeners.delete(listener);
  };
}

export async function hydrateUsageRecords(): Promise<Record<string, LocalUsageRecord>> {
  const all = await getAllUsageRecords();
  const next: Record<string, LocalUsageRecord> = {};
  for (const rec of all) {
    next[rec.key] = rec;
  }
  memoryCache = next;
  hydrated = true;
  notifyListeners();
  return next;
}

export function getCachedUsageRecords(): Record<string, LocalUsageRecord> {
  return memoryCache;
}

function parseNumberHeader(headers: Headers, names: string[]): number | undefined {
  for (const name of names) {
    const val = headers.get(name);
    if (val !== null && val.trim() !== '') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function parseResetHeaderMs(headers: Headers, names: string[], now: number): number | undefined {
  for (const name of names) {
    const val = headers.get(name);
    if (!val || !val.trim()) continue;
    const raw = val.trim();
    // ISO timestamp
    if (raw.includes('T') || raw.includes('-')) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return ms;
    }
    // Duration strings like "12s", "1m30s", "450ms"
    if (/[a-z]/i.test(raw)) {
      let totalMs = 0;
      const msMatch = /(\d+(?:\.\d+)?)ms/i.exec(raw);
      const sMatch = /(\d+(?:\.\d+)?)s(?!\w)/i.exec(raw);
      const mMatch = /(\d+(?:\.\d+)?)m(?!s)/i.exec(raw);
      const hMatch = /(\d+(?:\.\d+)?)h/i.exec(raw);
      if (msMatch) totalMs += Number(msMatch[1]);
      if (sMatch) totalMs += Number(sMatch[1]) * 1000;
      if (mMatch) totalMs += Number(mMatch[1]) * 60_000;
      if (hMatch) totalMs += Number(hMatch[1]) * 3_600_000;
      if (totalMs > 0) return now + totalMs;
    }
    const num = Number(raw);
    if (Number.isFinite(num)) {
      // Epoch seconds vs relative seconds
      return num > 1_000_000_000 ? num * 1000 : now + num * 1000;
    }
  }
  return undefined;
}

export function extractRateLimitHeaders(
  headers: Headers,
  now = Date.now()
): ProviderRateLimitSnapshot | null {
  const limitRequests = parseNumberHeader(headers, [
    'x-ratelimit-limit-requests',
    'anthropic-ratelimit-requests-limit',
    'x-ratelimit-limit',
  ]);
  const remainingRequests = parseNumberHeader(headers, [
    'x-ratelimit-remaining-requests',
    'anthropic-ratelimit-requests-remaining',
    'x-ratelimit-remaining',
  ]);
  const resetRequestsAt = parseResetHeaderMs(
    headers,
    [
      'x-ratelimit-reset-requests',
      'anthropic-ratelimit-requests-reset',
      'x-ratelimit-reset',
    ],
    now
  );
  const limitTokens = parseNumberHeader(headers, [
    'x-ratelimit-limit-tokens',
    'anthropic-ratelimit-tokens-limit',
    'anthropic-ratelimit-input-tokens-limit',
  ]);
  const remainingTokens = parseNumberHeader(headers, [
    'x-ratelimit-remaining-tokens',
    'anthropic-ratelimit-tokens-remaining',
    'anthropic-ratelimit-input-tokens-remaining',
  ]);
  const resetTokensAt = parseResetHeaderMs(
    headers,
    [
      'x-ratelimit-reset-tokens',
      'anthropic-ratelimit-tokens-reset',
    ],
    now
  );
  const retryAfterSec = parseNumberHeader(headers, ['retry-after']);

  if (
    limitRequests === undefined &&
    remainingRequests === undefined &&
    limitTokens === undefined &&
    remainingTokens === undefined &&
    retryAfterSec === undefined
  ) {
    return null;
  }

  return {
    limitRequests,
    remainingRequests,
    resetRequestsAt,
    limitTokens,
    remainingTokens,
    resetTokensAt,
    retryAfterSec,
    updatedAt: now,
  };
}

export async function recordApiCallOutcome(params: {
  providerId: string;
  modelId: string;
  timezone: LimitsSettings['dailyResetTimezone'];
  headers?: Headers;
  inputTokens?: number;
  outputTokens?: number;
  errorStatus?: number;
  errorMessage?: string;
  limitSource?: string | null;
}): Promise<LocalUsageRecord> {
  const now = Date.now();
  const key = makeUsageKey(params.providerId, params.modelId);
  const dayKey = getDayKeyForTimezone(params.timezone, now);
  const prev = memoryCache[key];
  const sameDay = prev && prev.dayKey === dayKey;

  const recentMinute = (prev?.minuteTimestamps ?? []).filter((ts) => now - ts < 60_000);
  recentMinute.push(now);

  const parsedHeaders = params.headers ? extractRateLimitHeaders(params.headers, now) : null;
  const mergedLive: ProviderRateLimitSnapshot | undefined = parsedHeaders
    ? {
        ...(prev?.liveLimits ?? {}),
        ...parsedHeaders,
        ...(params.limitSource ? { limitSource: params.limitSource } : {}),
        updatedAt: now,
      }
    : params.limitSource
      ? {
          ...(prev?.liveLimits ?? { updatedAt: now }),
          limitSource: params.limitSource,
          updatedAt: now,
        }
      : prev?.liveLimits;

  let cooldownUntil = prev?.cooldownUntil ?? 0;
  if (params.errorStatus === 429 || params.errorStatus === 503 || params.errorStatus === 529) {
    const retrySec = parsedHeaders?.retryAfterSec;
    const defaultSec = params.errorStatus === 429 ? 30 : 20;
    cooldownUntil = Math.max(cooldownUntil, now + (retrySec && retrySec > 0 ? retrySec : defaultSec) * 1000);
  } else if (!params.errorStatus) {
    cooldownUntil = 0;
  }

  const next: LocalUsageRecord = {
    key,
    providerId: params.providerId,
    modelId: params.modelId.trim().replace(/^models\//, ''),
    dayKey,
    dailyRequests: (sameDay ? prev.dailyRequests : 0) + 1,
    dailyInputTokens: (sameDay ? prev.dailyInputTokens : 0) + Math.max(0, Math.round(params.inputTokens ?? 0)),
    dailyOutputTokens: (sameDay ? prev.dailyOutputTokens : 0) + Math.max(0, Math.round(params.outputTokens ?? 0)),
    minuteTimestamps: recentMinute,
    cooldownUntil,
    lastErrorStatus: params.errorStatus,
    lastErrorMessage: params.errorMessage,
    liveLimits: mergedLive,
    updatedAt: now,
  };

  memoryCache = { ...memoryCache, [key]: next };
  notifyListeners();
  await saveUsageRecord(next);
  return next;
}

/**
 * Queries OpenRouter's `GET /api/v1/key` endpoint on demand to display live spend,
 * remaining credit/limit, and reset window.
 */
export async function fetchOpenRouterKeyInfo(
  providerId: string,
  apiKey: string
): Promise<ProviderRateLimitSnapshot> {
  const res = await fetch('https://openrouter.ai/api/v1/key', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
    },
  });
  if (!res.ok) {
    throw new Error(`OpenRouter key check failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as {
    data?: {
      usage?: number;
      limit?: number | null;
      limit_remaining?: number | null;
      limit_reset?: string | null;
      rate_limit?: { requests?: number; interval?: string };
    };
  };
  const d = json.data ?? {};
  const now = Date.now();
  const snapshot: ProviderRateLimitSnapshot = {
    creditUsage: typeof d.usage === 'number' ? d.usage : undefined,
    creditLimit: typeof d.limit === 'number' ? d.limit : null,
    creditRemaining:
      typeof d.limit_remaining === 'number'
        ? d.limit_remaining
        : typeof d.limit === 'number' && typeof d.usage === 'number'
          ? Math.max(0, d.limit - d.usage)
          : null,
    limitResetWindow: d.limit_reset ?? d.rate_limit?.interval ?? null,
    limitRequests: d.rate_limit?.requests,
    updatedAt: now,
  };

  const key = makeUsageKey(providerId, '__account__');
  const prev = memoryCache[key];
  const next: LocalUsageRecord = {
    key,
    providerId,
    modelId: '__account__',
    dayKey: new Date(now).toISOString().slice(0, 10),
    dailyRequests: prev?.dailyRequests ?? 0,
    dailyInputTokens: prev?.dailyInputTokens ?? 0,
    dailyOutputTokens: prev?.dailyOutputTokens ?? 0,
    minuteTimestamps: prev?.minuteTimestamps ?? [],
    cooldownUntil: 0,
    liveLimits: snapshot,
    updatedAt: now,
  };
  memoryCache = { ...memoryCache, [key]: next };
  notifyListeners();
  await saveUsageRecord(next);
  return snapshot;
}

export async function resetAllLocalUsageCounters(): Promise<void> {
  memoryCache = {};
  notifyListeners();
  await clearAllUsageRecords();
}

export interface AgentHealthIndicator {
  status: 'green' | 'amber' | 'red';
  cooldownSeconds: number;
  source: 'live' | 'local';
  summaryText: string;
}

export function evaluateAgentHealth(
  providerId: string,
  modelId: string,
  limits: LimitsSettings,
  records: Record<string, LocalUsageRecord> = memoryCache,
  now = Date.now()
): AgentHealthIndicator {
  const key = makeUsageKey(providerId, modelId);
  const rec = records[key];
  if (!rec) {
    return { status: 'green', cooldownSeconds: 0, source: 'local', summaryText: 'Ready' };
  }

  const cooldownMs = Math.max(0, (rec.cooldownUntil || 0) - now);
  if (cooldownMs > 0) {
    const secs = Math.ceil(cooldownMs / 1000);
    return {
      status: 'red',
      cooldownSeconds: secs,
      source: rec.liveLimits ? 'live' : 'local',
      summaryText: `Cooldown ${secs}s (${rec.lastErrorStatus || 429})`,
    };
  }

  // Provider-reported live remaining requests
  if (
    rec.liveLimits &&
    typeof rec.liveLimits.limitRequests === 'number' &&
    typeof rec.liveLimits.remainingRequests === 'number' &&
    rec.liveLimits.limitRequests > 0
  ) {
    const ratio = rec.liveLimits.remainingRequests / rec.liveLimits.limitRequests;
    const status = ratio <= 0.05 ? 'red' : ratio <= 0.2 ? 'amber' : 'green';
    return {
      status,
      cooldownSeconds: 0,
      source: 'live',
      summaryText: `${rec.liveLimits.remainingRequests}/${rec.liveLimits.limitRequests} req`,
    };
  }

  // Local est. against user-editable reference caps
  const dayKey = getDayKeyForTimezone(limits.dailyResetTimezone, now);
  const dailyReqs = rec.dayKey === dayKey ? rec.dailyRequests : 0;
  const rpm = rec.minuteTimestamps.filter((t) => now - t < 60_000).length;
  const cap = limits.referenceCaps[key];

  if (cap?.rpmCap && rpm >= cap.rpmCap * 0.85) {
    return {
      status: rpm >= cap.rpmCap ? 'red' : 'amber',
      cooldownSeconds: 0,
      source: 'local',
      summaryText: `${rpm}/${cap.rpmCap} RPM`,
    };
  }
  if (cap?.rpdCap && dailyReqs >= cap.rpdCap * 0.85) {
    return {
      status: dailyReqs >= cap.rpdCap ? 'red' : 'amber',
      cooldownSeconds: 0,
      source: 'local',
      summaryText: `${dailyReqs}/${cap.rpdCap} today`,
    };
  }

  return {
    status: 'green',
    cooldownSeconds: 0,
    source: 'local',
    summaryText: dailyReqs > 0 ? `${dailyReqs} today` : 'Ready',
  };
}
