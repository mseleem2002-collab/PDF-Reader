/* MarginMD PC Gemini Web Relay — Manifest V3 Background Service Worker
 *
 * - Official bundled `@supabase/realtime-js` (`RealtimeClient`) outside `gemini.google.com`'s CSP.
 * - Dedicated Relay Tab Isolation: NEVER injects into unbound personal Gemini tabs. If the
 *   bound tab was closed, automatically opens a dedicated Relay tab using the active partition mode.
 * - 3 Selectable Partition Modes (synced with MarginMD Settings & editable in popup):
 *     1. `temporary` (Default): Fresh Gemini Temporary Chat per job.
 *     2. `notebook`: Dedicated Gemini Notebook URL with auto-rotation every N jobs (default 5).
 *     3. `bound_rotate`: Reuses bound chat up to N jobs (default 10), then rotates.
 * - Model & Thinking Controls: popup default Model + Thinking Level + `Allow MarginMD app to override`
 *   toggle (ON by default); writes `resolved_model` & `resolved_thinking` back to `bridge_jobs`.
 * - Background-driven 1s polling loop with layered completion detection & 120s default timeout.
 */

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
    'button[data-test-id="bard-mode-menu-button"], button[aria-label*="Switch model"], button[aria-label*="Choose your model"], bard-mode-switcher button',
  modelOptionItem:
    'button[role="menuitem"], button[role="menuitemradio"], [role="option"], .mat-mdc-menu-item',
  activeModelLabel:
    'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, .logo-pill-label-container, [data-test-id="model-selector-label"]',
  thinkingPickerButton:
    'button[aria-label*="Thinking"], button[data-test-id*="thinking"], button[aria-label*="Reasoning"]',
  thinkingOptionItem:
    'button[role="menuitem"], button[role="menuitemradio"], [role="option"], .mat-mdc-menu-item',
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
  fast: 'Fast',
  thinking: 'Thinking',
  pro: 'Pro',
};

const DEFAULT_THINKING_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'xHigh',
};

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
  defaultModel: 'tab_default',
  defaultThinking: 'tab_default',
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

async function pushPresenceTrack() {
  if (!presenceChannel || !channelJoined || !tokenHash) return;
  try {
    await presenceChannel.track({
      role: 'extension',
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
    await disconnectRealtime();
    return;
  }

  if (realtimeClient && realtimeClient.isConnected() && channelJoined) {
    void pushPresenceTrack();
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
        await saveRuntimeStatus();
        void pushPresenceTrack();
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
        if (record && record.id && record.status === 'queued') {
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

function resolveEffectiveJobModelAndThinking(claimed) {
  if (!config.allowAppOverride) {
    return {
      requestedModel: config.defaultModel || 'tab_default',
      requestedThinking: config.defaultThinking || 'tab_default',
    };
  }

  const jobModel = claimed.requested_model || 'tab_default';
  const jobThinking = claimed.requested_thinking || 'tab_default';

  return {
    requestedModel:
      jobModel === 'extension_default' ? config.defaultModel || 'tab_default' : jobModel,
    requestedThinking:
      jobThinking === 'extension_default' ? config.defaultThinking || 'tab_default' : jobThinking,
  };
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
    // Graceful fallback if user hasn't added `resolved_thinking` column yet
    if (
      patch.resolved_thinking !== undefined &&
      err instanceof Error &&
      /resolved_thinking/i.test(err.message)
    ) {
      const { resolved_thinking: _omitted, ...legacyBody } = body;
      void _omitted;
      await supabaseRest(`bridge_jobs?id=eq.${encodeURIComponent(jobId)}`, {
        method: 'PATCH',
        body: JSON.stringify(legacyBody),
      });
      return;
    }
    throw err;
  }
}

async function waitForGeminiCompletion({ tabId, jobId, initialCount, prevLastTextHash, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshotHash = '';
  let lastChangeAt = 0;
  let hasGrown = false;
  let pollTicks = 0;

  while (Date.now() < deadline) {
    await sleep(1000);
    pollTicks += 1;

    if (pollTicks % 5 === 0) {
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
      });
    } catch {
      await ensureContentScriptReady(tabId);
      continue;
    }

    if (!poll || !poll.ok) continue;
    if (!poll.hasNewResponse || poll.textLength === 0) continue;

    hasGrown = true;
    if (poll.snapshotHash !== lastSnapshotHash) {
      lastSnapshotHash = poll.snapshotHash;
      lastChangeAt = Date.now();
      continue;
    }

    const stableMs = Date.now() - lastChangeAt;
    // Layered completion signals:
    // (1) Stop button / streaming gone + post-reply action buttons visible + 1.2s stable
    const fastComplete = !poll.isGenerating && poll.hasActionButtons && stableMs >= 1200;
    // (2) Stop button / streaming gone + ~3s text-stability fallback
    const cleanStabilityComplete = !poll.isGenerating && stableMs >= 2800;
    // (3) Resilient stability fallback even if stop-button selector misfires after text grew
    const fallbackStabilityComplete =
      hasGrown && poll.textLength >= 10 && stableMs >= (poll.hasActionButtons ? 3000 : 6500);

    if (fastComplete || cleanStabilityComplete || fallbackStabilityComplete) {
      const finalPoll = await chrome.tabs.sendMessage(tabId, {
        type: 'POLL_GEMINI_RESPONSE',
        jobId,
        selectors: config.selectors,
        initialCount,
        prevLastTextHash,
        includeMarkdown: true,
      });
      if (finalPoll && finalPoll.ok && finalPoll.markdown) {
        return {
          ok: true,
          markdown: finalPoll.markdown,
          resolvedModel: finalPoll.resolvedModel || currentActiveModel || 'Gemini Web',
          resolvedThinking: finalPoll.resolvedThinking || currentActiveThinking || '',
        };
      }
    }
  }

  // Last-chance scrape before timing out
  try {
    const finalPoll = await chrome.tabs.sendMessage(tabId, {
      type: 'POLL_GEMINI_RESPONSE',
      jobId,
      selectors: config.selectors,
      initialCount,
      prevLastTextHash,
      includeMarkdown: true,
    });
    if (
      finalPoll &&
      finalPoll.ok &&
      finalPoll.hasNewResponse &&
      finalPoll.markdown &&
      !finalPoll.isGenerating
    ) {
      return {
        ok: true,
        markdown: finalPoll.markdown,
        resolvedModel: finalPoll.resolvedModel || currentActiveModel || 'Gemini Web',
        resolvedThinking: finalPoll.resolvedThinking || currentActiveThinking || '',
      };
    }
  } catch {
    // Ignore
  }

  return {
    ok: false,
    error: `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Gemini Web completion.`,
  };
}

async function handleBridgeJob(job) {
  if (!job || !job.id || processingJobIds.has(job.id) || completedJobIds.has(job.id) || isBusy) {
    return;
  }
  processingJobIds.add(job.id);
  isBusy = true;
  void pushPresenceTrack();
  await saveRuntimeStatus();

  try {
    const claimed = await claimJob(job.id);
    if (!claimed) {
      return;
    }

    const { tab, useTemporaryChat } = await ensureDedicatedRelayTabForJob();
    if (!tab || !tab.id) {
      const errMsg = 'Could not open a dedicated Relay tab on gemini.google.com.';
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
      const errMsg =
        'Could not attach relay script to the bound Relay tab. Refresh your dedicated Gemini tab.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
      return;
    }

    const { requestedModel, requestedThinking } = resolveEffectiveJobModelAndThinking(claimed);

    const submitRes = await chrome.tabs.sendMessage(tab.id, {
      type: 'SUBMIT_GEMINI_PROMPT',
      jobId: job.id,
      prompt: claimed.prompt,
      requestedModel,
      requestedThinking,
      useTemporaryChat,
      selectors: config.selectors,
      modelLabels: config.modelLabels,
      thinkingLabels: config.thinkingLabels,
    });

    if (!submitRes || !submitRes.ok) {
      const errMsg = (submitRes && submitRes.error) || 'Failed submitting prompt to Gemini Web.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel,
        error: errMsg,
      });
      return;
    }

    // Track per-thread rotation counter for `notebook` and `bound_rotate` modes
    if (config.partitionMode === 'notebook' || config.partitionMode === 'bound_rotate') {
      await persistConfigPatch({ threadJobCount: (config.threadJobCount || 0) + 1 });
    }

    const timeoutMs = Math.max(30, Math.min(300, Number(config.timeoutSeconds) || 120)) * 1000;
    const result = await waitForGeminiCompletion({
      tabId: tab.id,
      jobId: job.id,
      initialCount: submitRes.initialCount || 0,
      prevLastTextHash: submitRes.prevLastTextHash || '',
      timeoutMs,
    });

    if (result.cancelled) {
      completedJobIds.add(job.id);
      return;
    }

    if (result && result.ok && result.markdown) {
      completedJobIds.add(job.id);
      currentActiveModel =
        result.resolvedModel || submitRes.resolvedModel || currentActiveModel || 'Gemini Web';
      currentActiveThinking =
        result.resolvedThinking ||
        submitRes.resolvedThinking ||
        (requestedThinking &&
        requestedThinking !== 'tab_default' &&
        requestedThinking !== 'extension_default' &&
        requestedThinking !== 'auto'
          ? requestedThinking
          : '');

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

      await updateJob(job.id, {
        status: 'completed',
        response_markdown: result.markdown,
        resolved_model: currentActiveModel,
        resolved_thinking: currentActiveThinking || null,
        error_message: null,
      });
      await appendJobLog({
        jobId: job.id,
        status: 'completed',
        requestedModel,
        resolvedModel: currentActiveThinking
          ? `${currentActiveModel} (${currentActiveThinking})`
          : currentActiveModel,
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
        requestedModel,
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
    if (completedJobIds.size > 200) {
      const first = completedJobIds.values().next().value;
      if (first) completedJobIds.delete(first);
    }
    isBusy = false;
    void pushPresenceTrack();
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
        void pushPresenceTrack();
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
      void pushPresenceTrack();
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
