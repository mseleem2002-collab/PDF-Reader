/* MarginMD PC Gemini Web Relay — Manifest V3 Background Service Worker
 *
 * - Official bundled `@supabase/realtime-js` (`RealtimeClient`) outside `gemini.google.com`'s CSP.
 * - Dedicated Relay Tab Isolation: NEVER injects into unbound personal Gemini tabs. If the
 *   bound tab was closed, automatically opens a dedicated Relay tab using the active partition mode.
 * - 3 Selectable Partition Modes (synced with MarginMD Settings & editable in popup):
 *     1. `temporary` (Default): Temporary Chat for each new session or stateless job.
 *     2. `notebook`: Dedicated Gemini Notebook URL with auto-rotation every N jobs (default 5).
 *     3. `bound_rotate`: Reuses bound chat up to N jobs (default 10), then rotates.
 * - Model & Thinking Controls: popup default Model + Thinking Level + `Allow MarginMD app to override`
 *   toggle (ON by default); writes `resolved_model` & `resolved_thinking` back to `bridge_jobs`.
 * - Background-driven 1s polling loop with layered completion detection & 120s default timeout.
 */

import { searchGoogleImages } from './imageSearch.js';
import { RealtimeClient } from './vendor/realtime-js.js';

const DEFAULT_SELECTORS = {
  composer:
    'rich-textarea div[contenteditable="true"], div.ql-editor[contenteditable="true"], div[role="textbox"][contenteditable="true"], textarea[aria-label*="Enter a prompt"]',
  sendButton:
    'button[aria-label*="Send message"], button[aria-label="Send"], button.send-button, button[data-mat-icon-name="send"]',
  stopButton:
    'button[aria-label*="Stop generating"], button[aria-label*="Stop response"], button[aria-label="Stop"], mat-icon[data-mat-icon-name="stop"]',
  tempChatButton:
    'button[aria-label*="Temporary chat"], button[data-test-id*="temporary-chat"], button[aria-label*="temporary"]',
  modelPickerButton:
    'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, input-area-v2 bard-mode-switcher button, button[aria-label*="Switch model"], button[aria-label*="Choose your model"], button[aria-label*="Select model"]',
  modelOptionItem:
    '[role="menuitem"], [role="option"], [role="menuitemradio"], .mat-mdc-menu-item, .mat-mdc-option',
  activeModelLabel:
    'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, .logo-pill-label-container, [data-test-id="model-selector-label"]',
  thinkingPickerButton:
    'button[aria-label*="Thinking"], button[data-test-id*="thinking"], button[aria-label*="Reasoning"]',
  thinkingOptionItem:
    '[role="menuitem"], [role="option"], [role="menuitemradio"], [role="radio"], .mat-mdc-menu-item, .mat-mdc-option',
  activeThinkingLabel:
    'button[aria-label*="Thinking"], button[data-test-id*="thinking"], [data-test-id="thinking-level-label"]',
  responseContainer:
    'model-response .markdown-main-panel, model-response message-content .markdown, model-response .model-response-text, message-content .markdown',
};

const DEFAULT_MODEL_LABELS = {
  gemini_auto: 'Auto',
  hydrogen: 'Hydrogen',
  neon: 'Neon',
  carbon: 'Carbon',
};

const DEFAULT_THINKING_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
};

const EXTENSION_VERSION =
  (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '1.4.3';
const PRESENCE_MARKER = '__marginmd_presence__';
const IMAGE_MAX_WIDTH = 1400;
const IMAGE_QUALITY = 0.82;
const DATA_URI_SINGLE_MAX_BYTES = 260 * 1024; // <350 KiB including Base64 overhead
const DATA_URI_TOTAL_MAX_BYTES = 2400 * 1024;

const DEFAULT_CONFIG = {
  enabled: false,
  supabaseUrl: '',
  supabaseAnonKey: '',
  pairingToken: '',
  boundTabId: null,
  boundTabUrl: '',
  partitionMode: 'temporary', // 'temporary' | 'notebook' | 'bound_rotate'
  notebookUrl: '',
  notebookRotateEvery: 5,
  boundRotateEvery: 10,
  threadJobCount: 0,
  defaultModel: 'pc_default',
  defaultThinking: 'pc_default',
  allowAppOverride: true,
  timeoutSeconds: 120,
  selectors: DEFAULT_SELECTORS,
  modelLabels: DEFAULT_MODEL_LABELS,
  thinkingLabels: DEFAULT_THINKING_LABELS,
};

const GEMINI_NEW_CHAT_URL = 'https://gemini.google.com/app';
const KEEPALIVE_ALARM = 'marginmd_relay_keepalive';
const MAX_JOB_LOG = 15;

let config = { ...DEFAULT_CONFIG };
let tokenHash = '';
let realtimeClient = null;
let presenceChannel = null;
let wsConnected = false;
let channelJoined = false;
let isTearingDown = false;
let isBusy = false;
let currentActiveModel = '';
let currentActiveThinking = '';
let lastError = '';
let reconnectTimer = null;
let dbPresenceTimer = null;
let dbPresenceInFlight = null;
let lastDbPresenceWriteAt = 0;
const processingJobIds = new Set();
const completedJobIds = new Set();
const instanceKey = `ext_${Math.random().toString(36).slice(2, 10)}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function isGeminiUrl(url) {
  return typeof url === 'string' && /^https:\/\/gemini\.google\.com(\/|$)/i.test(url);
}

function toRealtimeEndpoint(supabaseUrl) {
  const base = normalizeBaseUrl(supabaseUrl);
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/realtime/v1`;
}

function normalizePartitionMode(raw, legacyChatMode) {
  if (raw === 'temporary' || raw === 'notebook' || raw === 'bound_rotate') return raw;
  if (legacyChatMode === 'new_chat') return 'temporary';
  if (legacyChatMode === 'reuse') return 'bound_rotate';
  return 'temporary';
}

async function persistConfigPatch(patch) {
  const stored = await chrome.storage.local.get(['relayConfig']);
  const merged = {
    ...DEFAULT_CONFIG,
    ...(stored.relayConfig || {}),
    ...patch,
  };
  await chrome.storage.local.set({ relayConfig: merged });
  config = {
    ...merged,
    partitionMode: normalizePartitionMode(merged.partitionMode, merged.chatMode),
    notebookRotateEvery: Math.max(1, Math.min(100, Number(merged.notebookRotateEvery) || 5)),
    boundRotateEvery: Math.max(1, Math.min(100, Number(merged.boundRotateEvery) || 10)),
    threadJobCount: Math.max(0, Number(merged.threadJobCount) || 0),
    allowAppOverride: merged.allowAppOverride !== false,
    timeoutSeconds: Math.max(30, Math.min(300, Number(merged.timeoutSeconds) || 120)),
    selectors: { ...DEFAULT_SELECTORS, ...(merged.selectors || {}) },
    modelLabels: { ...DEFAULT_MODEL_LABELS, ...(merged.modelLabels || {}) },
    thinkingLabels: { ...DEFAULT_THINKING_LABELS, ...(merged.thinkingLabels || {}) },
  };
  return config;
}

async function loadStoredConfig() {
  const stored = await chrome.storage.local.get(['relayConfig']);
  const saved = stored.relayConfig || {};
  config = {
    ...DEFAULT_CONFIG,
    ...saved,
    partitionMode: normalizePartitionMode(saved.partitionMode, saved.chatMode),
    notebookRotateEvery: Math.max(1, Math.min(100, Number(saved.notebookRotateEvery) || 5)),
    boundRotateEvery: Math.max(1, Math.min(100, Number(saved.boundRotateEvery) || 10)),
    threadJobCount: Math.max(0, Number(saved.threadJobCount) || 0),
    allowAppOverride: saved.allowAppOverride !== false,
    timeoutSeconds: Math.max(30, Math.min(300, Number(saved.timeoutSeconds) || 120)),
    selectors: { ...DEFAULT_SELECTORS, ...(saved.selectors || {}) },
    modelLabels: { ...DEFAULT_MODEL_LABELS, ...(saved.modelLabels || {}) },
    thinkingLabels: { ...DEFAULT_THINKING_LABELS, ...(saved.thinkingLabels || {}) },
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

function getLiveStatus() {
  return !config.enabled
    ? 'paused'
    : !wsConnected || !channelJoined
      ? 'offline'
      : isBusy
        ? 'busy'
        : 'online';
}

async function saveRuntimeStatus() {
  const status = getLiveStatus();
  await chrome.storage.local.set({
    relayRuntime: {
      status,
      wsConnected,
      channelJoined,
      isBusy,
      activeModel: currentActiveModel,
      activeThinking: currentActiveThinking,
      boundTabId: config.boundTabId,
      boundTabUrl: config.boundTabUrl,
      partitionMode: config.partitionMode,
      threadJobCount: config.threadJobCount,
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

function stopDbPresenceTimer() {
  if (dbPresenceTimer) {
    clearInterval(dbPresenceTimer);
    dbPresenceTimer = null;
  }
}

function startDbPresenceTimer() {
  stopDbPresenceTimer();
  dbPresenceTimer = setInterval(() => {
    if (!config.enabled || !tokenHash) return;
    void upsertDbPresence(false);
  }, 20_000);
}

async function upsertDbPresence(force = false) {
  if (!config.enabled || !config.supabaseUrl || !config.supabaseAnonKey || !tokenHash) return;
  const now = Date.now();
  if (!force && now - lastDbPresenceWriteAt < 5000) return;

  if (dbPresenceInFlight) {
    if (!force) return dbPresenceInFlight;
    try {
      await dbPresenceInFlight;
    } catch {
      // Ignore prior error
    }
  }

  const run = (async () => {
    const payload = {
      role: 'extension',
      instanceKey,
      version: EXTENSION_VERSION,
      status: isBusy ? 'busy' : 'online',
      activeModel: currentActiveModel || undefined,
      updatedAt: Date.now(),
    };
    const body = {
      status: 'cancelled',
      response_markdown: JSON.stringify(payload),
      updated_at: new Date().toISOString(),
    };
    const filter = `bridge_jobs?pairing_token_hash=eq.${encodeURIComponent(tokenHash)}&prompt=eq.${encodeURIComponent(PRESENCE_MARKER)}`;
    try {
      const updated = await supabaseRest(filter, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(body),
      });
      if (Array.isArray(updated) && updated.length > 0) {
        lastDbPresenceWriteAt = Date.now();
        return;
      }
      await supabaseRest('bridge_jobs', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          ...body,
          pairing_token_hash: tokenHash,
          prompt: PRESENCE_MARKER,
        }),
      });
      lastDbPresenceWriteAt = Date.now();
    } catch {
      // Best-effort DB presence fallback; Realtime presence remains primary
    }
  })();

  dbPresenceInFlight = run;
  try {
    await run;
  } finally {
    if (dbPresenceInFlight === run) {
      dbPresenceInFlight = null;
    }
  }
}

async function clearDbPresence() {
  if (!config.supabaseUrl || !config.supabaseAnonKey || !tokenHash) return;
  try {
    const filter = `bridge_jobs?pairing_token_hash=eq.${encodeURIComponent(tokenHash)}&prompt=eq.${encodeURIComponent(PRESENCE_MARKER)}`;
    await supabaseRest(filter, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  } catch {
    // Best-effort cleanup
  }
}

async function pushPresenceTrack(forceDb = false) {
  if (!tokenHash) return;
  if (presenceChannel && channelJoined) {
    try {
      await presenceChannel.track({
        role: 'extension',
        instanceKey,
        version: EXTENSION_VERSION,
        status: isBusy ? 'busy' : 'online',
        activeModel: currentActiveModel || undefined,
        activeThinking: currentActiveThinking || undefined,
        partitionMode: config.partitionMode,
        updatedAt: Date.now(),
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Presence track failed';
      await saveRuntimeStatus();
    }
  }
  if (config.enabled) {
    void upsertDbPresence(forceDb);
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

async function disconnectRealtime({ clearRemotePresence = false } = {}) {
  clearReconnectTimer();
  stopDbPresenceTimer();
  isTearingDown = true;
  wsConnected = false;
  channelJoined = false;

  if (clearRemotePresence) {
    void clearDbPresence();
  }

  const client = realtimeClient;
  realtimeClient = null;
  presenceChannel = null;

  if (client) {
    try {
      await client.removeAllChannels();
    } catch {
      // Ignore cleanup errors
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
    await disconnectRealtime({ clearRemotePresence: !config.enabled });
    return;
  }

  if (realtimeClient && realtimeClient.isConnected() && channelJoined) {
    void pushPresenceTrack(true);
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

    client.onHeartbeat((hbStatus) => {
      if (realtimeClient !== client || isTearingDown) return;
      if (hbStatus === 'ok') {
        wsConnected = true;
        void upsertDbPresence(false);
      } else if (hbStatus === 'disconnected' || hbStatus === 'timeout') {
        wsConnected = false;
        channelJoined = false;
        lastError =
          hbStatus === 'timeout' ? 'Realtime heartbeat timed out' : 'Realtime disconnected';
        void saveRuntimeStatus();
        scheduleReconnect();
      }
    });

    await refreshActiveGeminiModelLabel();

    // 1. Dedicated Presence + Config Sync channel (`realtime:marginmd-relay-presence:<tokenHash>`)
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

    // Live sync of Partition Mode / Notebook URL / Rotation Interval from MarginMD Settings
    pChan.on('broadcast', { event: 'relay_config_sync' }, ({ payload }) => {
      if (!payload || !config.allowAppOverride) return;
      const patch = {};
      if (
        payload.partitionMode === 'temporary' ||
        payload.partitionMode === 'notebook' ||
        payload.partitionMode === 'bound_rotate'
      ) {
        patch.partitionMode = payload.partitionMode;
      }
      if (typeof payload.notebookUrl === 'string') {
        patch.notebookUrl = payload.notebookUrl.trim();
      }
      if (typeof payload.notebookRotateEvery === 'number') {
        patch.notebookRotateEvery = Math.max(1, Math.min(100, Math.round(payload.notebookRotateEvery)));
      }
      if (typeof payload.boundRotateEvery === 'number') {
        patch.boundRotateEvery = Math.max(1, Math.min(100, Math.round(payload.boundRotateEvery)));
      }
      if (Object.keys(patch).length > 0) {
        void persistConfigPatch(patch).then(() => saveRuntimeStatus());
      }
    });

    pChan.subscribe(async (status, err) => {
      if (realtimeClient !== client || isTearingDown) return;
      if (status === 'SUBSCRIBED') {
        wsConnected = true;
        channelJoined = true;
        lastError = '';
        startDbPresenceTimer();
        await saveRuntimeStatus();
        void pushPresenceTrack(true);
        void pollQueuedJobs();
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        wsConnected = client.isConnected();
        channelJoined = false;
        lastError =
          (err && err.message) ||
          (status === 'TIMED_OUT' ? 'Presence channel join timed out' : 'Presence channel error');
        await saveRuntimeStatus();
        scheduleReconnect();
        return;
      }
      if (status === 'CLOSED') {
        wsConnected = client.isConnected();
        channelJoined = false;
        await saveRuntimeStatus();
      }
    });

    // 2. Dedicated postgres_changes channel for immediate `bridge_jobs` INSERT wakeup
    const jChan = client.channel(`marginmd-relay-jobs:${tokenHash}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { enabled: false, key: '' },
      },
    });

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
        if (
          record &&
          record.id &&
          record.status === 'queued' &&
          record.prompt !== PRESENCE_MARKER
        ) {
          void handleBridgeJob(record);
        }
      }
    );

    jChan.subscribe((status, err) => {
      if (realtimeClient !== client || isTearingDown) return;
      if (status === 'CHANNEL_ERROR' && err && err.message) {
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

// ---- Dedicated Relay Tab Isolation & Partition Modes ----

function getStartUrlForPartitionMode() {
  if (config.partitionMode === 'notebook' && isGeminiUrl(config.notebookUrl)) {
    return config.notebookUrl.trim();
  }
  if (config.partitionMode === 'bound_rotate' && isGeminiUrl(config.boundTabUrl)) {
    return config.boundTabUrl;
  }
  return GEMINI_NEW_CHAT_URL;
}

async function getBoundRelayTab() {
  if (typeof config.boundTabId === 'number') {
    try {
      const tab = await chrome.tabs.get(config.boundTabId);
      if (tab && tab.id && isGeminiUrl(tab.url)) {
        return tab;
      }
    } catch {
      // Bound tab was closed
    }
  }
  return null;
}

async function waitForTabLoadComplete(tabId, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t && t.status === 'complete') return t;
    } catch {
      return null;
    }
    await sleep(300);
  }
  return null;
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
      await sleep(250);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function waitForComposerReady(tabId, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await ensureContentScriptReady(tabId);
    if (ready) {
      try {
        const res = await chrome.tabs.sendMessage(tabId, {
          type: 'GET_ACTIVE_MODEL',
          selectors: config.selectors,
        });
        if (res && res.composerFound) return true;
      } catch {
        // Retry until ready
      }
    }
    await sleep(400);
  }
  return false;
}

/**
 * Returns the bound dedicated Relay tab, or automatically opens a brand-new dedicated Relay tab
 * using the active partition mode if the bound tab was closed — NEVER touches unbound personal tabs.
 */
async function ensureDedicatedRelayTabForJob() {
  let tab = await getBoundRelayTab();
  let freshlyOpened = false;

  if (!tab || !tab.id) {
    const targetUrl = getStartUrlForPartitionMode();
    const created = await chrome.tabs.create({ url: targetUrl, active: false });
    await persistConfigPatch({
      boundTabId: created.id ?? null,
      boundTabUrl: created.url || targetUrl,
      threadJobCount: 0,
    });
    tab = created;
    freshlyOpened = true;
    await waitForTabLoadComplete(tab.id, 15_000);
    await waitForComposerReady(tab.id, 15_000);
  }

  // Apply active Partition Mode rotation rules inside the dedicated Relay tab
  if (config.partitionMode === 'temporary') {
    // Fresh Temporary Chat per job: always navigate to /app if not freshly opened
    if (!freshlyOpened) {
      await chrome.tabs.update(tab.id, { url: GEMINI_NEW_CHAT_URL });
      await waitForTabLoadComplete(tab.id, 15_000);
      await waitForComposerReady(tab.id, 15_000);
    }
    return { tab, useTemporaryChat: true };
  }

  if (config.partitionMode === 'notebook') {
    const notebookBase = isGeminiUrl(config.notebookUrl)
      ? config.notebookUrl.trim()
      : GEMINI_NEW_CHAT_URL;
    const needsRotate =
      !freshlyOpened &&
      (config.threadJobCount >= config.notebookRotateEvery ||
        (config.threadJobCount === 0 && tab.url !== notebookBase));
    if (needsRotate) {
      await chrome.tabs.update(tab.id, { url: notebookBase });
      await persistConfigPatch({ threadJobCount: 0 });
      await waitForTabLoadComplete(tab.id, 15_000);
      await waitForComposerReady(tab.id, 15_000);
    }
    return { tab, useTemporaryChat: false };
  }

  // `bound_rotate` fallback: reuse bound chat for up to N jobs, then rotate to fresh chat
  if (!freshlyOpened && config.threadJobCount >= config.boundRotateEvery) {
    await chrome.tabs.update(tab.id, { url: GEMINI_NEW_CHAT_URL });
    await persistConfigPatch({ threadJobCount: 0 });
    await waitForTabLoadComplete(tab.id, 15_000);
    await waitForComposerReady(tab.id, 15_000);
  }

  return { tab, useTemporaryChat: false };
}

// v2 jobs carry optional JSON in the existing routing_mode text column. Keep
// prompt plain so a v1 worker can still execute a single-turn request.
function readRelaySession(job) {
  if (!job.routing_mode?.startsWith('{')) return null;
  try {
    const data = JSON.parse(job.routing_mode);
    if (data.protocol === 2 && data.task === 'image_search') return data;
    data.assistantMessageId ??= data.replyMessageId;
    data.expectedParentRelayJobId ??= data.expectedJobId;
    if (data.protocol !== 2 || !data.threadKey || !data.assistantMessageId ||
        !['reuse_active', 'fresh_per_turn'].includes(data.sessionMode)) return null;
    return data;
  } catch {
    return null;
  }
}

async function getActiveSession() {
  const { relaySession } = await chrome.storage.session.get('relaySession');
  return relaySession ?? null;
}

async function setActiveSession(next) {
  if (next) await chrome.storage.session.set({ relaySession: next });
  else await chrome.storage.session.remove('relaySession');
}

async function openFreshSession(chatMode) {
  const url = chatMode === 'notebook' && isGeminiUrl(config.notebookUrl)
    ? config.notebookUrl.trim() : GEMINI_NEW_CHAT_URL;
  const bound = await getBoundRelayTab();
  // Never reopen boundTabUrl here. It can point to another thread's conversation.
  const tab = bound
    ? await chrome.tabs.update(bound.id, { url })
    : await chrome.tabs.create({ url, active: false });
  await persistConfigPatch({ boundTabId: tab.id, boundTabUrl: url, threadJobCount: 0 });
  await waitForTabLoadComplete(tab.id);
  if (!await waitForComposerReady(tab.id)) throw new Error('New Gemini chat did not load.');
  return { tab, useTemporaryChat: chatMode === 'temporary' };
}

function liveFollowUp(request, previous, fallback) {
  if (!request.followUp?.trim() || !request.studyLens) return fallback;
  const flag = (enabled) => enabled ? 'ON' : 'OFF';
  const state = `[Study Lens: ${request.studyLens} · Brief: ${flag(request.briefMode)} · Web Search: ${flag(request.useWebSearch)}]`;
  const change = previous.studyLens && previous.studyLens !== request.studyLens
    ? `Study mode changed from ${previous.studyLens} to ${request.studyLens}. Apply the new lens from now on.`
    : '';
  return [state, change, request.followUp].filter(Boolean).join('\n');
}

async function checkSession(job, request, previous) {
  if (!previous) return { reason: 'no_saved_session' };
  if (previous.threadKey !== request.threadKey || previous.tokenHash !== job.pairing_token_hash) {
    return { reason: 'thread_changed' };
  }
  if (request.previousWasRelay === false) return { reason: 'provider_switched' };
  if (request.isUpgrade && (!request.isLatest || request.upgradeBehavior !== 'in_place')) {
    return { reason: 'stateless_mode' };
  }
  const { expectedParentMessageId, expectedParentRelayJobId } = request;
  if (!expectedParentMessageId && !expectedParentRelayJobId) return { reason: 'missing_metadata' };
  const sameMessage = expectedParentMessageId && previous.lastMessageId === expectedParentMessageId;
  const sameJob = expectedParentRelayJobId &&
    (previous.lastRelayJobId ?? previous.jobId) === expectedParentRelayJobId;
  if (!sameMessage && !sameJob) return { reason: 'id_mismatch' };

  const limit = previous.chatMode === 'notebook' ? config.notebookRotateEvery
    : previous.chatMode === 'bound_rotate' ? config.boundRotateEvery : 10;
  if (previous.turnCount >= Math.min(10, limit || 10)) return { reason: 'turn_cap' };
  const tab = await chrome.tabs.get(previous.tabId).catch(() => null);
  if (!tab || !isGeminiUrl(tab.url)) return { reason: 'tab_missing' };
  // Temporary Chat has no stable URL or content-script lifetime.
  if (tab.status === 'loading') await waitForTabLoadComplete(tab.id);
  if (await ensureContentScriptReady(tab.id)) {
    for (let n = 0; n < 6; n++) {
      const check = await chrome.tabs.sendMessage(tab.id, {
        type: 'CHECK_RELAY_SESSION', selectors: config.selectors,
      }).catch(() => null);
      if (check?.ok) return { tab, reason: 'reused' };
      await sleep(200);
    }
  }
  return { reason: 'no_dom_turns' };
}

async function prepareRelaySession(job, request) {
  const previous = await getActiveSession();
  // Interrupted sends must not leave a reusable receipt for a changed conversation.
  await setActiveSession(null);
  if (!request) return {
    ...await ensureDedicatedRelayTabForJob(), prompt: job.prompt,
    sessionAction: 'handoff_new_chat', sessionReason: 'missing_metadata',
  };
  if (request.sessionMode === 'fresh_per_turn') {
    return {
      ...await openFreshSession('temporary'), prompt: job.prompt,
      sessionAction: 'fresh_stateless', sessionReason: 'stateless_mode',
      turnCount: 1, chatMode: 'temporary',
    };
  }

  const partition = config.allowAppOverride && ['temporary', 'notebook', 'bound_rotate'].includes(request.chatMode)
    ? request.chatMode : config.partitionMode;
  const { tab, reason } = await checkSession(job, request, previous);
  if (tab) {
    return {
      tab, useTemporaryChat: false, partition, chatMode: previous.chatMode,
      turnCount: previous.turnCount + 1, sessionReason: reason,
      sessionAction: request.isUpgrade ? 'upgraded_in_place' : 'reused',
      prompt: request.isUpgrade
        ? `Re-answer the previous question from scratch. Check the draft above for gaps and errors and correct them independently.\n\n${job.prompt}`
        : liveFollowUp(request, previous, job.prompt),
    };
  }

  const chatMode = request.isUpgrade ? 'temporary' : partition;
  const transcript = String(request.handoffTranscript || '').slice(-12000).trim();
  return {
    ...await openFreshSession(chatMode), partition, chatMode, turnCount: 1,
    sessionAction: 'handoff_new_chat', sessionReason: reason,
    prompt: transcript
      ? `Prior MarginMD conversation (background only):\n${transcript}\n\nCurrent request:\n${job.prompt}`
      : job.prompt,
  };
}

async function promoteRelaySession(job, request, plan) {
  if (!request) return;
  await setActiveSession({
    studyLens: request.studyLens, threadKey: request.threadKey,
    lastMessageId: request.assistantMessageId, lastRelayJobId: job.id,
    turnCount: plan.turnCount, chatMode: plan.chatMode,
    tabId: plan.tab.id, windowId: plan.tab.windowId, tokenHash: job.pairing_token_hash,
  });
}

async function openOrBindDedicatedRelayTab() {
  const existing = await getBoundRelayTab();
  if (existing && existing.id) {
    try {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId) {
        await chrome.windows?.update?.(existing.windowId, { focused: true }).catch(() => {});
      }
    } catch {
      // Ignore focus error
    }
    await refreshActiveGeminiModelLabel();
    void pushPresenceTrack();
    await saveRuntimeStatus();
    return existing;
  }

  const targetUrl = getStartUrlForPartitionMode();
  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  await persistConfigPatch({
    boundTabId: created.id ?? null,
    boundTabUrl: created.url || targetUrl,
    threadJobCount: 0,
  });
  await saveRuntimeStatus();
  return created;
}

async function bindCurrentActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const active = tabs && tabs[0];
  if (!active || !active.id || !isGeminiUrl(active.url)) {
    return {
      ok: false,
      error: 'Active tab is not on gemini.google.com. Open Gemini or click "Open / Bind Relay Tab".',
    };
  }
  await setActiveSession(null);
  await persistConfigPatch({
    boundTabId: active.id,
    boundTabUrl: active.url || GEMINI_NEW_CHAT_URL,
    threadJobCount: 0,
  });
  await refreshActiveGeminiModelLabel();
  void pushPresenceTrack();
  await saveRuntimeStatus();
  return { ok: true, tab: active };
}

async function unbindRelayTab() {
  await setActiveSession(null);
  await persistConfigPatch({ boundTabId: null, boundTabUrl: '', threadJobCount: 0 });
  currentActiveModel = '';
  currentActiveThinking = '';
  void pushPresenceTrack();
  await saveRuntimeStatus();
}

async function refreshActiveGeminiModelLabel() {
  const tab = await getBoundRelayTab();
  if (!tab || !tab.id) {
    currentActiveModel = '';
    currentActiveThinking = '';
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
    if (res && typeof res.activeThinking === 'string') {
      currentActiveThinking = res.activeThinking;
    }
  } catch {
    // Ignore transient tab messaging error
  }
  return currentActiveModel;
}

function normalizeStoredModelChoice(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean || clean === 'pc_default' || clean === 'extension_default' || clean === 'tab_default') {
    return 'pc_default';
  }
  if (
    clean === 'gemini_auto' ||
    clean === 'auto' ||
    clean === 'gemini-auto' ||
    clean === 'gemini 4 auto' ||
    clean === 'auto_smart'
  ) {
    return 'gemini_auto';
  }
  if (
    clean === 'hydrogen' ||
    clean === 'gemini 4 hydrogen' ||
    clean === 'gemini-4-hydrogen' ||
    clean === 'gemini-hydrogen' ||
    clean === 'fast' ||
    clean === 'flash'
  ) {
    return 'hydrogen';
  }
  if (
    clean === 'neon' ||
    clean === 'gemini 4 neon' ||
    clean === 'gemini-4-neon' ||
    clean === 'gemini-neon' ||
    clean === 'thinking'
  ) {
    return 'neon';
  }
  if (
    clean === 'carbon' ||
    clean === 'gemini 4 carbon' ||
    clean === 'gemini-4-carbon' ||
    clean === 'gemini-carbon' ||
    clean === 'pro'
  ) {
    return 'carbon';
  }
  return 'pc_default';
}

function normalizeStoredThinkingChoice(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (
    !clean ||
    clean === 'pc_default' ||
    clean === 'extension_default' ||
    clean === 'tab_default' ||
    clean === 'auto' ||
    clean === 'managed_by_gemini'
  ) {
    return null;
  }
  if (clean === 'low' || clean === 'minimal') return 'low';
  if (clean === 'medium') return 'medium';
  if (clean === 'high') return 'high';
  if (clean === 'xhigh' || clean === 'x-high' || clean === 'extra high') return 'xhigh';
  return null;
}

function resolveEffectiveJobModelAndThinking(claimed) {
  const extDefaultModel = normalizeStoredModelChoice(config.defaultModel);
  const extDefaultThinking = normalizeStoredThinkingChoice(config.defaultThinking);

  if (!config.allowAppOverride) {
    return {
      requestedModel: extDefaultModel,
      requestedThinking:
        extDefaultModel === 'gemini_auto' || extDefaultModel === 'pc_default'
          ? null
          : extDefaultThinking,
    };
  }

  const rawJobModel = String(claimed.requested_model || '').trim().toLowerCase();
  const rawJobThinking = claimed.requested_thinking
    ? String(claimed.requested_thinking).trim().toLowerCase()
    : '';

  // pc_default / extension_default / tab_default leaves the PC tab's active model untouched
  if (
    !rawJobModel ||
    rawJobModel === 'pc_default' ||
    rawJobModel === 'extension_default' ||
    rawJobModel === 'tab_default'
  ) {
    return {
      requestedModel: 'pc_default',
      requestedThinking: null,
    };
  }

  const requestedModel = normalizeStoredModelChoice(rawJobModel);

  // Strict rule: When Auto (`gemini_auto`) or PC default is requested, NEVER touch thinking control
  if (requestedModel === 'gemini_auto' || requestedModel === 'pc_default') {
    return {
      requestedModel,
      requestedThinking: null,
    };
  }

  const requestedThinking = normalizeStoredThinkingChoice(rawJobThinking);
  return { requestedModel, requestedThinking };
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

async function touchRunningJobHeartbeat(jobId) {
  if (!jobId) return;
  try {
    await supabaseRest(
      `bridge_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.running`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          updated_at: new Date().toISOString(),
        }),
      }
    );
  } catch {
    // Best-effort activity heartbeat
  }
}

async function isJobCancelledRemotely(jobId) {
  try {
    const rows = await supabaseRest(
      `bridge_jobs?id=eq.${encodeURIComponent(jobId)}&select=status`,
      { method: 'GET' }
    );
    return Array.isArray(rows) && rows[0] && rows[0].status === 'cancelled';
  } catch {
    return false;
  }
}

const OPTIONAL_DIAGNOSTIC_COLUMNS = [
  'routing_mode',
  'actual_model',
  'actual_thinking',
  'error_code',
  'error_detail',
  'resolved_thinking',
];

async function updateJob(jobId, patch) {
  const body = {
    ...patch,
    updated_at: new Date().toISOString(),
  };
  try {
    await supabaseRest(`bridge_jobs?id=eq.${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  } catch (err) {
    // Graceful fallback if user hasn't yet run the incremental diagnostic columns migration
    if (
      err instanceof Error &&
      /column|schema cache|actual_model|actual_thinking|error_code|error_detail|resolved_thinking/i.test(
        err.message
      )
    ) {
      const legacyBody = { ...body };
      for (const col of OPTIONAL_DIAGNOSTIC_COLUMNS) {
        delete legacyBody[col];
      }
      await supabaseRest(`bridge_jobs?id=eq.${encodeURIComponent(jobId)}`, {
        method: 'PATCH',
        body: JSON.stringify(legacyBody),
      });
      return;
    }
    throw err;
  }
}

// ---- Inline Image Compression (OffscreenCanvas) & Data-URI Embedding ----

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

async function compressBlobInWorker(rawBlob, maxWidth = IMAGE_MAX_WIDTH, quality = IMAGE_QUALITY) {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    const buf = await rawBlob.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      mimeType: rawBlob.type || 'image/jpeg',
    };
  }

  const bitmap = await createImageBitmap(rawBlob);
  try {
    const srcW = bitmap.width || 0;
    const srcH = bitmap.height || 0;
    if (!srcW || !srcH) return null;

    const scale = Math.min(1, maxWidth / Math.max(srcW, srcH));
    if (scale === 1 && rawBlob.size <= DATA_URI_SINGLE_MAX_BYTES &&
        /^image\/(png|webp|jpe?g|gif)$/i.test(rawBlob.type)) {
      return { bytes: new Uint8Array(await rawBlob.arrayBuffer()), mimeType: rawBlob.type };
    }
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    let outBlob = null;
    let mimeType = 'image/webp';
    try {
      outBlob = await canvas.convertToBlob({ type: 'image/webp', quality });
    } catch {
      outBlob = null;
    }
    if (!outBlob || outBlob.size === 0) {
      mimeType = 'image/jpeg';
      outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    }
    if (!outBlob || outBlob.size === 0) return null;

    const buf = await outBlob.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      mimeType: outBlob.type || mimeType,
    };
  } finally {
    bitmap.close();
  }
}

async function compressBlobToTargetSize(rawBlob, maxBytes = DATA_URI_SINGLE_MAX_BYTES) {
  const attempts = [
    { maxWidth: IMAGE_MAX_WIDTH, quality: IMAGE_QUALITY },
    { maxWidth: IMAGE_MAX_WIDTH, quality: 0.72 },
    { maxWidth: IMAGE_MAX_WIDTH, quality: 0.6 },
    { maxWidth: 1000, quality: 0.72 },
    { maxWidth: 1000, quality: 0.6 },
    { maxWidth: 1000, quality: 0.5 },
    { maxWidth: 600, quality: 0.65 },
    { maxWidth: 480, quality: 0.55 },
    { maxWidth: 360, quality: 0.5 },
  ];
  let best = null;
  for (const step of attempts) {
    const res = await compressBlobInWorker(rawBlob, step.maxWidth, step.quality);
    if (!res || !res.bytes || res.bytes.byteLength === 0) continue;
    if (!best || res.bytes.byteLength < best.bytes.byteLength) {
      best = res;
    }
    if (res.bytes.byteLength <= maxBytes) {
      return res;
    }
  }
  return best;
}

function canonicalImageUrl(src) {
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

async function fetchImageUrlCompressed(src) {
  const url = canonicalImageUrl(src);
  if (!url) return { error: 'Invalid or non-HTTPS image URL' };
  const host = new URL(url).hostname;
  const gated = /(^|\.)(googleusercontent\.com|ggpht\.com|usercontent\.google\.com|google\.com)$/i.test(host);
  let lastReason = 'Image fetch failed';
  for (const credentials of gated ? ['include', 'omit'] : ['omit', 'include']) {
    const signal = AbortSignal.timeout(15_000);
    try {
      const res = await fetch(url, { credentials, signal });
      if (!res.ok) {
        lastReason = `HTTP ${res.status} (${credentials})`;
        continue;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) {
        lastReason = `Unexpected content-type ${ct.split(';')[0]}`;
        continue;
      }
      if (Number(res.headers.get('content-length')) > 32 * 1024 * 1024) {
        lastReason = 'Image exceeded 32 MB limit';
        continue;
      }
      const blob = await res.blob();
      if (!blob.size || blob.size > 32 * 1024 * 1024) {
        lastReason = blob.size ? 'Image blob exceeded 32 MB limit' : 'Empty image response';
        continue;
      }
      const compressed = await compressBlobToTargetSize(blob);
      if (compressed && compressed.bytes && compressed.bytes.byteLength > 0) {
        return compressed;
      }
      lastReason = 'Image decode/compression returned empty payload';
    } catch (err) {
      lastReason = err instanceof Error ? err.message : 'Fetch error';
    }
  }
  console.warn('[MarginMD Relay] Background image fetch failed:', { url, reason: lastReason });
  return { error: lastReason };
}

async function uploadRelayImageToSupabase({ bytes, mimeType, jobId, index }) {
  if (!config.supabaseUrl || !config.supabaseAnonKey || !bytes || !bytes.byteLength) {
    return { error: 'Supabase not configured' };
  }
  const normMime = String(mimeType || '').toLowerCase();
  if (!/^image\/(webp|jpeg|png)$/.test(normMime)) {
    return { error: `Unsupported storage mimeType ${normMime}` };
  }
  if (bytes.byteLength > 2 * 1024 * 1024) {
    return { error: 'Image exceeds 2 MB bucket limit' };
  }
  const ext = normMime === 'image/png' ? 'png' : normMime === 'image/jpeg' ? 'jpg' : 'webp';
  const prefix = (tokenHash || 'relay').slice(0, 16);
  const safeJob = String(jobId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'job';
  const rand = Math.random().toString(36).slice(2, 8);
  const storagePath = `${prefix}/${safeJob}/img_${index}_${rand}.${ext}`;
  const base = normalizeBaseUrl(config.supabaseUrl);

  try {
    const res = await fetch(`${base}/storage/v1/object/relay-images/${storagePath}`, {
      method: 'POST',
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${config.supabaseAnonKey}`,
        'Content-Type': normMime,
        'x-upsert': 'true',
      },
      body: bytes,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { error: `Storage HTTP ${res.status}${txt ? `: ${txt.slice(0, 80)}` : ''}` };
    }
    return { publicUrl: `${base}/storage/v1/object/public/relay-images/${storagePath}` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Storage upload failed' };
  }
}

async function prepareInlineImage(entry) {
  if (!entry.base64 || !/^image\/(?:png|jpe?g|gif|webp|svg\+xml)$/i.test(entry.mimeType)) return null;
  const rawBytes = base64ToUint8Array(entry.base64);
  if (entry.base64.length <= DATA_URI_SINGLE_MAX_BYTES * 4 / 3) {
    return { mimeType: entry.mimeType, base64: entry.base64, bytes: rawBytes };
  }
  const blob = new Blob([rawBytes], { type: entry.mimeType });
  const result = await compressBlobToTargetSize(blob);
  if (!result || !result.bytes || result.bytes.byteLength === 0) return null;
  return {
    mimeType: result.mimeType,
    base64: uint8ArrayToBase64(result.bytes),
    bytes: result.bytes,
  };
}

async function processAndEmbedResponseImages({ markdown, images, jobId, imageDiagnostics }) {
  const urls = new Set();
  const hashes = new Set();
  let used = 0;
  let embeddedCount = 0;
  const warnings = [];
  let output = markdown || '';

  for (const img of images || []) {
    const token = `__MARGINMD_IMG_${img.index}__`;
    const alt = (img.alt || 'Gemini visual').replace(/[\r\n[\]\\|]+/g, ' ').trim();
    const placeholder = `![${alt}](${token})`;
    const src = canonicalImageUrl(img.src);
    let duplicate = img.duplicate || (src && urls.has(src));
    if (src) urls.add(src);

    let resolvedUrl = '';
    let itemFailure = img.captureError || '';

    if (!duplicate) {
      try {
        let prepared = await prepareInlineImage(img);
        // Last-chance rescue: if content script failed to extract bytes, fetch via background worker now
        if (!prepared && src) {
          const rescued = await fetchImageUrlCompressed(src);
          if (rescued && rescued.bytes && rescued.bytes.byteLength > 0) {
            prepared = {
              mimeType: rescued.mimeType,
              base64: uint8ArrayToBase64(rescued.bytes),
              bytes: rescued.bytes,
            };
            itemFailure = '';
          } else if (rescued && rescued.error) {
            itemFailure = rescued.error;
          }
        }

        if (prepared) {
          const hash = await sha256Hex(prepared.base64);
          duplicate = hashes.has(hash);
          if (!duplicate) {
            hashes.add(hash);
            // 1. Prefer uploading to Supabase `relay-images` bucket for crisp, lightweight sync
            const uploaded = await uploadRelayImageToSupabase({
              bytes: prepared.bytes,
              mimeType: prepared.mimeType,
              jobId,
              index: img.index,
            });
            if (uploaded.publicUrl) {
              resolvedUrl = uploaded.publicUrl;
              embeddedCount += 1;
            } else if (
              prepared.bytes.byteLength <= DATA_URI_SINGLE_MAX_BYTES &&
              used + prepared.base64.length <= DATA_URI_TOTAL_MAX_BYTES
            ) {
              // 2. Fallback to compressed inline data URI if `relay-images` upload is unavailable
              resolvedUrl = `data:${prepared.mimeType};base64,${prepared.base64}`;
              used += prepared.base64.length;
              embeddedCount += 1;
            } else {
              itemFailure = uploaded.error || 'Image exceeded inline data-URI size budget';
            }
          }
        } else if (!itemFailure) {
          itemFailure = 'Empty image payload';
        }
      } catch (err) {
        itemFailure = err instanceof Error ? err.message : 'Image processing error';
      }
    }

    if (!duplicate && !resolvedUrl) {
      const reason = itemFailure || 'Image extraction/upload failed';
      warnings.push(reason);
      console.warn('[MarginMD Relay] Image embed failed:', { jobId, alt, src, reason });
    }

    const replacement = duplicate
      ? ''
      : resolvedUrl
        ? `![${alt}](${resolvedUrl})`
        : `*[Image capture warning: ${itemFailure || 'image could not be extracted'}]*`;

    if (output.includes(placeholder)) output = output.split(placeholder).join(replacement);
    else if (output.includes(token)) output = output.split(token).join(duplicate ? '' : resolvedUrl);
    else if (replacement) output += `\n\n${replacement}`;
  }

  const hasFencedVisual = /```(?:mermaid|svg)\b/i.test(output);
  if (imageDiagnostics?.imageExpected && embeddedCount === 0 && !hasFencedVisual) {
    const diagReasons = [
      ...warnings,
      ...(Array.isArray(imageDiagnostics.failureReasons) ? imageDiagnostics.failureReasons : []),
    ].filter(Boolean);
    const uniqueReason =
      Array.from(new Set(diagReasons)).slice(0, 2).join('; ') ||
      'Gemini indicated an image was ready, but no rendered image (>=120px) was captured within 20s';
    console.warn('[MarginMD Relay] Expected generated image missing from final reply:', {
      jobId,
      imageDiagnostics,
      warnings,
    });
    if (!output.includes('[Image capture warning:')) {
      output = `${output.trim()}\n\n[Image capture warning: ${uniqueReason}]`.trim();
    }
  }

  return output.trim();
}

async function waitForGeminiCompletion({
  tabId,
  jobId,
  initialCount,
  prevLastTextHash,
  timeoutMs,
  lockedSendTimeModel = '',
  lockedSendTimeThinking = null,
  expectsImage = false,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshotHash = '';
  let lastChangeAt = 0;
  let actionButtonsSince = 0;
  let pendingImageSince = 0;
  let pollTicks = 0;
  const hasLockedModel = Boolean(lockedSendTimeModel);
  const authoritativeModel = lockedSendTimeModel || currentActiveModel || '';
  const authoritativeThinking = hasLockedModel
    ? lockedSendTimeThinking
    : currentActiveThinking || null;

  const IMAGE_LOAD_MAX_WAIT_MS = 20_000;
  const VISUAL_SETTLE_AFTER_TEXT_MS = 1200;

  while (Date.now() < deadline) {
    await sleep(350);
    pollTicks += 1;

    if (pollTicks % 14 === 0) {
      if (await isJobCancelledRemotely(jobId)) {
        return { ok: false, cancelled: true, error: 'Job cancelled by MarginMD client.' };
      }
    }

    let poll;
    try {
      poll = await chrome.tabs.sendMessage(tabId, {
        type: 'POLL_GEMINI_RESPONSE',
        jobId,
        selectors: config.selectors,
        initialCount,
        prevLastTextHash,
        includeMarkdown: false,
        includeImages: false,
        expectsImage,
      });
    } catch {
      await ensureContentScriptReady(tabId);
      continue;
    }

    if (!poll || !poll.ok) continue;

    // Abort cleanly on detected Gemini Web rate-limit banner/response
    if (poll.errorCode === 'RATE_LIMIT') {
      return {
        ok: false,
        errorCode: 'RATE_LIMIT',
        errorDetail: poll.errorDetail || 'Gemini Web reported a usage/rate limit.',
        error: poll.errorDetail || 'Gemini Web reported a usage/rate limit.',
        actualModel: authoritativeModel,
        actualThinking: authoritativeThinking,
      };
    }

    const now = Date.now();
    const hasVisualOrImage = Boolean(poll.hasImages || poll.hasVisuals || poll.hasReadyImages);
    const hasContent = poll.hasNewResponse && (poll.textLength > 0 || hasVisualOrImage);
    if (!hasContent) {
      actionButtonsSince = 0;
      continue;
    }

    // Track pending or expected generated image load (wait up to 20s for complete && naturalWidth >= 120)
    const needsImageWait = Boolean(
      poll.hasPendingImages || (poll.imageExpected && !poll.hasReadyImages)
    );
    if (needsImageWait) {
      if (!pendingImageSince) pendingImageSince = now;
    } else {
      pendingImageSince = 0;
    }
    const waitingForImages =
      needsImageWait && now - pendingImageSince < IMAGE_LOAD_MAX_WAIT_MS;

    // Never finalize while generating indicators or transient status phrases are present
    if (poll.isGenerating || poll.isTransientStatus) {
      lastSnapshotHash = poll.snapshotHash || '';
      lastChangeAt = now;
      actionButtonsSince = 0;
      continue;
    }

    if (poll.snapshotHash !== lastSnapshotHash) {
      lastSnapshotHash = poll.snapshotHash || '';
      lastChangeAt = now;
      actionButtonsSince = 0;
      continue;
    }

    if (waitingForImages) {
      continue;
    }

    if (poll.hasActionButtons) {
      if (!actionButtonsSince) actionButtonsSince = now;
    } else {
      actionButtonsSince = 0;
    }

    const stableMs = lastChangeAt ? now - lastChangeAt : 0;
    const actionSettleMs = actionButtonsSince ? now - actionButtonsSince : 0;

    // When the response contains any visual container (img, svg, canvas, iframe, visual card),
    // wait ~1.2s after text/snapshot stabilizes so diagrams and animations finish painting.
    if (hasVisualOrImage && stableMs < VISUAL_SETTLE_AFTER_TEXT_MS) {
      continue;
    }

    // Finalize once generating indicators & transient phrases clear AND either:
    // (1) Post-response action bar (Copy / Thumbs) has settled (~400ms), OR
    // (2) Substantive non-placeholder content has remained unchanged for ~2.5s
    const actionComplete = Boolean(poll.hasActionButtons) && actionSettleMs >= 400;
    const stabilityComplete = stableMs >= 2500;

    if (actionComplete || stabilityComplete) {
      const remainingImageWaitMs = pendingImageSince
        ? Math.max(0, IMAGE_LOAD_MAX_WAIT_MS - (Date.now() - pendingImageSince))
        : IMAGE_LOAD_MAX_WAIT_MS;
      const finalPoll = await chrome.tabs.sendMessage(tabId, {
        type: 'POLL_GEMINI_RESPONSE',
        jobId,
        selectors: config.selectors,
        initialCount,
        prevLastTextHash,
        includeMarkdown: true,
        includeImages: true,
        expectsImage,
        imageWaitBudgetMs: remainingImageWaitMs,
      });
      if (finalPoll && finalPoll.errorCode === 'RATE_LIMIT') {
        return {
          ok: false,
          errorCode: 'RATE_LIMIT',
          errorDetail: finalPoll.errorDetail || 'Gemini Web reported a usage/rate limit.',
          error: finalPoll.errorDetail || 'Gemini Web reported a usage/rate limit.',
          actualModel: authoritativeModel,
          actualThinking: authoritativeThinking,
        };
      }
      if (
        finalPoll &&
        finalPoll.ok &&
        !finalPoll.isTransientStatus &&
        (finalPoll.markdown || (Array.isArray(finalPoll.images) && finalPoll.images.length > 0))
      ) {
        return {
          ok: true,
          markdown: finalPoll.markdown || '',
          images: Array.isArray(finalPoll.images) ? finalPoll.images : [],
          imageDiagnostics: finalPoll.imageDiagnostics || null,
          actualModel: authoritativeModel,
          actualThinking: authoritativeThinking,
        };
      }
    }
  }

  // Last-chance scrape before timing out (only if non-transient and not actively generating)
  try {
    const finalPoll = await chrome.tabs.sendMessage(tabId, {
      type: 'POLL_GEMINI_RESPONSE',
      jobId,
      selectors: config.selectors,
      initialCount,
      prevLastTextHash,
      includeMarkdown: true,
      includeImages: true,
      expectsImage,
      imageWaitBudgetMs: 3000,
    });
    if (
      finalPoll &&
      finalPoll.ok &&
      finalPoll.hasNewResponse &&
      !finalPoll.isGenerating &&
      !finalPoll.isTransientStatus &&
      (finalPoll.markdown || (Array.isArray(finalPoll.images) && finalPoll.images.length > 0))
    ) {
      return {
        ok: true,
        markdown: finalPoll.markdown || '',
        images: Array.isArray(finalPoll.images) ? finalPoll.images : [],
        imageDiagnostics: finalPoll.imageDiagnostics || null,
        actualModel: authoritativeModel,
        actualThinking: authoritativeThinking,
      };
    }
  } catch {
    // Ignore
  }

  const timeoutDetail = `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Gemini Web completion.`;
  return {
    ok: false,
    errorCode: 'TIMEOUT',
    errorDetail: timeoutDetail,
    error: timeoutDetail,
    actualModel: authoritativeModel,
    actualThinking: authoritativeThinking,
  };
}

async function handleBridgeJob(job) {
  if (!job || !job.id || processingJobIds.has(job.id) || completedJobIds.has(job.id) || isBusy) {
    return;
  }
  processingJobIds.add(job.id);
  isBusy = true;
  void pushPresenceTrack(true);
  await saveRuntimeStatus();

  let jobHeartbeatTimer = null;
  const stopJobHeartbeat = () => {
    if (jobHeartbeatTimer) {
      clearInterval(jobHeartbeatTimer);
      jobHeartbeatTimer = null;
    }
  };

  try {
    const claimed = await claimJob(job.id);
    if (!claimed) {
      return;
    }

    // Touch bridge_jobs.updated_at every ~4s (guarded by status=eq.running) so MarginMD's
    // activity-aware timeout never aborts active thinking, search, or image generation.
    jobHeartbeatTimer = setInterval(() => {
      void touchRunningJobHeartbeat(job.id);
    }, 4000);

    // Image jobs share the queue and heartbeat, never Gemini's session or tab.
    const request = readRelaySession(claimed);
    if (request?.task === 'image_search') {
      const bound = await getBoundRelayTab();
      const images = await searchGoogleImages(claimed.prompt, request.num, bound?.windowId);
      stopJobHeartbeat();
      if (!await isJobCancelledRemotely(job.id)) {
        await updateJob(job.id, {
          status: 'completed', response_markdown: JSON.stringify({ images }), resolved_model: 'Google Images',
        });
      }
      completedJobIds.add(job.id);
      return;
    }
    const plan = await prepareRelaySession(claimed, request);
    const { tab, useTemporaryChat, sessionAction } = plan;
    if (!tab || !tab.id) {
      const errMsg = 'Could not open a dedicated Relay tab on gemini.google.com.';
      stopJobHeartbeat();
      await updateJob(job.id, {
        status: 'failed',
        error_message: errMsg,
        error_code: 'COMPOSER_NOT_FOUND',
        error_detail: errMsg,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'pc_default',
        errorCode: 'COMPOSER_NOT_FOUND',
        error: errMsg,
      });
      return;
    }

    const ready = await ensureContentScriptReady(tab.id);
    if (!ready) {
      const errMsg =
        'Could not attach relay script to the bound Relay tab. Refresh your dedicated Gemini tab.';
      stopJobHeartbeat();
      await updateJob(job.id, {
        status: 'failed',
        error_message: errMsg,
        error_code: 'COMPOSER_NOT_FOUND',
        error_detail: errMsg,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'pc_default',
        errorCode: 'COMPOSER_NOT_FOUND',
        error: errMsg,
      });
      return;
    }

    const { requestedModel, requestedThinking } = resolveEffectiveJobModelAndThinking(claimed);

    const submitRes = await chrome.tabs.sendMessage(tab.id, {
      type: 'SUBMIT_GEMINI_PROMPT',
      jobId: job.id,
      prompt: plan.prompt,
      requireFresh: Boolean(request) && (sessionAction === 'handoff_new_chat' || sessionAction === 'fresh_stateless'),
      requestedModel,
      requestedThinking,
      useTemporaryChat,
      selectors: config.selectors,
      modelLabels: config.modelLabels,
      thinkingLabels: config.thinkingLabels,
    });

    if (!submitRes || !submitRes.ok) {
      const errCode = (submitRes && submitRes.errorCode) || 'SEND_FAILED';
      const errDetail =
        (submitRes && (submitRes.errorDetail || submitRes.error)) ||
        'Failed submitting prompt to Gemini Web.';
      const reportedModel =
        (submitRes &&
          (submitRes.sendTimeModel || submitRes.reportedModel || submitRes.actualModel)) ||
        null;
      const reportedIsAuto = Boolean(reportedModel && /^auto\b/i.test(String(reportedModel).trim()));
      const reportedThinking = reportedIsAuto
        ? null
        : (submitRes &&
            (submitRes.sendTimeThinking !== undefined
              ? submitRes.sendTimeThinking
              : submitRes.reportedThinking !== undefined
                ? submitRes.reportedThinking
                : submitRes.actualThinking)) ||
          null;
      stopJobHeartbeat();
      await updateJob(job.id, {
        status: 'failed',
        actual_model: reportedModel,
        actual_thinking: reportedThinking,
        resolved_model: reportedModel,
        resolved_thinking: reportedThinking,
        error_code: errCode,
        error_detail: errDetail,
        error_message: errDetail,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel,
        errorCode: errCode,
        error: errDetail,
      });
      return;
    }

    // Lock authoritative send-time model & thinking immediately upon submission (Temporary Chats
    // reset Gemini Web's composer pill back to Auto as soon as generation finishes).
    const sendTimeModel =
      submitRes.sendTimeModel || submitRes.reportedModel || submitRes.actualModel || 'Unknown';
    const sendTimeIsAuto = /^auto\b/i.test(String(sendTimeModel || '').trim());
    const sendTimeThinking = sendTimeIsAuto
      ? null
      : (submitRes.sendTimeThinking !== undefined
          ? submitRes.sendTimeThinking
          : submitRes.reportedThinking !== undefined
            ? submitRes.reportedThinking
            : submitRes.actualThinking) || null;

    if (submitRes.rawActualModel) {
      currentActiveModel = submitRes.rawActualModel;
    } else if (sendTimeModel && sendTimeModel !== 'Unknown') {
      currentActiveModel = sendTimeModel;
    }
    currentActiveThinking = sendTimeThinking || '';

    // Track per-thread rotation counter for `notebook` and `bound_rotate` modes
    if (config.partitionMode === 'notebook' || config.partitionMode === 'bound_rotate') {
      await persistConfigPatch({ threadJobCount: (config.threadJobCount || 0) + 1 });
    }

    const expectsImage = Boolean(
      request?.expectsImage ||
      /\b(?:generate an actual image|medical illustration|summary figure)\b/i.test(
        `${plan.prompt || ''}\n${claimed.prompt || ''}`
      )
    );
    const timeoutMs = Math.max(30, Math.min(300, Number(config.timeoutSeconds) || 120)) * 1000;
    const result = await waitForGeminiCompletion({
      tabId: tab.id,
      jobId: job.id,
      initialCount: submitRes.initialCount || 0,
      prevLastTextHash: submitRes.prevLastTextHash || '',
      timeoutMs,
      lockedSendTimeModel: sendTimeModel,
      lockedSendTimeThinking: sendTimeThinking,
      expectsImage,
    });

    if (result.cancelled) {
      completedJobIds.add(job.id);
      return;
    }

    if (
      result &&
      result.ok &&
      (result.markdown || (Array.isArray(result.images) && result.images.length > 0))
    ) {
      completedJobIds.add(job.id);

      // Upload captured images to Supabase `relay-images` (with compressed data-URI fallback)
      const finalMarkdown = await processAndEmbedResponseImages({
        markdown: result.markdown || '',
        images: result.images || [],
        jobId: job.id,
        imageDiagnostics: result.imageDiagnostics || null,
      });

      // Authoritative send-time model & thinking (never overwritten by post-completion snapshots)
      const reportedModel = sendTimeModel;
      const reportedThinking = sendTimeThinking;

      // Save updated dedicated chat URL in `bound_rotate` mode
      if (config.partitionMode === 'bound_rotate') {
        try {
          const updatedTab = await chrome.tabs.get(tab.id);
          if (updatedTab && isGeminiUrl(updatedTab.url) && updatedTab.url !== config.boundTabUrl) {
            await persistConfigPatch({ boundTabUrl: updatedTab.url });
          }
        } catch {
          // Ignore
        }
      }

      // Publish the receipt before the client can enqueue a follow-up.
      await promoteRelaySession(claimed, request, plan).catch(() => {});
      stopJobHeartbeat();
      await updateJob(job.id, {
        status: 'completed',
        response_markdown: finalMarkdown,
        ...(sessionAction ? {
          routing_mode: JSON.stringify({ protocol: 2, routingMode: request?.routingMode, sessionAction, sessionReason: plan.sessionReason }),
        } : {}),
        resolved_model: reportedModel,
        resolved_thinking: reportedThinking,
        actual_model: reportedModel,
        actual_thinking: reportedThinking,
        error_code: null,
        error_detail: null,
        error_message: null,
      });
      await appendJobLog({
        jobId: job.id,
        sessionAction,
        status: 'completed',
        requestedModel,
        resolvedModel: reportedThinking ? `${reportedModel} · ${reportedThinking}` : reportedModel,
        diag: submitRes.switchDiag || '',
      });
    } else {
      const errCode = (result && result.errorCode) || 'TIMEOUT';
      const errDetail =
        (result && (result.errorDetail || result.error)) || 'Gemini Web did not return a response.';
      const reportedModel = sendTimeModel || null;
      const reportedThinking = sendTimeThinking;
      stopJobHeartbeat();
      await updateJob(job.id, {
        status: 'failed',
        actual_model: reportedModel,
        actual_thinking: reportedThinking,
        resolved_model: reportedModel,
        resolved_thinking: reportedThinking,
        error_code: errCode,
        error_detail: errDetail,
        error_message: errDetail,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel,
        errorCode: errCode,
        error: errDetail,
      });
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Unexpected relay error';
    stopJobHeartbeat();
    try {
      await updateJob(job.id, {
        status: 'failed',
        error_code: 'SEND_FAILED',
        error_detail: errMsg,
        error_message: errMsg,
      });
    } catch {
      // Ignore secondary failure
    }
    await appendJobLog({
      jobId: job.id,
      status: 'failed',
      requestedModel: job.requested_model || 'pc_default',
      errorCode: 'SEND_FAILED',
      error: errMsg,
    });
  } finally {
    stopJobHeartbeat();
    processingJobIds.delete(job.id);
    if (completedJobIds.size > 200) {
      const first = completedJobIds.values().next().value;
      if (first) completedJobIds.delete(first);
    }
    isBusy = false;
    void pushPresenceTrack(true);
    await saveRuntimeStatus();
    void pollQueuedJobs();
  }
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    if (tabId === config.boundTabId) {
      void persistConfigPatch({ boundTabId: null, threadJobCount: 0 }).then(() => {
        currentActiveModel = '';
        currentActiveThinking = '';
        void pushPresenceTrack(false);
        void saveRuntimeStatus();
      });
    }
  });
}

if (chrome.tabs && chrome.tabs.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (
      tabId === config.boundTabId &&
      config.partitionMode === 'bound_rotate' &&
      changeInfo.url &&
      isGeminiUrl(changeInfo.url)
    ) {
      void persistConfigPatch({ boundTabUrl: changeInfo.url });
    }
  });
}

chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  void loadStoredConfig().then(async () => {
    if (!config.enabled) return;
    if (!realtimeClient || !realtimeClient.isConnected() || !channelJoined) {
      await connectRealtime();
    } else {
      await refreshActiveGeminiModelLabel();
      void pushPresenceTrack(false);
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'FETCH_IMAGE_AS_DATA_URL') {
    if (!isGeminiUrl(sender.tab?.url)) {
      sendResponse({ ok: false, error: 'Unauthorized sender origin for image fetch.' });
      return false;
    }
    void (async () => {
      try {
        if (config.boundTabId === null) {
          await loadStoredConfig();
        }
        if (config.boundTabId !== null && sender.tab?.id !== config.boundTabId) {
          sendResponse({ ok: false, error: 'Sender tab does not match bound Relay tab.' });
          return;
        }
        const prepared = await fetchImageUrlCompressed(msg.url);
        if (!prepared || !prepared.bytes || prepared.bytes.byteLength === 0) {
          sendResponse({
            ok: false,
            error: (prepared && prepared.error) || 'Image fetch or compression returned empty.',
          });
          return;
        }
        const base64 = uint8ArrayToBase64(prepared.bytes);
        sendResponse({
          ok: true,
          base64,
          mimeType: prepared.mimeType,
          byteLength: prepared.bytes.byteLength,
          dataUrl: `data:${prepared.mimeType};base64,${base64}`,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Image fetch failed.',
        });
      }
    })();
    return true;
  }

  if (msg.type === 'CAPTURE_VISIBLE_TAB') {
    void (async () => {
      const tab = sender && sender.tab;
      if (!tab || typeof tab.windowId !== 'number') {
        sendResponse({ ok: false, error: 'No sender tab available for captureVisibleTab.' });
        return;
      }
      let prevActiveTabId = null;
      let temporarilyActivated = false;
      try {
        // Ensure the relay tab is active in its window before captureVisibleTab so we never capture a different tab
        if (!tab.active && typeof tab.id === 'number') {
          const activeTabs = await chrome.tabs.query({ windowId: tab.windowId, active: true });
          if (activeTabs && activeTabs[0] && activeTabs[0].id !== tab.id) {
            prevActiveTabId = activeTabs[0].id;
          }
          await chrome.tabs.update(tab.id, { active: true });
          temporarilyActivated = true;
          await sleep(100);
        }
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        sendResponse({ ok: Boolean(dataUrl), dataUrl: dataUrl || '' });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'captureVisibleTab failed.',
        });
      } finally {
        if (temporarilyActivated && typeof prevActiveTabId === 'number') {
          chrome.tabs.update(prevActiveTabId, { active: true }).catch(() => {});
        }
      }
    })();
    return true;
  }

  if (msg.type === 'CONFIG_UPDATED') {
    void loadStoredConfig()
      .then(async () => {
        await disconnectRealtime({ clearRemotePresence: !config.enabled });
        if (config.enabled) {
          await connectRealtime();
        }
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'OPEN_OR_BIND_RELAY_TAB') {
    void (async () => {
      await loadStoredConfig();
      const tab = await openOrBindDedicatedRelayTab();
      sendResponse({
        ok: true,
        tabId: tab?.id ?? null,
        tabUrl: tab?.url || config.boundTabUrl,
      });
    })();
    return true;
  }

  if (msg.type === 'BIND_CURRENT_TAB') {
    void (async () => {
      await loadStoredConfig();
      const res = await bindCurrentActiveTab();
      sendResponse(res);
    })();
    return true;
  }

  if (msg.type === 'UNBIND_RELAY_TAB') {
    void (async () => {
      await loadStoredConfig();
      await unbindRelayTab();
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'GET_STATUS') {
    void (async () => {
      await loadStoredConfig();
      const boundTab = await getBoundRelayTab();
      const activeModel = boundTab ? await refreshActiveGeminiModelLabel() : '';
      const stored = await chrome.storage.local.get(['relayJobLog']);
      sendResponse({
        ok: true,
        config,
        hasBoundTab: Boolean(boundTab),
        boundTabId: boundTab?.id ?? null,
        boundTabTitle: boundTab?.title || '',
        boundTabUrl: boundTab?.url || config.boundTabUrl || '',
        activeModel,
        activeThinking: currentActiveThinking,
        runtime: {
          status: getLiveStatus(),
          wsConnected,
          channelJoined,
          isBusy,
          activeModel: currentActiveModel,
          activeThinking: currentActiveThinking,
          partitionMode: config.partitionMode,
          threadJobCount: config.threadJobCount,
          lastError,
          updatedAt: Date.now(),
        },
        jobLog: stored.relayJobLog || [],
      });
    })();
    return true;
  }

  if (msg.type === 'TEST_GEMINI_TAB') {
    void (async () => {
      await loadStoredConfig();
      const tab = await getBoundRelayTab();
      if (!tab || !tab.id) {
        sendResponse({
          ok: false,
          error:
            'No dedicated Relay tab is currently open (one will auto-open on the next job, or click "Open / Bind Relay Tab").',
        });
        return;
      }
      const ready = await ensureContentScriptReady(tab.id);
      if (!ready) {
        sendResponse({ ok: false, error: 'Could not reach content script. Refresh Relay tab.' });
        return;
      }
      const res = await chrome.tabs.sendMessage(tab.id, {
        type: 'GET_ACTIVE_MODEL',
        selectors: config.selectors,
      });
      currentActiveModel = (res && res.activeModel) || '';
      currentActiveThinking = (res && res.activeThinking) || '';
      void pushPresenceTrack();
      await saveRuntimeStatus();
      sendResponse({
        ok: true,
        activeModel: currentActiveModel || 'Detected (label unknown)',
        activeThinking: currentActiveThinking || 'N/A',
        composerFound: Boolean(res && res.composerFound),
        responseCount: res?.responseCount ?? 0,
      });
    })();
    return true;
  }

  if (msg.type === 'TEST_SCRAPE_LAST_REPLY') {
    void (async () => {
      await loadStoredConfig();
      const tab = await getBoundRelayTab();
      if (!tab || !tab.id) {
        sendResponse({
          ok: false,
          error: 'No dedicated Relay tab is bound/open. Click "Open / Bind Relay Tab" first.',
        });
        return;
      }
      const ready = await ensureContentScriptReady(tab.id);
      if (!ready) {
        sendResponse({ ok: false, error: 'Could not reach content script. Refresh Relay tab.' });
        return;
      }
      const res = await chrome.tabs.sendMessage(tab.id, {
        type: 'SCRAPE_LAST_REPLY',
        selectors: config.selectors,
      });
      sendResponse(res || { ok: false, error: 'No response from content script.' });
    })();
    return true;
  }

  return false;
});

void connectRealtime();
