/* MarginMD PC Gemini Web Relay — Manifest V3 Background Service Worker
 *
 * Maintains a Supabase Realtime WebSocket + Presence connection outside the
 * gemini.google.com page CSP, dispatches queued `bridge_jobs` to an active
 * Gemini Web tab, and writes Markdown responses back to Supabase.
 */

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
let ws = null;
let wsConnected = false;
let channelJoined = false;
let heartbeatTimer = null;
let reconnectTimer = null;
let msgRef = 1;
let isBusy = false;
let currentActiveModel = '';
let lastError = '';
const processingJobIds = new Set();
const instanceKey = `ext_${Math.random().toString(36).slice(2, 10)}`;

function nextRef() {
  msgRef += 1;
  return String(msgRef);
}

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

function toRealtimeWsUrl(supabaseUrl, anonKey) {
  const base = normalizeBaseUrl(supabaseUrl);
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`;
}

function presenceTopic() {
  return `realtime:marginmd-relay-presence:${tokenHash}`;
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
    : !wsConnected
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

function sendWs(payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function pushPresenceTrack() {
  if (!wsConnected || !channelJoined || !tokenHash) return;
  sendWs({
    topic: presenceTopic(),
    event: 'presence',
    payload: {
      type: 'presence',
      event: 'track',
      payload: {
        role: 'extension',
        status: isBusy ? 'busy' : 'online',
        activeModel: currentActiveModel || undefined,
        updatedAt: Date.now(),
      },
    },
    ref: nextRef(),
  });
}

function stopTimers() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function disconnectRealtime() {
  stopTimers();
  wsConnected = false;
  channelJoined = false;
  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    } catch {
      // Ignore close error
    }
    ws = null;
  }
  void saveRuntimeStatus();
}

function scheduleReconnect() {
  if (!config.enabled || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectRealtime();
  }, 5000);
}

async function connectRealtime() {
  await loadStoredConfig();
  if (!config.enabled || !config.supabaseUrl || !config.supabaseAnonKey || !tokenHash) {
    disconnectRealtime();
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  disconnectRealtime();
  lastError = '';

  try {
    const url = toRealtimeWsUrl(config.supabaseUrl, config.supabaseAnonKey);
    ws = new WebSocket(url);
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Failed opening WebSocket';
    await saveRuntimeStatus();
    scheduleReconnect();
    return;
  }

  ws.onopen = async () => {
    wsConnected = true;
    channelJoined = false;
    lastError = '';

    // Refresh active model label from any open Gemini tab before announcing presence
    await refreshActiveGeminiModelLabel();

    sendWs({
      topic: presenceTopic(),
      event: 'phx_join',
      payload: {
        config: {
          broadcast: { ack: false, self: false },
          presence: { key: instanceKey },
          postgres_changes: [
            {
              event: 'INSERT',
              schema: 'public',
              table: 'bridge_jobs',
              filter: `pairing_token_hash=eq.${tokenHash}`,
            },
          ],
        },
        access_token: config.supabaseAnonKey,
      },
      ref: nextRef(),
    });

    heartbeatTimer = setInterval(() => {
      sendWs({
        topic: 'phoenix',
        event: 'heartbeat',
        payload: {},
        ref: nextRef(),
      });
    }, 25_000);

    await saveRuntimeStatus();
    // Catch any queued jobs created while reconnecting
    void pollQueuedJobs();
  };

  ws.onmessage = (evt) => {
    let msg;
    try {
      msg = JSON.parse(String(evt.data));
    } catch {
      return;
    }

    if (msg.event === 'phx_reply' && msg.topic === presenceTopic()) {
      if (msg.payload && msg.payload.status === 'ok') {
        channelJoined = true;
        pushPresenceTrack();
        void saveRuntimeStatus();
      } else {
        lastError =
          (msg.payload && msg.payload.response && msg.payload.response.reason) ||
          'Channel join rejected';
        void saveRuntimeStatus();
      }
      return;
    }

    if (msg.event === 'postgres_changes' && msg.payload && msg.payload.data) {
      const record = msg.payload.data.record;
      if (record && record.id && record.status === 'queued') {
        void handleBridgeJob(record);
      }
    }
  };

  ws.onerror = () => {
    lastError = 'Supabase Realtime socket error';
    void saveRuntimeStatus();
  };

  ws.onclose = () => {
    wsConnected = false;
    channelJoined = false;
    stopTimers();
    ws = null;
    void saveRuntimeStatus();
    scheduleReconnect();
  };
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
  // Prefer an active tab in the focused window, otherwise most recently active Gemini tab
  const active = tabs.find((t) => t.active);
  return active || tabs[0];
}

async function ensureContentScriptReady(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING_MARGINMD_RELAY' });
    if (res && res.ok) return true;
  } catch {
    // Inject content script programmatically if tab was already open before install/reload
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
  pushPresenceTrack();
  await saveRuntimeStatus();

  try {
    const claimed = await claimJob(job.id);
    if (!claimed) {
      // Already claimed or cancelled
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
    pushPresenceTrack();
    await saveRuntimeStatus();
    // Check if another job arrived while busy
    void pollQueuedJobs();
  }
}

// Keep MV3 service worker responsive via lightweight periodic alarm (no DB writes unless polling queued jobs)
chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  void loadStoredConfig().then(async () => {
    if (!config.enabled) return;
    if (!wsConnected) {
      await connectRealtime();
    } else {
      await refreshActiveGeminiModelLabel();
      pushPresenceTrack();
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
        disconnectRealtime();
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
          status: config.enabled ? (wsConnected ? 'online' : 'offline') : 'paused',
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
      pushPresenceTrack();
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
