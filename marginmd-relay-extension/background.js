/* MarginMD PC Gemini Web Relay — Manifest V3 Background Service Worker
 *
 * Uses the official bundled `@supabase/realtime-js` (`RealtimeClient`) outside
 * `gemini.google.com`'s page CSP so wire frames (`realtime:` topic prefix,
 * `join_ref`, `presence.enabled: true`, `phoenix` heartbeats, and `postgres_changes`)
 * match MarginMD's `@supabase/supabase-js` client byte-for-byte.
 */

import { RealtimeClient } from './vendor/realtime-js.js';

const DEFAULT_SELECTORS = {
  composer:
    'rich-textarea div[contenteditable="true"], div.ql-editor[contenteditable="true"], div[role="textbox"][contenteditable="true"], textarea[aria-label*="Enter a prompt"]',
  sendButton:
    'button[aria-label*="Send message"], button[aria-label="Send"], button.send-button, button[data-mat-icon-name="send"]',
  stopButton:
    'button[aria-label*="Stop generating"], button[aria-label*="Stop response"], button[aria-label="Stop"], mat-icon[data-mat-icon-name="stop"]',
  modelPickerButton:
    'button[data-test-id="bard-mode-menu-button"], button[aria-label*="Switch model"], button[aria-label*="Choose your model"], bard-mode-switcher button',
  modelOptionItem:
    'button[role="menuitem"], button[role="menuitemradio"], [role="option"], .mat-mdc-menu-item',
  responseContainer:
    'model-response message-content .markdown, model-response .model-response-text, model-response .markdown-main-panel, message-content .markdown',
  activeModelLabel:
    'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, .logo-pill-label-container, [data-test-id="model-selector-label"]',
};

const DEFAULT_MODEL_LABELS = {
  fast: 'Fast',
  thinking: 'Thinking',
  pro: 'Pro',
};

const DEFAULT_CONFIG = {
  enabled: false,
  supabaseUrl: '',
  supabaseAnonKey: '',
  pairingToken: '',
  selectors: DEFAULT_SELECTORS,
  modelLabels: DEFAULT_MODEL_LABELS,
};

const KEEPALIVE_ALARM = 'marginmd_relay_keepalive';
const MAX_JOB_LOG = 15;

let config = { ...DEFAULT_CONFIG };
let tokenHash = '';
let realtimeClient = null;
let presenceChannel = null;
let jobsChannel = null;
let wsConnected = false;
let channelJoined = false;
let isTearingDown = false;
let isBusy = false;
let currentActiveModel = '';
let lastError = '';
let reconnectTimer = null;
const processingJobIds = new Set();
const instanceKey = `ext_${Math.random().toString(36).slice(2, 10)}`;

async function sha256Hex(raw) {
  const clean = (raw || '').trim();
  if (!clean) return '';
  const data = new TextEncoder().encode(clean);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function normalizeBaseUrl(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

function toRealtimeEndpoint(supabaseUrl) {
  const base = normalizeBaseUrl(supabaseUrl);
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  // RealtimeClient / Phoenix Socket appends `/websocket?apikey=...&vsn=2.0.0` automatically
  return `${wsBase}/realtime/v1`;
}

async function loadStoredConfig() {
  const stored = await chrome.storage.local.get(['relayConfig']);
  const saved = stored.relayConfig || {};
  config = {
    ...DEFAULT_CONFIG,
    ...saved,
    selectors: { ...DEFAULT_SELECTORS, ...(saved.selectors || {}) },
    modelLabels: { ...DEFAULT_MODEL_LABELS, ...(saved.modelLabels || {}) },
  };
  tokenHash = await sha256Hex(config.pairingToken);
  return config;
}

async function appendJobLog(entry) {
  const stored = await chrome.storage.local.get(['relayJobLog']);
  const list = Array.isArray(stored.relayJobLog) ? stored.relayJobLog : [];
  const next = [{ ...entry, ts: Date.now() }, ...list].slice(0, MAX_JOB_LOG);
  await chrome.storage.local.set({ relayJobLog: next });
}

async function saveRuntimeStatus() {
  const status = !config.enabled
    ? 'paused'
    : !wsConnected || !channelJoined
      ? 'offline'
      : isBusy
        ? 'busy'
        : 'online';
  await chrome.storage.local.set({
    relayRuntime: {
      status,
      wsConnected,
      channelJoined,
      isBusy,
      activeModel: currentActiveModel,
      lastError,
      updatedAt: Date.now(),
    },
  });
  updateBadge(status);
}

function updateBadge(status) {
  const map = {
    online: { text: 'ON', color: '#0f766e' },
    busy: { text: '...', color: '#d97706' },
    offline: { text: 'OFF', color: '#dc2626' },
    paused: { text: '', color: '#64748b' },
  };
  const cfg = map[status] || map.paused;
  chrome.action.setBadgeText({ text: cfg.text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: cfg.color }).catch(() => {});
}

async function pushPresenceTrack() {
  if (!presenceChannel || !channelJoined || !tokenHash) return;
  try {
    await presenceChannel.track({
      role: 'extension',
      status: isBusy ? 'busy' : 'online',
      activeModel: currentActiveModel || undefined,
      updatedAt: Date.now(),
    });
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Presence track failed';
    await saveRuntimeStatus();
  }
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (!config.enabled || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectRealtime();
  }, 5000);
}

async function disconnectRealtime() {
  clearReconnectTimer();
  isTearingDown = true;
  wsConnected = false;
  channelJoined = false;

  const client = realtimeClient;
  realtimeClient = null;
  presenceChannel = null;
  jobsChannel = null;

  if (client) {
    try {
      await client.removeAllChannels();
    } catch {
      // Ignore channel cleanup errors
    }
    try {
      await client.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
  isTearingDown = false;
  await saveRuntimeStatus();
}

async function connectRealtime() {
  await loadStoredConfig();
  if (!config.enabled || !config.supabaseUrl || !config.supabaseAnonKey || !tokenHash) {
    await disconnectRealtime();
    return;
  }

  if (realtimeClient && realtimeClient.isConnected() && channelJoined) {
    await pushPresenceTrack();
    return;
  }

  await disconnectRealtime();
  lastError = '';

  try {
    const endpoint = toRealtimeEndpoint(config.supabaseUrl);
    const client = new RealtimeClient(endpoint, {
      params: { apikey: config.supabaseAnonKey },
      heartbeatIntervalMs: 25_000,
      transport: WebSocket,
    });
    client.setAuth(config.supabaseAnonKey);
    realtimeClient = client;

    client.onOpen(() => {
      if (realtimeClient !== client || isTearingDown) return;
      wsConnected = true;
      lastError = '';
      void saveRuntimeStatus();
    });

    client.onClose(() => {
      if (realtimeClient !== client || isTearingDown) return;
      wsConnected = false;
      channelJoined = false;
      void saveRuntimeStatus();
    });

    client.onError((err) => {
      if (realtimeClient !== client || isTearingDown) return;
      lastError = err instanceof Error ? err.message : 'Supabase Realtime socket error';
      void saveRuntimeStatus();
    });

    // Refresh active model label from any open Gemini tab before announcing presence
    await refreshActiveGeminiModelLabel();

    // 1. Dedicated Presence channel matching MarginMD frontend (`realtime:marginmd-relay-presence:<tokenHash>`)
    const pChan = client.channel(`marginmd-relay-presence:${tokenHash}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { enabled: true, key: instanceKey },
      },
    });
    presenceChannel = pChan;

    pChan.on('presence', { event: 'sync' }, () => {
      // Presence state synced
    });

    pChan.subscribe(async (status, err) => {
      if (realtimeClient !== client || isTearingDown) return;
      if (status === 'SUBSCRIBED') {
        wsConnected = true;
        channelJoined = true;
        lastError = '';
        await pushPresenceTrack();
        await saveRuntimeStatus();
        // Catch any queued jobs created while offline/reconnecting
        void pollQueuedJobs();
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        channelJoined = false;
        lastError =
          (err && err.message) ||
          (status === 'TIMED_OUT' ? 'Presence channel join timed out' : 'Presence channel error');
        await saveRuntimeStatus();
        scheduleReconnect();
        return;
      }
      if (status === 'CLOSED') {
        channelJoined = false;
        await saveRuntimeStatus();
      }
    });

    // 2. Separate postgres_changes channel for immediate `bridge_jobs` INSERT wakeup
    // Kept separate so Presence remains Online even if table replication is temporarily unconfigured
    const jChan = client.channel(`marginmd-relay-jobs:${tokenHash}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { enabled: false, key: '' },
      },
    });
    jobsChannel = jChan;

    jChan.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'bridge_jobs',
        filter: `pairing_token_hash=eq.${tokenHash}`,
      },
      (payload) => {
        const record = payload && payload.new;
        if (record && record.id && record.status === 'queued') {
          void handleBridgeJob(record);
        }
      }
    );

    jChan.subscribe((status, err) => {
      if (realtimeClient !== client || isTearingDown) return;
      if (status === 'CHANNEL_ERROR' && err && err.message) {
        // Non-fatal: backup REST polling on keepalive alarm will still process queued jobs
        console.warn('[MarginMD Relay] bridge_jobs postgres_changes warning:', err.message);
      }
    });
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Failed initializing Realtime client';
    await saveRuntimeStatus();
    scheduleReconnect();
  }
}

async function supabaseRest(path, options = {}) {
  const base = normalizeBaseUrl(config.supabaseUrl);
  const res = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Supabase REST ${res.status}: ${text.slice(0, 160)}`);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return res.json();
  }
  return null;
}

async function pollQueuedJobs() {
  if (!config.enabled || !config.supabaseUrl || !config.supabaseAnonKey || !tokenHash) return;
  try {
    const rows = await supabaseRest(
      `bridge_jobs?pairing_token_hash=eq.${encodeURIComponent(tokenHash)}&status=eq.queued&order=created_at.asc&limit=5`,
      { method: 'GET' }
    );
    if (Array.isArray(rows) && rows.length > 0) {
      for (const job of rows) {
        if (!isBusy) {
          await handleBridgeJob(job);
        }
      }
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'REST poll failed';
    await saveRuntimeStatus();
  }
}

async function findGeminiTab() {
  const tabs = await chrome.tabs.query({ url: ['https://gemini.google.com/*'] });
  if (!tabs || tabs.length === 0) return null;
  const active = tabs.find((t) => t.active);
  return active || tabs[0];
}

async function ensureContentScriptReady(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING_MARGINMD_RELAY' });
    if (res && res.ok) return true;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function refreshActiveGeminiModelLabel() {
  const tab = await findGeminiTab();
  if (!tab || !tab.id) {
    currentActiveModel = '';
    return '';
  }
  const ready = await ensureContentScriptReady(tab.id);
  if (!ready) return currentActiveModel;
  try {
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: 'GET_ACTIVE_MODEL',
      selectors: config.selectors,
    });
    if (res && res.activeModel) {
      currentActiveModel = res.activeModel;
    }
  } catch {
    // Ignore transient tab messaging error
  }
  return currentActiveModel;
}

async function claimJob(jobId) {
  const rows = await supabaseRest(
    `bridge_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.queued`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        status: 'running',
        updated_at: new Date().toISOString(),
      }),
    }
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function updateJob(jobId, patch) {
  await supabaseRest(`bridge_jobs?id=eq.${encodeURIComponent(jobId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...patch,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function handleBridgeJob(job) {
  if (!job || !job.id || processingJobIds.has(job.id) || isBusy) return;
  processingJobIds.add(job.id);
  isBusy = true;
  await pushPresenceTrack();
  await saveRuntimeStatus();

  try {
    const claimed = await claimJob(job.id);
    if (!claimed) {
      return;
    }

    const tab = await findGeminiTab();
    if (!tab || !tab.id) {
      const errMsg =
        'No open gemini.google.com tab found on PC. Open Gemini Web and keep the tab open.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
      return;
    }

    const ready = await ensureContentScriptReady(tab.id);
    if (!ready) {
      const errMsg = 'Could not attach relay script to the Gemini tab. Refresh the Gemini tab.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
      return;
    }

    const result = await chrome.tabs.sendMessage(tab.id, {
      type: 'EXECUTE_GEMINI_JOB',
      jobId: job.id,
      prompt: claimed.prompt,
      requestedModel: claimed.requested_model || 'tab_default',
      selectors: config.selectors,
      modelLabels: config.modelLabels,
      timeoutMs: 110_000,
    });

    if (result && result.ok && result.markdown) {
      currentActiveModel = result.resolvedModel || currentActiveModel || 'Gemini Web';
      await updateJob(job.id, {
        status: 'completed',
        response_markdown: result.markdown,
        resolved_model: currentActiveModel,
        error_message: null,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'completed',
        requestedModel: claimed.requested_model || 'tab_default',
        resolvedModel: currentActiveModel,
      });
    } else {
      const errMsg = (result && result.error) || 'Gemini Web did not return a response.';
      await updateJob(job.id, {
        status: 'failed',
        error_message: errMsg,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Unexpected relay error';
    try {
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
    } catch {
      // Ignore secondary failure
    }
    await appendJobLog({
      jobId: job.id,
      status: 'failed',
      requestedModel: job.requested_model || 'tab_default',
      error: errMsg,
    });
  } finally {
    processingJobIds.delete(job.id);
    isBusy = false;
    await pushPresenceTrack();
    await saveRuntimeStatus();
    void pollQueuedJobs();
  }
}

// Keep MV3 service worker responsive via lightweight periodic alarm (zero DB writes unless jobs are queued)
chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  void loadStoredConfig().then(async () => {
    if (!config.enabled) return;
    if (!realtimeClient || !realtimeClient.isConnected() || !channelJoined) {
      await connectRealtime();
    } else {
      await refreshActiveGeminiModelLabel();
      await pushPresenceTrack();
      await pollQueuedJobs();
    }
  });
});

chrome.runtime.onInstalled.addListener(() => {
  void connectRealtime();
});

chrome.runtime.onStartup.addListener(() => {
  void connectRealtime();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'CONFIG_UPDATED') {
    void loadStoredConfig()
      .then(async () => {
        await disconnectRealtime();
        if (config.enabled) {
          await connectRealtime();
        }
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'GET_STATUS') {
    void (async () => {
      await loadStoredConfig();
      const tab = await findGeminiTab();
      const activeModel = tab ? await refreshActiveGeminiModelLabel() : '';
      const stored = await chrome.storage.local.get(['relayJobLog', 'relayRuntime']);
      sendResponse({
        ok: true,
        config,
        hasGeminiTab: Boolean(tab),
        activeModel,
        runtime: stored.relayRuntime || {
          status: config.enabled
            ? wsConnected && channelJoined
              ? isBusy
                ? 'busy'
                : 'online'
              : 'offline'
            : 'paused',
          wsConnected,
          channelJoined,
          isBusy,
          lastError,
        },
        jobLog: stored.relayJobLog || [],
      });
    })();
    return true;
  }

  if (msg.type === 'TEST_GEMINI_TAB') {
    void (async () => {
      await loadStoredConfig();
      const tab = await findGeminiTab();
      if (!tab || !tab.id) {
        sendResponse({ ok: false, error: 'No open gemini.google.com tab found.' });
        return;
      }
      const ready = await ensureContentScriptReady(tab.id);
      if (!ready) {
        sendResponse({ ok: false, error: 'Could not reach content script. Refresh Gemini tab.' });
        return;
      }
      const res = await chrome.tabs.sendMessage(tab.id, {
        type: 'GET_ACTIVE_MODEL',
        selectors: config.selectors,
      });
      currentActiveModel = (res && res.activeModel) || '';
      await pushPresenceTrack();
      await saveRuntimeStatus();
      sendResponse({
        ok: true,
        activeModel: currentActiveModel || 'Detected (label unknown)',
        composerFound: Boolean(res && res.composerFound),
      });
    })();
    return true;
  }

  return false;
});

// Boot on service worker start
void connectRealtime();
