import type {
  CooldownKind,
  LimitsSettings,
  LocalUsageRecord,
  MessageTokenUsage,
  ProviderRateLimitSnapshot,
} from '../types';
import {
  clearAllUsageRecords,
  getAllUsageRecords,
  saveUsageRecord,
} from './db';

type UsageListener = (records: Record<string, LocalUsageRecord>) => void;

export interface SessionUsageSummary {
  totalCalls: number;
  freeCalls: number;
  relayCalls: number;
  paidCalls: number;
  inputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  startedAt: number;
}

type SessionListener = (summary: SessionUsageSummary) => void;

const listeners = new Set<UsageListener>();
const sessionListeners = new Set<SessionListener>();
let memoryCache: Record<string, LocalUsageRecord> = {};
let hydrated = false;

let sessionSummary: SessionUsageSummary = {
  totalCalls: 0,
  freeCalls: 0,
  relayCalls: 0,
  paidCalls: 0,
  inputTokens: 0,
  cachedTokens: 0,
  thinkingTokens: 0,
  outputTokens: 0,
  estimatedCostUsd: 0,
  startedAt: Date.now(),
};

export function makeUsageKey(providerId: string, modelId: string): string {
  return `${providerId}::${modelId.trim().replace(/^models\//, '')}`;
}

/**
 * Computes a tiny deterministic non-reversible fingerprint of an API key so we can
 * automatically lift a 401/403 auth-error cooldown as soon as the user updates their key.
 */
export function fingerprintApiKey(apiKey: string | undefined | null): string {
  const clean = (apiKey || '').trim();
  if (!clean) return '';
  let h = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${clean.length}_${(h >>> 0).toString(16)}`;
}

/**
 * Computes epoch ms for the next midnight in `America/Los_Angeles` (Gemini API daily quota reset),
 * UTC, or local time.
 */
export function getNextDailyResetTimestamp(
  tz: LimitsSettings['dailyResetTimezone'] = 'America/Los_Angeles',
  now = Date.now()
): number {
  try {
    if (tz === 'UTC') {
      const d = new Date(now);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 1, 0);
    }
    if (tz === 'local') {
      const d = new Date(now);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 1, 0).getTime();
    }
    // America/Los_Angeles: find current PT wall-clock time and step to next PT midnight (+1 min buffer)
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date(now));
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const s = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
    const secsSinceMidnightPt = h * 3600 + m * 60 + s;
    const secsUntilMidnightPt = Math.max(60, 86400 - secsSinceMidnightPt + 60);
    return now + secsUntilMidnightPt * 1000;
  } catch {
    return now + 12 * 3_600_000;
  }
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

function notifySessionListeners(): void {
  const snapshot = { ...sessionSummary };
  for (const fn of sessionListeners) {
    fn(snapshot);
  }
}

export function recordSessionCall(params: {
  costTier: 'free' | 'paid' | 'relay' | 'external';
  tokens?: MessageTokenUsage;
  estimatedCostUsd?: number | null;
}): void {
  sessionSummary = {
    ...sessionSummary,
    totalCalls: sessionSummary.totalCalls + 1,
    freeCalls: sessionSummary.freeCalls + (params.costTier === 'free' ? 1 : 0),
    relayCalls: sessionSummary.relayCalls + (params.costTier === 'relay' ? 1 : 0),
    paidCalls: sessionSummary.paidCalls + (params.costTier === 'paid' ? 1 : 0),
    inputTokens: sessionSummary.inputTokens + Math.max(0, Math.round(params.tokens?.input ?? 0)),
    cachedTokens: sessionSummary.cachedTokens + Math.max(0, Math.round(params.tokens?.cached ?? 0)),
    thinkingTokens:
      sessionSummary.thinkingTokens + Math.max(0, Math.round(params.tokens?.thinking ?? 0)),
    outputTokens: sessionSummary.outputTokens + Math.max(0, Math.round(params.tokens?.output ?? 0)),
    estimatedCostUsd: Number(
      (sessionSummary.estimatedCostUsd + Math.max(0, params.estimatedCostUsd ?? 0)).toFixed(6)
    ),
  };
  notifySessionListeners();
}

export function getSessionUsageSummary(): SessionUsageSummary {
  return { ...sessionSummary };
}

export function resetSessionUsageSummary(): void {
  sessionSummary = {
    totalCalls: 0,
    freeCalls: 0,
    relayCalls: 0,
    paidCalls: 0,
    inputTokens: 0,
    cachedTokens: 0,
    thinkingTokens: 0,
    outputTokens: 0,
    estimatedCostUsd: 0,
    startedAt: Date.now(),
  };
  notifySessionListeners();
}

export function subscribeSessionUsage(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  listener({ ...sessionSummary });
  return () => {
    sessionListeners.delete(listener);
  };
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
    if (raw.includes('T') || raw.includes('-')) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return ms;
    }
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

/**
 * Detects whether a 429 error represents daily quota exhaustion (RPD) rather than
 * short-term RPM/TPM throttling.
 */
export function isDailyQuotaExhaustionError(
  errorMessage?: string,
  limitSource?: string | null,
  retryAfterSec?: number
): boolean {
  if (retryAfterSec && retryAfterSec > 300) return true;
  const combined = `${errorMessage || ''} ${limitSource || ''}`.toLowerCase();
  if (!combined.trim()) return false;
  return (
    /per[_\s-]?day|daily|requestsperday|rpd|day[_\s-]?limit|quota.*day|daily.*quota|free_tier_requests|limit:\s*0/i.test(
      combined
    ) && !/per[_\s-]?minute|rpm|tpm/i.test(combined)
  );
}

/**
 * Detects whether a Gemini Free API error specifically rejected Google Search grounding.
 */
export function isFreeTierGroundingError(errorMessage?: string): boolean {
  const lower = (errorMessage || '').toLowerCase();
  return (
    (lower.includes('google_search') || lower.includes('grounding') || lower.includes('search')) &&
    (lower.includes('free') ||
      lower.includes('billing') ||
      lower.includes('not supported') ||
      lower.includes('permission') ||
      lower.includes('quota') ||
      lower.includes('tool'))
  );
}

export async function recordApiCallOutcome(params: {
  providerId: string;
  modelId: string;
  apiKey?: string;
  timezone: LimitsSettings['dailyResetTimezone'];
  headers?: Headers;
  inputTokens?: number;
  cachedTokens?: number;
  thinkingTokens?: number;
  outputTokens?: number;
  errorStatus?: number;
  errorMessage?: string;
  limitSource?: string | null;
  freeTierGroundingRejected?: boolean;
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
  let cooldownKind: CooldownKind | null = prev?.cooldownKind ?? null;
  let authErrorKeyHash: string | null = prev?.authErrorKeyHash ?? null;
  let freeTierGroundingRejected = Boolean(prev?.freeTierGroundingRejected);

  if (params.freeTierGroundingRejected) {
    freeTierGroundingRejected = true;
  }

  if (params.errorStatus === 401 || params.errorStatus === 403) {
    cooldownKind = 'auth';
    authErrorKeyHash = fingerprintApiKey(params.apiKey);
    cooldownUntil = now + 365 * 24 * 3_600_000;
  } else if (params.errorStatus === 429) {
    const retrySec = parsedHeaders?.retryAfterSec;
    if (isDailyQuotaExhaustionError(params.errorMessage, params.limitSource, retrySec)) {
      cooldownKind = 'rpd_daily';
      cooldownUntil = Math.max(
        cooldownUntil,
        getNextDailyResetTimestamp(params.timezone === 'UTC' ? 'UTC' : 'America/Los_Angeles', now)
      );
    } else {
      cooldownKind = 'rpm_tpm';
      const waitSec = retrySec && retrySec > 0 ? Math.min(300, retrySec) : 60;
      cooldownUntil = Math.max(cooldownUntil, now + waitSec * 1000);
    }
  } else if (params.errorStatus === 404) {
    // Missing / unsupported / restricted model endpoint: park it for 10 minutes so failover skips it
    cooldownKind = 'overload';
    cooldownUntil = Math.max(cooldownUntil, now + 600_000);
  } else if (params.errorStatus === 503 || params.errorStatus === 529) {
    cooldownKind = 'overload';
    const retrySec = parsedHeaders?.retryAfterSec;
    const waitSec = retrySec && retrySec > 0 ? Math.min(180, retrySec) : 30;
    cooldownUntil = Math.max(cooldownUntil, now + waitSec * 1000);
  } else if (!params.errorStatus) {
    cooldownUntil = 0;
    cooldownKind = null;
    authErrorKeyHash = null;
  }

  const next: LocalUsageRecord = {
    key,
    providerId: params.providerId,
    modelId: params.modelId.trim().replace(/^models\//, ''),
    dayKey,
    dailyRequests: (sameDay ? prev.dailyRequests : 0) + 1,
    dailyInputTokens:
      (sameDay ? prev.dailyInputTokens : 0) + Math.max(0, Math.round(params.inputTokens ?? 0)),
    dailyCachedTokens:
      (sameDay ? (prev.dailyCachedTokens ?? 0) : 0) +
      Math.max(0, Math.round(params.cachedTokens ?? 0)),
    dailyThinkingTokens:
      (sameDay ? (prev.dailyThinkingTokens ?? 0) : 0) +
      Math.max(0, Math.round(params.thinkingTokens ?? 0)),
    dailyOutputTokens:
      (sameDay ? prev.dailyOutputTokens : 0) + Math.max(0, Math.round(params.outputTokens ?? 0)),
    minuteTimestamps: recentMinute,
    cooldownUntil,
    cooldownKind,
    authErrorKeyHash,
    freeTierGroundingRejected,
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
 * Checks whether a `(providerId, modelId)` is currently blocked by an active RPM/TPM,
 * daily RPD, or 401/403 auth-error cooldown. Automatically clears auth cooldowns if the
 * API key has changed.
 */
export function getActiveModelCooldown(
  providerId: string,
  modelId: string,
  currentApiKey?: string,
  now = Date.now()
): { active: boolean; kind?: CooldownKind; remainingSec: number; reason: string } {
  const rec = memoryCache[makeUsageKey(providerId, modelId)];
  if (!rec) return { active: false, remainingSec: 0, reason: '' };

  if (rec.cooldownKind === 'auth') {
    const curHash = fingerprintApiKey(currentApiKey);
    if (rec.authErrorKeyHash && curHash && rec.authErrorKeyHash !== curHash) {
      return { active: false, remainingSec: 0, reason: '' };
    }
    return {
      active: true,
      kind: 'auth',
      remainingSec: 86400,
      reason: `auth ${rec.lastErrorStatus || 401}`,
    };
  }

  const remainingMs = (rec.cooldownUntil || 0) - now;
  if (remainingMs > 0) {
    const remainingSec = Math.ceil(remainingMs / 1000);
    if (rec.cooldownKind === 'rpd_daily') {
      return {
        active: true,
        kind: 'rpd_daily',
        remainingSec,
        reason: 'daily quota cooldown',
      };
    }
    return {
      active: true,
      kind: rec.cooldownKind ?? 'rpm_tpm',
      remainingSec,
      reason: `cooldown ${remainingSec}s`,
    };
  }

  return { active: false, remainingSec: 0, reason: '' };
}

/**
 * Returns true if any Gemini Free API model recorded a free-tier grounding rejection.
 */
export function isFreeTierGroundingRejected(providerId: string): boolean {
  for (const rec of Object.values(memoryCache)) {
    if (rec.providerId === providerId && rec.freeTierGroundingRejected) {
      return true;
    }
  }
  return false;
}

/**
 * Clears all active per-model cooldowns, auth-error locks, and free-tier grounding flags
 * while preserving historical daily request & token counts.
 */
export async function resetAllCooldowns(): Promise<number> {
  let cleared = 0;
  const updated: Record<string, LocalUsageRecord> = {};
  const toPersist: LocalUsageRecord[] = [];

  for (const [key, rec] of Object.entries(memoryCache)) {
    const hadCooldown =
      (rec.cooldownUntil || 0) > Date.now() ||
      Boolean(rec.cooldownKind) ||
      Boolean(rec.authErrorKeyHash) ||
      Boolean(rec.freeTierGroundingRejected);
    if (hadCooldown) {
      cleared++;
      const clean: LocalUsageRecord = {
        ...rec,
        cooldownUntil: 0,
        cooldownKind: null,
        authErrorKeyHash: null,
        freeTierGroundingRejected: false,
        updatedAt: Date.now(),
      };
      updated[key] = clean;
      toPersist.push(clean);
    } else {
      updated[key] = rec;
    }
  }

  memoryCache = updated;
  notifyListeners();
  for (const rec of toPersist) {
    await saveUsageRecord(rec);
  }
  return cleared;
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

  if (rec.cooldownKind === 'auth') {
    return {
      status: 'red',
      cooldownSeconds: 86400,
      source: 'live',
      summaryText: `Auth error (${rec.lastErrorStatus || 401})`,
    };
  }

  const cooldownMs = Math.max(0, (rec.cooldownUntil || 0) - now);
  if (cooldownMs > 0) {
    const secs = Math.ceil(cooldownMs / 1000);
    if (rec.cooldownKind === 'rpd_daily') {
      const hrs = Math.max(1, Math.ceil(secs / 3600));
      return {
        status: 'red',
        cooldownSeconds: secs,
        source: rec.liveLimits ? 'live' : 'local',
        summaryText: `Daily quota (${hrs}h reset)`,
      };
    }
    return {
      status: 'red',
      cooldownSeconds: secs,
      source: rec.liveLimits ? 'live' : 'local',
      summaryText: `Cooldown ${secs}s (${rec.lastErrorStatus || 429})`,
    };
  }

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
