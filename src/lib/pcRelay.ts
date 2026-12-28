import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  BridgeJobRecord,
  BridgeJobRetentionHours,
  ImageSearchSettings,
  PcRelaySettings,
  RelayModelChoice,
  RelayPartitionMode,
  RelayPresenceStatus,
  RelaySessionReceipt,
  RelaySessionAction,
  ThinkingSelection,
} from '../types';
import { buildRelaySession, relayBasePrompt, readSessionAction, readSessionReason, type RelayTurn } from './relaySession';
import { compactRelayImages } from './relayImages';
import { AiPipelineError } from './aiPipeline';
import { getSupabaseClient } from './supabase';

/** If the PC never claims a queued job within this window, fail fast instead of waiting the full timeout. */
const PC_RELAY_PICKUP_TIMEOUT_MS = 15_000;
/** Absolute ceiling for a claimed job even if the PC keeps reporting activity. */
const PC_RELAY_MAX_TOTAL_MS = 15 * 60_000;
/** Clear failures worth sending to Gemini once more before any fallback. A slow answer is not one. */
const RESEND_CODES = new Set([
  'GEMINI_ERROR', 'NO_RESPONSE', 'EMPTY_REPLY', 'SEND_FAILED', 'INJECT_TRUNCATED', 'PC_SILENT',
]);

/**
 * Parts of Gemini's own page that older versions of the extension took for the answer: program code that builds a
 * drawing, and the heading above its buttons with nothing under it.
 */
export function withoutPageScraps(markdown: string): string {
  const clean = markdown
    .replace(/\n*```svg\n<svg[^>]*?=\\"[\s\S]*?```/g, '')
    .replace(/\n+#+ To take this further:?\s*$/i, '')
    .trim();
  return clean || markdown;
}

/**
 * Computes a stable SHA-256 hex digest of the user's pairing token so raw tokens
 * are never stored in `bridge_jobs` or Realtime channel names.
 */
export async function hashPairingToken(rawToken: string): Promise<string> {
  const clean = rawToken.trim();
  if (!clean) return '';
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(clean);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fallback_${(h >>> 0).toString(16)}`;
}

export function generatePairingToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `mmd_${Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')}`;
}

/** A half-typed key must never be registered: it would be guessable and would replace the real one. */
const MIN_PAIRING_TOKEN_LENGTH = 32;

/**
 * Registers this account as the owner of the pairing token, so the database lets the PC
 * extension reach its jobs. One token per account: a new token cancels the old one.
 * Returns an error message, or null when registered, signed out, or not yet migrated.
 */
async function registerRelayPairing(pairingToken: string): Promise<string | null> {
  const supabase = getSupabaseClient();
  const token = pairingToken.trim();
  if (!supabase || !token) return null;
  if (token.length < MIN_PAIRING_TOKEN_LENGTH) {
    return 'The pairing key is too short. Click Generate in Settings → PC Remote Relay.';
  }
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return null;
    const { error } = await supabase.from('relay_pairings').upsert({
      user_id: userId,
      token_hash: await hashPairingToken(token),
      updated_at: new Date().toISOString(),
    });
    // Table absent: the 20261224 migration has not been run yet, so the old rules still apply.
    if (!error || error.code === 'PGRST205' || error.code === '42P01') return null;
    return error.code === '23505'
      ? 'This pairing key belongs to another account. Generate a new one in Settings → PC Remote Relay.'
      : error.message;
  } catch (err) {
    return err instanceof Error ? err.message : 'Could not register the pairing key.';
  }
}

let activePresenceChannel: RealtimeChannel | null = null;
let activePresenceTokenHash = '';

const RELAY_HEARTBEAT_TTL_MS = 35_000;
const RELAY_PRESENCE_MARKER = '__marginmd_presence__';

interface RelayHeartbeatPayload {
  role?: string;
  status?: RelayPresenceStatus;
  activeModel?: string;
  instanceKey?: string;
}

/**
 * Subscribes to Supabase Realtime Presence and `relay_heartbeat` REST broadcasts for the PC Relay
 * (`Online / Busy / Offline`) with ZERO database heartbeat writes.
 * Marks PC Relay Online/Busy whenever either Legacy Realtime Presence detects a relay client
 * OR a `relay_heartbeat` broadcast was received within the last 35 seconds.
 * Strictly returns a no-op unsubscribe when `enabled` is false.
 */
export function subscribeRelayPresence(params: {
  enabled: boolean;
  pairingToken: string;
  onStatusChange: (status: RelayPresenceStatus, activeTabModel?: string) => void;
}): () => void {
  const { enabled, pairingToken, onStatusChange } = params;
  if (!enabled || !pairingToken.trim()) {
    onStatusChange('offline');
    return () => {};
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    onStatusChange('offline');
    return () => {};
  }

  let disposed = false;
  let channel: RealtimeChannel | null = null;
  let heartbeatExpiryTimer: number | null = null;
  const heartbeatPeers = new Map<
    string,
    { status: RelayPresenceStatus; activeModel?: string; receivedAt: number }
  >();

  const clearHeartbeatTimer = () => {
    if (heartbeatExpiryTimer !== null) {
      window.clearTimeout(heartbeatExpiryTimer);
      heartbeatExpiryTimer = null;
    }
  };

  let dbPeer: { status: RelayPresenceStatus; activeModel?: string; expiresAt: number } | null =
    null;
  let dbPollTimer: number | null = null;
  let reevaluate: () => void = () => {};
  let currentHash = '';

  const pollDbPresence = async () => {
    if (disposed || !currentHash) return;
    try {
      const { data } = await supabase
        .from('bridge_jobs')
        .select('response_markdown, updated_at')
        .eq('pairing_token_hash', currentHash)
        .eq('prompt', RELAY_PRESENCE_MARKER)
        .limit(1)
        .maybeSingle();
      if (disposed) return;
      let next: typeof dbPeer = null;
      if (data?.updated_at) {
        const ts = Date.parse(String(data.updated_at));
        let status: RelayPresenceStatus = 'online';
        let activeModel: string | undefined;
        try {
          const info = JSON.parse(String(data.response_markdown || '{}')) as RelayHeartbeatPayload;
          if (info.status === 'busy') status = 'busy';
          if (typeof info.activeModel === 'string' && info.activeModel.trim()) {
            activeModel = info.activeModel.trim();
          }
        } catch {
          // ignore malformed payload
        }
        if (Number.isFinite(ts)) {
          next = { status, activeModel, expiresAt: ts + RELAY_HEARTBEAT_TTL_MS };
        }
      }
      dbPeer = next;
      reevaluate();
    } catch {
      // network hiccup: keep prior state until TTL expires
    }
  };

  const resubscribe = () => {
    if (disposed || !currentHash) return;
    if (channel) {
      void supabase.removeChannel(channel);
      channel = null;
    }
    startChannel(currentHash);
    void pollDbPresence();
  };

  const onWake = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    resubscribe();
  };
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('online', onWake);
  window.addEventListener('focus', onWake);

  const startChannel = (tokenHash: string) => {

    channel = supabase.channel(`marginmd-relay-presence:${tokenHash}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { enabled: true, key: `client_${Date.now().toString(36)}` },
      },
    });
    activePresenceChannel = channel;
    activePresenceTokenHash = tokenHash;

    const evaluateState = () => {
      if (disposed || !channel) return;
      const now = Date.now();
      let resolved: RelayPresenceStatus = 'offline';
      let activeModel: string | undefined;

      // 1. Legacy Realtime Presence (Chrome extension / WebSocket clients)
      const state = channel.presenceState<{
        role?: string;
        status?: RelayPresenceStatus;
        activeModel?: string;
      }>();

      for (const presences of Object.values(state)) {
        for (const p of presences) {
          if (p.role === 'extension') {
            if (p.status === 'busy') {
              resolved = 'busy';
            } else if (resolved !== 'busy') {
              resolved = 'online';
            }
            if (p.activeModel) activeModel = p.activeModel;
          }
        }
      }

      // 2. REST Broadcast Heartbeats (optional secondary heartbeat channel)
      let earliestExpiryAt = Infinity;
      for (const [peerKey, peer] of heartbeatPeers.entries()) {
        const expiresAt = peer.receivedAt + RELAY_HEARTBEAT_TTL_MS;
        if (expiresAt <= now) {
          heartbeatPeers.delete(peerKey);
          continue;
        }
        if (expiresAt < earliestExpiryAt) {
          earliestExpiryAt = expiresAt;
        }
        if (peer.status === 'busy') {
          resolved = 'busy';
        } else if (resolved !== 'busy') {
          resolved = 'online';
        }
        if (peer.activeModel) activeModel = peer.activeModel;
      }

      // 3. DB presence fallback (bridge_jobs sentinel row written by the PC extension)
      if (dbPeer && dbPeer.expiresAt > now) {
        if (dbPeer.expiresAt < earliestExpiryAt) earliestExpiryAt = dbPeer.expiresAt;
        if (dbPeer.status === 'busy') {
          resolved = 'busy';
        } else if (resolved !== 'busy') {
          resolved = 'online';
        }
        if (dbPeer.activeModel && !activeModel) activeModel = dbPeer.activeModel;
      }

      clearHeartbeatTimer();
      if (Number.isFinite(earliestExpiryAt)) {
        const delayMs = Math.max(100, earliestExpiryAt - now + 50);
        heartbeatExpiryTimer = window.setTimeout(() => {
          heartbeatExpiryTimer = null;
          evaluateState();
        }, delayMs);
      }

      onStatusChange(resolved, activeModel);
    };

    channel
      .on('presence', { event: 'sync' }, evaluateState)
      .on('presence', { event: 'join' }, evaluateState)
      .on('presence', { event: 'leave' }, evaluateState)
      .on('broadcast', { event: 'relay_heartbeat' }, (msg) => {
        if (disposed) return;
        const raw = (msg && typeof msg === 'object' && 'payload' in msg ? msg.payload : msg) as
          | RelayHeartbeatPayload
          | undefined;
        if (!raw || (raw.role && raw.role !== 'extension')) return;
        const peerKey =
          typeof raw.instanceKey === 'string' && raw.instanceKey.trim()
            ? raw.instanceKey.trim()
            : 'extension';
        heartbeatPeers.set(peerKey, {
          status: raw.status === 'busy' ? 'busy' : 'online',
          activeModel:
            typeof raw.activeModel === 'string' && raw.activeModel.trim()
              ? raw.activeModel.trim()
              : undefined,
          receivedAt: Date.now(),
        });
        evaluateState();
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          evaluateState();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          clearHeartbeatTimer();
          heartbeatPeers.clear();
          reevaluate();
        }
      });
    reevaluate = evaluateState;
  };

  void hashPairingToken(pairingToken).then((tokenHash) => {
    if (disposed || !tokenHash) return;
    currentHash = tokenHash;
    startChannel(tokenHash);
    void registerRelayPairing(pairingToken).then(() => pollDbPresence());
    dbPollTimer = window.setInterval(() => void pollDbPresence(), 15_000);
  });

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('online', onWake);
    window.removeEventListener('focus', onWake);
    if (dbPollTimer !== null) window.clearInterval(dbPollTimer);
    clearHeartbeatTimer();
    heartbeatPeers.clear();
    if (channel) {
      if (activePresenceChannel === channel) {
        activePresenceChannel = null;
        activePresenceTokenHash = '';
      }
      void supabase.removeChannel(channel);
      channel = null;
    }
  };
}

/**
 * Broadcasts partition mode settings (`temporary` / `notebook` / `bound_rotate`) to the connected
 * PC Relay extension over the existing Realtime Presence channel (zero DB writes).
 */
export async function broadcastRelayPartitionConfig(params: {
  pairingToken: string;
  partitionMode: RelayPartitionMode;
  notebookUrl: string;
  notebookRotateEvery: number;
  boundRotateEvery: number;
}): Promise<void> {
  if (!activePresenceChannel || !params.pairingToken.trim()) return;
  try {
    const tokenHash = await hashPairingToken(params.pairingToken);
    if (!tokenHash || tokenHash !== activePresenceTokenHash) return;
    await activePresenceChannel.send({
      type: 'broadcast',
      event: 'relay_config_sync',
      payload: {
        partitionMode: params.partitionMode,
        notebookUrl: params.notebookUrl.trim(),
        notebookRotateEvery: Math.max(1, Math.min(100, Math.round(params.notebookRotateEvery) || 5)),
        boundRotateEvery: Math.max(1, Math.min(100, Math.round(params.boundRotateEvery) || 10)),
        updatedAt: Date.now(),
      },
    });
  } catch {
    // Best-effort sync; extension also stores its own local partition settings
  }
}

/** Wakes the PC extension. Carries no job content; the extension also polls, so a lost signal is fine. */
async function notifyRelayJobReady(tokenHash: string): Promise<void> {
  if (!activePresenceChannel || tokenHash !== activePresenceTokenHash) return;
  try {
    await activePresenceChannel.send({ type: 'broadcast', event: 'job_ready', payload: {} });
  } catch {
    // The extension's own polling picks the job up
  }
}

/**
 * Prunes completed/failed/cancelled `bridge_jobs` older than `retentionHours` (default 7 days / 168h)
 * so the table stays tiny on Supabase Free tier.
 */
export async function pruneOldBridgeJobs(
  pairingToken: string,
  retentionHours: BridgeJobRetentionHours = 168
): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || !pairingToken.trim()) return 0;
  try {
    const tokenHash = await hashPairingToken(pairingToken);
    const cutoffIso = new Date(Date.now() - retentionHours * 3_600_000).toISOString();
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user?.id;
    // Include this account's jobs from earlier pairing tokens, which nothing else would clean up.
    const mine = `pairing_token_hash.eq.${tokenHash}${userId ? `,user_id.eq.${userId}` : ''}`;
    const { data } = await supabase
      .from('bridge_jobs')
      .delete()
      .or(mine)
      .in('status', ['completed', 'failed', 'cancelled'])
      .lt('updated_at', cutoffIso)
      .select('id');
    return Array.isArray(data) ? data.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Queries `bridge_jobs` row counts and estimated text size for the Settings → Storage Dashboard.
 */
export async function getBridgeJobsStorageStats(pairingToken: string): Promise<{
  totalRows: number;
  completedRows: number;
  estimatedBytes: number;
  available: boolean;
}> {
  const supabase = getSupabaseClient();
  if (!supabase || !pairingToken.trim()) {
    return { totalRows: 0, completedRows: 0, estimatedBytes: 0, available: false };
  }
  try {
    const tokenHash = await hashPairingToken(pairingToken);
    const { data, error } = await supabase
      .from('bridge_jobs')
      .select('id, status, prompt, response_markdown')
      .eq('pairing_token_hash', tokenHash)
      .limit(500);
    if (error || !Array.isArray(data)) {
      return { totalRows: 0, completedRows: 0, estimatedBytes: 0, available: false };
    }
    let completedRows = 0;
    let estimatedBytes = 0;
    for (const row of data as Array<{
      status?: string;
      prompt?: string | null;
      response_markdown?: string | null;
    }>) {
      if (row.status === 'completed' || row.status === 'failed' || row.status === 'cancelled') {
        completedRows++;
      }
      estimatedBytes += ((row.prompt?.length ?? 0) + (row.response_markdown?.length ?? 0)) * 2 + 256;
    }
    return {
      totalRows: data.length,
      completedRows,
      estimatedBytes,
      available: true,
    };
  } catch {
    return { totalRows: 0, completedRows: 0, estimatedBytes: 0, available: false };
  }
}

/**
 * Deletes all completed/failed/cancelled `bridge_jobs` rows for the current pairing token.
 */
export async function clearCompletedBridgeJobs(pairingToken: string): Promise<number> {
  const supabase = getSupabaseClient();
  if (!supabase || !pairingToken.trim()) return 0;
  try {
    const tokenHash = await hashPairingToken(pairingToken);
    const { data } = await supabase
      .from('bridge_jobs')
      .delete()
      .eq('pairing_token_hash', tokenHash)
      .in('status', ['completed', 'failed', 'cancelled'])
      .select('id');
    return Array.isArray(data) ? data.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Builds a tiny archival summary stored back into completed/failed `bridge_jobs.prompt`
 * so multi-page surrounding PDF context is never left sitting in Supabase permanently.
 */
export function buildCompactBridgePromptSummary(params: {
  pageNumber: number;
  selectedText?: string;
  userText?: string;
  presets?: readonly string[];
}): string {
  const parts: string[] = [`[p.${params.pageNumber}]`];
  const highlight = (params.selectedText || '').replace(/\s+/g, ' ').trim();
  if (highlight) parts.push(`Excerpt: "${highlight.slice(0, 220)}"`);
  if (params.presets && params.presets.length > 0) {
    parts.push(`Presets: ${params.presets.join(', ')}`);
  }
  const prompt = (params.userText || '').replace(/\s+/g, ' ').trim();
  if (prompt) parts.push(`Prompt: ${prompt.slice(0, 220)}`);
  return parts.join(' | ').slice(0, 560);
}

interface RelayJobResult {
  text: string;
  resolvedModel: string;
  resolvedThinking?: string;
  jobId: string;
  sessionAction?: RelaySessionAction;
  sessionReason?: RelaySessionReceipt['sessionReason'];
  relaySession?: RelaySessionReceipt;
}

let relaySequentialChain: Promise<unknown> = Promise.resolve();
let activeRelayJobCount = 0;

/**
 * Dispatches a prompt to the PC Gemini Web companion extension via Supabase `bridge_jobs`
 * and Realtime subscriptions (`queued` -> `running` -> `completed` / `failed` / `cancelled`),
 * sending `requested_model`, `requested_thinking`, and `routing_mode` and reading back
 * `resolved_model` and `resolved_thinking`.
 */
export async function executePcRelayJob(params: {
  relaySettings: PcRelaySettings;
  presenceStatus: RelayPresenceStatus;
  prompt: string;
  turn?: RelayTurn;
  imageSearch?: Pick<ImageSearchSettings, 'num'>;
  /** Compact highlight+page+prompt summary written back to `bridge_jobs.prompt` after completion to prevent context bloat */
  compactPromptSummary?: string;
  requestedModel?: RelayModelChoice;
  requestedThinking?: ThinkingSelection | null;
  routingMode?: string;
  signal?: AbortSignal;
  onStatusNotice?: (msg: string) => void;
  onJobId?: (jobId: string) => void;
}): Promise<RelayJobResult> {
  const {
    relaySettings,
    presenceStatus,
    prompt: basePrompt,
    compactPromptSummary,
    requestedModel = 'gemini_auto',
    requestedThinking = relaySettings.defaultThinkingChoice,
    routingMode = 'manual',
    signal,
    onStatusNotice,
    onJobId,
  } = params;

  const { imageSearch } = params;
  const prompt = imageSearch ? basePrompt : relayBasePrompt(basePrompt);

  // Guard: null thinking when Gemini Auto or PC/extension/tab default manages thinking
  const effectiveRequestedThinking =
    requestedModel === 'gemini_auto' ||
    requestedModel === 'pc_default' ||
    requestedModel === 'extension_default' ||
    requestedModel === 'tab_default'
      ? null
      : (requestedThinking ?? null);

  if (!relaySettings.enabled) {
    throw new AiPipelineError('PC Remote Relay is turned OFF in Settings.', 'relay_offline');
  }
  if (!relaySettings.pairingToken.trim()) {
    throw new AiPipelineError(
      'PC Remote Relay pairing token is missing. Configure it in Settings → PC Remote Relay.',
      'relay_offline'
    );
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new AiPipelineError('Supabase is not configured in this build.', 'relay_offline');
  }
  if (presenceStatus === 'offline') {
    throw new AiPipelineError(
      'PC Relay is currently Offline. Open Gemini on your PC with the MarginMD Relay extension active.',
      'relay_offline'
    );
  }
  if (relaySettings.queueMode === 'single' && activeRelayJobCount > 0) {
    throw new AiPipelineError(
      'PC Relay is set to single active job mode and is currently busy.',
      'overload'
    );
  }

  const runJob = async (): Promise<RelayJobResult> => {
    activeRelayJobCount++;
    const tokenHash = await hashPairingToken(relaySettings.pairingToken);
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user?.id ?? null;

    let jobId = '';
    let jobChannel: RealtimeChannel | null = null;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;

    try {
      if (!userId) {
        throw new AiPipelineError('Sign in to MarginMD to use PC Relay.', 'relay_offline');
      }
      const pairingError = await registerRelayPairing(relaySettings.pairingToken);
      if (pairingError) {
        throw new AiPipelineError(`PC Relay pairing failed: ${pairingError}`, 'relay_offline');
      }

      // Sync current partition mode config to PC extension right before queuing (zero DB writes)
      if (!imageSearch) void broadcastRelayPartitionConfig({
        pairingToken: relaySettings.pairingToken,
        partitionMode: relaySettings.partitionMode,
        notebookUrl: relaySettings.notebookUrl,
        notebookRotateEvery: relaySettings.notebookRotateEvery,
        boundRotateEvery: relaySettings.boundRotateEvery,
      });

      if (imageSearch) {
        // Older workers would interpret a search job as a Gemini prompt.
        const { data } = await supabase.from('bridge_jobs')
          .select('response_markdown,updated_at').eq('pairing_token_hash', tokenHash)
          .eq('prompt', RELAY_PRESENCE_MARKER).limit(1).maybeSingle();
        const version = data && JSON.parse(data.response_markdown || '{}')?.version;
        const [major, minor, patch = 0] = String(version).split('.').map(Number);
        if (!(major > 1 || (major === 1 && minor >= 4)) ||
            !(Date.parse(data?.updated_at || '') >= Date.now() - RELAY_HEARTBEAT_TTL_MS)) {
          throw new Error('Image search requires an online PC Relay v1.4.0 or later.');
        }
        if (imageSearch.num > 16 && major === 1 && minor === 4 && patch < 1) {
          throw new Error('Update PC Relay to v1.4.1 or later to search for more than 16 images.');
        }
      }
      if (signal?.aborted) throw new AiPipelineError('Request cancelled.', 'aborted');
      onStatusNotice?.('PC Relay: Queued for PC…');
      let inserted: BridgeJobRecord | null = null;
      let insertErr: { message?: string } | null = null;

      const turn = params.turn;
      const session = turn ? await buildRelaySession(turn, relaySettings) : undefined;
      let usesSessionEnvelope = Boolean(session);
      const fullInsert = await supabase
        .from('bridge_jobs')
        .insert({
          user_id: userId,
          pairing_token_hash: tokenHash,
          status: 'queued',
          prompt,
          requested_model: requestedModel,
          requested_thinking: effectiveRequestedThinking,
          routing_mode: imageSearch
            ? JSON.stringify({ protocol: 2, task: 'image_search', num: imageSearch.num })
            : session ? JSON.stringify({ protocol: 2, routingMode, ...session }) : routingMode,
        })
        .select('*')
        .single();

      if (!imageSearch && fullInsert.error && /column .* does not exist/i.test(fullInsert.error.message || '')) {
        // Graceful fallback if user has not yet run the thinking/routing_mode SQL migration
        usesSessionEnvelope = false;
        const legacyInsert = await supabase
          .from('bridge_jobs')
          .insert({
            user_id: userId,
            pairing_token_hash: tokenHash,
            status: 'queued',
            prompt: session?.handoffTranscript
              ? `Prior conversation:\n${session.handoffTranscript}\n\n${prompt}`
              : prompt,
            requested_model: requestedModel,
          })
          .select('*')
          .single();
        inserted = (legacyInsert.data as BridgeJobRecord | null) ?? null;
        insertErr = legacyInsert.error;
      } else {
        inserted = (fullInsert.data as BridgeJobRecord | null) ?? null;
        insertErr = fullInsert.error;
      }

      if (insertErr || !inserted) {
        throw new AiPipelineError(
          `Failed creating PC Relay job: ${insertErr?.message || 'Ensure bridge_jobs migration was applied.'}`,
          'api_error'
        );
      }

      jobId = inserted.id;
      onJobId?.(jobId);
      void notifyRelayJobReady(tokenHash);
      onStatusNotice?.('PC Relay: Queued → Waiting for PC…');

      // Silence from the PC itself, which reports every few seconds while Gemini works.
      const effectiveTimeoutSec = Math.max(30, Math.min(300, relaySettings.timeoutSeconds || 120));

      const cancelRemoteJob = () => {
        if (!jobId) return;
        void supabase
          .from('bridge_jobs')
          .update({
            status: 'cancelled',
            updated_at: new Date().toISOString(),
            ...(usesSessionEnvelope ? { routing_mode: routingMode } : {}),
          })
          .eq('id', jobId);
      };

      const result = await new Promise<RelayJobResult>((resolve, reject) => {
        let settled = false;
        let queuedAt = Date.now();
        let lastTickAt = Date.now();
        let checkingPc = false;
        let claimedAt = 0;
        let lastActivityAt = 0;
        let lastActivityStamp = '';

        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          if (pollTimer !== null) window.clearInterval(pollTimer);
          if (timeoutTimer !== null) window.clearInterval(timeoutTimer);
          signal?.removeEventListener('abort', onAbort);
          if (jobChannel) {
            void supabase.removeChannel(jobChannel);
            jobChannel = null;
          }
          fn();
        };

        const scrubCompletedJobPrompt = (row: BridgeJobRecord) => {
          if (!jobId) return;
          const compact = (compactPromptSummary || prompt.slice(0, 420)).trim();
          // Failed jobs and older workers may leave the transcript in routing_mode.
          const clearEnvelope = usesSessionEnvelope && !readSessionAction(row.routing_mode);
          if (!compact || (!clearEnvelope && prompt.length <= compact.length + 120)) return;
          void supabase
            .from('bridge_jobs')
            .update({ prompt: compact, ...(clearEnvelope ? { routing_mode: routingMode } : {}) })
            .eq('id', jobId);
        };

        const handleRowUpdate = (updated: BridgeJobRecord) => {
          if (settled) return;
          if (updated.status === 'queued') {
            onStatusNotice?.('PC Relay: Queued → Waiting for PC…');
            return;
          }
          if (updated.status === 'running') {
            // Activity-aware: any new updated_at / partial text from the PC resets the generation deadline.
            const stamp = `${updated.updated_at || ''}|${(updated.response_markdown || '').length}`;
            if (!claimedAt) claimedAt = Date.now();
            if (stamp !== lastActivityStamp) {
              lastActivityStamp = stamp;
              lastActivityAt = Date.now();
            }
            const waited = Math.floor((Date.now() - claimedAt) / 15_000) * 15;
            onStatusNotice?.(waited < 30
              ? 'PC Relay: Running on PC (Gemini Web)…'
              : `PC Relay: Waiting for Gemini (${Math.floor(waited / 60)}:${String(waited % 60).padStart(2, '0')})…`);
            return;
          }
          if (updated.status === 'completed') {
            scrubCompletedJobPrompt(updated);
            const md = (updated.response_markdown || '').trim();
            if (!md) {
              finish(() =>
                reject(
                  new AiPipelineError('PC Relay returned an empty reply.', 'api_error', {
                    relayErrorCode: 'EMPTY_REPLY',
                  })
                )
              );
              return;
            }
            const resolvedModel =
              updated.actual_model?.trim() ||
              updated.resolved_model?.trim() ||
              'Unknown';
            const rawThinking =
              updated.actual_thinking?.trim() ||
              updated.resolved_thinking?.trim() ||
              '';
            const resolvedThinking =
              rawThinking && !/^managed by gemini$/i.test(rawThinking) ? rawThinking : undefined;
            finish(() => resolve({
              text: withoutPageScraps(md),
              resolvedModel,
              resolvedThinking,
              jobId,
              sessionAction: readSessionAction(updated.routing_mode),
              sessionReason: readSessionReason(updated.routing_mode),
            }));
            return;
          }
          if (updated.status === 'failed') {
            scrubCompletedJobPrompt(updated);
            const rawCode = (updated.error_code || '').trim().toUpperCase();
            const detail =
              updated.error_detail?.trim() ||
              updated.error_message?.trim() ||
              'PC Relay extension reported a failure.';
            const actualModel = updated.actual_model?.trim() || updated.resolved_model?.trim() || null;
            const mappedCode =
              rawCode === 'MODEL_UNAVAILABLE'
                ? 'model_unavailable'
                : rawCode === 'RATE_LIMIT'
                  ? 'rate_limit'
                  : rawCode === 'TIMEOUT'
                    ? 'timeout'
                    : rawCode === 'DOM_SWITCH_FAILED'
                      ? 'dom_switch_failed'
                      : 'api_error';
            const displayMessage = rawCode ? `[${rawCode}] ${detail}` : detail;
            finish(() =>
              reject(
                new AiPipelineError(displayMessage, mappedCode, {
                  relayErrorCode: rawCode || 'RELAY_FAILED',
                  errorDetail: detail,
                  actualModel,
                })
              )
            );
            return;
          }
          if (updated.status === 'cancelled') {
            scrubCompletedJobPrompt(updated);
            finish(() => reject(new AiPipelineError('PC Relay job cancelled.', 'aborted')));
          }
        };

        const onAbort = () => {
          cancelRemoteJob();
          finish(() => reject(new AiPipelineError('Request cancelled.', 'aborted')));
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });

        // Two-phase, activity-aware deadline checked once per second:
        //  1. Pickup: if the PC never claims the queued job within PC_RELAY_PICKUP_TIMEOUT_MS, fail fast.
        //  2. Generation: once running, the deadline slides forward whenever the PC reports activity
        //     (updated_at / partial text changes); only a silent PC for effectiveTimeoutSec aborts.
        const failTimeout = (message: string, relayErrorCode = 'TIMEOUT') => {
          cancelRemoteJob();
          finish(() => reject(new AiPipelineError(message, 'timeout', { relayErrorCode })));
        };
        // The PC may still be answering a question from another device or chat.
        const checkPickup = async () => {
          checkingPc = true;
          const { data } = await supabase.from('bridge_jobs')
            .select('response_markdown,updated_at').eq('pairing_token_hash', tokenHash)
            .eq('prompt', RELAY_PRESENCE_MARKER).limit(1).maybeSingle();
          checkingPc = false;
          if (settled || claimedAt) return;
          let busy = false;
          try {
            busy = JSON.parse(data?.response_markdown || '{}').status === 'busy' &&
              Date.parse(data?.updated_at || '') >= Date.now() - RELAY_HEARTBEAT_TTL_MS;
          } catch {
            // Unreadable presence row: treat the PC as not busy.
          }
          if (busy) {
            queuedAt = Date.now();
            onStatusNotice?.('PC Relay: Waiting for the PC to finish another question…');
          } else {
            failTimeout(
              `PC Relay timed out: PC did not pick up the job within ${Math.round(PC_RELAY_PICKUP_TIMEOUT_MS / 1000)}s.`
            );
          }
        };
        timeoutTimer = window.setInterval(() => {
          const now = Date.now();
          const pausedMs = now - lastTickAt;
          lastTickAt = now;
          // An iPad stops the app's timers in the background. That is not silence from the PC,
          // so read the job again before judging it: the answer may already be there.
          if (pausedMs > 5000) {
            queuedAt = now;
            if (claimedAt) {
              claimedAt += pausedMs;
              lastActivityAt = now;
            }
            pollJob();
            return;
          }
          if (!claimedAt) {
            if (now - queuedAt >= PC_RELAY_PICKUP_TIMEOUT_MS && !checkingPc) void checkPickup();
            return;
          }
          if (now - claimedAt >= PC_RELAY_MAX_TOTAL_MS) {
            failTimeout(
              `PC Relay timed out after ${Math.round(PC_RELAY_MAX_TOTAL_MS / 1000)}s total.`
            );
            return;
          }
          if (now - Math.max(claimedAt, lastActivityAt) >= effectiveTimeoutSec * 1000) {
            failTimeout(`The PC stopped responding for ${effectiveTimeoutSec}s.`, 'PC_SILENT');
          }
        }, 1000);

        const pollJob = () => {
          void supabase
            .from('bridge_jobs')
            .select('*')
            .eq('id', jobId)
            .maybeSingle()
            .then(({ data }) => {
              if (data) handleRowUpdate(data as BridgeJobRecord);
            });
        };

        // Realtime listener for immediate transitions
        jobChannel = supabase
          .channel(`bridge_job:${jobId}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'bridge_jobs',
              filter: `id=eq.${jobId}`,
            },
            (payload) => {
              const row = payload.new as BridgeJobRecord;
              // Realtime can omit large columns from image-heavy updates.
              // Verify the full row before treating a missing answer as empty.
              if (row?.status === 'completed' && !row.response_markdown) pollJob();
              else if (row) handleRowUpdate(row);
            }
          )
          .subscribe();

        // Lightweight backup poll every 1.5s in case mobile browser suspends websocket briefly
        pollTimer = window.setInterval(pollJob, 1500);
      });

      if (imageSearch) return result;
      const text = await compactRelayImages(result.text);
      if (!turn || !result.sessionAction) return { ...result, text };
      return {
        ...result,
        text,
        relaySession: { jobId, sessionAction: result.sessionAction, sessionReason: result.sessionReason },
      };
    } finally {
      activeRelayJobCount = Math.max(0, activeRelayJobCount - 1);
      void pruneOldBridgeJobs(relaySettings.pairingToken, relaySettings.pruneRetentionHours);
    }
  };

  const runWithResend = async (): Promise<RelayJobResult> => {
    try {
      return await runJob();
    } catch (err) {
      const code = err instanceof AiPipelineError ? err.relayErrorCode : null;
      if (imageSearch || signal?.aborted || !code || !RESEND_CODES.has(code)) throw err;
      onStatusNotice?.('PC Relay: Gemini did not answer. Sending it again…');
      return runJob();
    }
  };

  if (relaySettings.queueMode === 'sequential') {
    if (activeRelayJobCount > 0) onStatusNotice?.('PC Relay: Waiting for your earlier question…');
    const start = () => {
      if (signal?.aborted) throw new AiPipelineError('Request cancelled.', 'aborted');
      return runWithResend();
    };
    const queued = relaySequentialChain.then(start, start);
    relaySequentialChain = queued.catch(() => {});
    // Stop must work at once, even while an earlier question still holds the queue.
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(new AiPipelineError('Request cancelled.', 'aborted'));
      if (signal?.aborted) onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      queued.then(resolve, reject).finally(() => signal?.removeEventListener('abort', onAbort));
    });
  }
  return runWithResend();
}
