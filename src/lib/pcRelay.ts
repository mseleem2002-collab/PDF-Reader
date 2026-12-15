import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  BridgeJobRecord,
  PcRelaySettings,
  RelayModelChoice,
  RelayPresenceStatus,
} from '../types';
import { AiPipelineError } from './aiPipeline';
import { getSupabaseClient } from './supabase';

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
  // Fallback deterministic hash if subtle crypto unavailable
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

/**
 * Subscribes to Supabase Realtime Presence for the PC Relay extension (`Online / Busy / Offline`)
 * with ZERO database heartbeat writes.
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

  void hashPairingToken(pairingToken).then((tokenHash) => {
    if (disposed || !tokenHash) return;

    channel = supabase.channel(`marginmd-relay-presence:${tokenHash}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { enabled: true, key: `client_${Date.now().toString(36)}` },
      },
    });

    const evaluateState = () => {
      if (!channel) return;
      const state = channel.presenceState<{
        role?: string;
        status?: RelayPresenceStatus;
        activeModel?: string;
      }>();
      let resolved: RelayPresenceStatus = 'offline';
      let activeModel: string | undefined;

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
      onStatusChange(resolved, activeModel);
    };

    channel
      .on('presence', { event: 'sync' }, evaluateState)
      .on('presence', { event: 'join' }, evaluateState)
      .on('presence', { event: 'leave' }, evaluateState)
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          evaluateState();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          onStatusChange('offline');
        }
      });
  });

  return () => {
    disposed = true;
    if (channel) {
      void supabase.removeChannel(channel);
      channel = null;
    }
  };
}

/**
 * Prunes completed/failed/cancelled `bridge_jobs` older than `retentionHours`
 * so the table stays tiny on Supabase Free tier.
 */
export async function pruneOldBridgeJobs(
  pairingToken: string,
  retentionHours: 24 | 48 | 168
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase || !pairingToken.trim()) return;
  try {
    const tokenHash = await hashPairingToken(pairingToken);
    const cutoffIso = new Date(Date.now() - retentionHours * 3_600_000).toISOString();
    await supabase
      .from('bridge_jobs')
      .delete()
      .eq('pairing_token_hash', tokenHash)
      .in('status', ['completed', 'failed', 'cancelled'])
      .lt('updated_at', cutoffIso);
  } catch {
    // Ignore silently if table not migrated or offline
  }
}

let relaySequentialChain: Promise<unknown> = Promise.resolve();
let activeRelayJobCount = 0;

/**
 * Dispatches a prompt to the PC Gemini Web companion extension via Supabase `bridge_jobs`
 * and Realtime subscriptions (`queued` -> `running` -> `completed` / `failed` / `cancelled`).
 */
export async function executePcRelayJob(params: {
  relaySettings: PcRelaySettings;
  presenceStatus: RelayPresenceStatus;
  prompt: string;
  requestedModel?: RelayModelChoice;
  signal?: AbortSignal;
  onStatusNotice?: (msg: string) => void;
  onJobId?: (jobId: string) => void;
}): Promise<{ text: string; resolvedModel: string; jobId: string }> {
  const {
    relaySettings,
    presenceStatus,
    prompt,
    requestedModel = relaySettings.defaultModelChoice,
    signal,
    onStatusNotice,
    onJobId,
  } = params;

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

  const runJob = async (): Promise<{ text: string; resolvedModel: string; jobId: string }> => {
    activeRelayJobCount++;
    const tokenHash = await hashPairingToken(relaySettings.pairingToken);
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user?.id ?? null;

    let jobId = '';
    let jobChannel: RealtimeChannel | null = null;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;

    try {
      onStatusNotice?.('PC Relay: Queued for PC…');
      const { data: inserted, error: insertErr } = await supabase
        .from('bridge_jobs')
        .insert({
          user_id: userId,
          pairing_token_hash: tokenHash,
          status: 'queued',
          prompt,
          requested_model: requestedModel,
        })
        .select('*')
        .single();

      if (insertErr || !inserted) {
        throw new AiPipelineError(
          `Failed creating PC Relay job: ${insertErr?.message || 'Ensure bridge_jobs migration was applied.'}`,
          'api_error'
        );
      }

      const row = inserted as BridgeJobRecord;
      jobId = row.id;
      onJobId?.(jobId);
      onStatusNotice?.('PC Relay: Queued → Waiting for PC…');

      const effectiveTimeoutSec = Math.max(30, Math.min(300, relaySettings.timeoutSeconds || 120));

      const cancelRemoteJob = () => {
        if (!jobId) return;
        void supabase
          .from('bridge_jobs')
          .update({ status: 'cancelled', updated_at: new Date().toISOString() })
          .eq('id', jobId);
      };

      return await new Promise<{ text: string; resolvedModel: string; jobId: string }>(
        (resolve, reject) => {
          let settled = false;

          const finish = (fn: () => void) => {
            if (settled) return;
            settled = true;
            if (pollTimer !== null) window.clearInterval(pollTimer);
            if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
            signal?.removeEventListener('abort', onAbort);
            if (jobChannel) {
              void supabase.removeChannel(jobChannel);
              jobChannel = null;
            }
            fn();
          };

          const handleRowUpdate = (updated: BridgeJobRecord) => {
            if (updated.status === 'queued') {
              onStatusNotice?.('PC Relay: Queued → Waiting for PC…');
              return;
            }
            if (updated.status === 'running') {
              onStatusNotice?.('PC Relay: Running on PC (Gemini Web)…');
              return;
            }
            if (updated.status === 'completed') {
              const md = (updated.response_markdown || '').trim();
              if (!md) {
                finish(() =>
                  reject(new AiPipelineError('PC Relay returned an empty reply.', 'api_error'))
                );
                return;
              }
              const resolvedModel = updated.resolved_model?.trim()
                ? `PC Relay · ${updated.resolved_model.trim()}`
                : 'PC Relay · Gemini Web';
              finish(() => resolve({ text: md, resolvedModel, jobId }));
              return;
            }
            if (updated.status === 'failed') {
              finish(() =>
                reject(
                  new AiPipelineError(
                    updated.error_message || 'PC Relay extension reported a failure.',
                    'api_error'
                  )
                )
              );
              return;
            }
            if (updated.status === 'cancelled') {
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

          timeoutTimer = window.setTimeout(() => {
            cancelRemoteJob();
            finish(() =>
              reject(
                new AiPipelineError(
                  `PC Relay timed out after ${effectiveTimeoutSec}s.`,
                  'timeout'
                )
              )
            );
          }, effectiveTimeoutSec * 1000);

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
                if (payload.new) {
                  handleRowUpdate(payload.new as BridgeJobRecord);
                }
              }
            )
            .subscribe();

          // Lightweight backup poll every 2.5s in case mobile browser suspends websocket briefly
          pollTimer = window.setInterval(() => {
            void supabase
              .from('bridge_jobs')
              .select('*')
              .eq('id', jobId)
              .maybeSingle()
              .then(({ data }) => {
                if (data) handleRowUpdate(data as BridgeJobRecord);
              });
          }, 2500);
        }
      );
    } finally {
      activeRelayJobCount = Math.max(0, activeRelayJobCount - 1);
      // Lightweight background prune after job finishes
      void pruneOldBridgeJobs(relaySettings.pairingToken, relaySettings.pruneRetentionHours);
    }
  };

  if (relaySettings.queueMode === 'sequential') {
    const queued = relaySequentialChain.then(runJob, runJob);
    relaySequentialChain = queued.catch(() => {});
    return queued;
  }
  return runJob();
}
