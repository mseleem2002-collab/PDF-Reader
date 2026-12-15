/* MarginMD PC Gemini Web Relay — Manifest V3 Background Service Worker
 *
 * - Uses official bundled `@supabase/realtime-js` (`RealtimeClient`) outside
 *   `gemini.google.com`'s CSP for exact wire parity with MarginMD.
 * - Strict Dedicated Relay Tab Isolation: NEVER injects into unbound personal
 *   Gemini tabs; only targets the explicitly bound Relay tab (or opens/reuses it).
 * - Supports `reuse` (Reuse bound Relay chat, default) vs `new_chat` (New chat per job).
 * - Background-driven 1s polling loop (`SUBMIT_GEMINI_PROMPT` -> `POLL_GEMINI_RESPONSE`)
 *   with layered completion detection so background-tab throttling never stalls replies.
 * - 120s default job timeout (configurable 30–300s) and strict duplicate-job prevention.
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
    'model-response .markdown-main-panel, model-response message-content .markdown, model-response .model-response-text, message-content .markdown',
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
  boundTabId: null,
  boundTabUrl: '',
  chatMode: 'reuse', // 'reuse' | 'new_chat'
  timeoutSeconds: 120,
  selectors: DEFAULT_SELECTORS,
  modelLabels: DEFAULT_MODEL_LABELS,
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

async function persistConfigPatch(patch) {
  const stored = await chrome.storage.local.get(['relayConfig']);
  const next = {
    ...DEFAULT_CONFIG,
    ...(stored.relayConfig || {}),
    ...patch,
  };
  await chrome.storage.local.set({ relayConfig: next });
  config = {
    ...next,
    selectors: { ...DEFAULT_SELECTORS, ...(next.selectors || {}) },
    modelLabels: { ...DEFAULT_MODEL_LABELS, ...(next.modelLabels || {}) },
  };
  return config;
}

async function loadStoredConfig() {
  const stored = await chrome.storage.local.get(['relayConfig']);
  const saved = stored.relayConfig || {};
  config = {
    ...DEFAULT_CONFIG,
    ...saved,
    timeoutSeconds: Math.max(30, Math.min(300, Number(saved.timeoutSeconds) || 120)),
    chatMode: saved.chatMode === 'new_chat' ? 'new_chat' : 'reuse',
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
      boundTabId: config.boundTabId,
      boundTabUrl: config.boundTabUrl,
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

// ---- Strict Dedicated Relay Tab Isolation ----

async function getBoundRelayTab() {
  // 1. Check explicitly remembered boundTabId
  if (typeof config.boundTabId === 'number') {
    try {
      const tab = await chrome.tabs.get(config.boundTabId);
      if (tab && tab.id && isGeminiUrl(tab.url)) {
        if (tab.url !== config.boundTabUrl) {
          await persistConfigPatch({ boundTabUrl: tab.url });
        }
        return tab;
      }
    } catch {
      // Tab was closed
    }
  }

  // 2. If browser restarted, match ONLY an exact saved dedicated chat URL (never arbitrary personal Gemini tabs)
  if (config.boundTabUrl && config.boundTabUrl !== GEMINI_NEW_CHAT_URL && isGeminiUrl(config.boundTabUrl)) {
    const tabs = await chrome.tabs.query({ url: ['https://gemini.google.com/*'] });
    const exactMatch = (tabs || []).find((t) => t.url === config.boundTabUrl);
    if (exactMatch && exactMatch.id) {
      await persistConfigPatch({ boundTabId: exactMatch.id });
      return exactMatch;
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

  const targetUrl =
    config.chatMode === 'reuse' && isGeminiUrl(config.boundTabUrl)
      ? config.boundTabUrl
      : GEMINI_NEW_CHAT_URL;

  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  await persistConfigPatch({
    boundTabId: created.id ?? null,
    boundTabUrl: created.url || targetUrl,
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
  });
  await refreshActiveGeminiModelLabel();
  void pushPresenceTrack();
  await saveRuntimeStatus();
  return { ok: true, tab: active };
}

async function unbindRelayTab() {
  await persistConfigPatch({ boundTabId: null, boundTabUrl: '' });
  currentActiveModel = '';
  void pushPresenceTrack();
  await saveRuntimeStatus();
}

async function refreshActiveGeminiModelLabel() {
  const tab = await getBoundRelayTab();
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
  await supabaseRest(`bridge_jobs?id=eq.${encodeURIComponent(jobId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...patch,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function waitForGeminiCompletion({ tabId, jobId, initialCount, prevLastTextHash, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshotHash = '';
  let lastChangeAt = 0;
  let hasGrown = false;
  let lastPollCount = 0;

  while (Date.now() < deadline) {
    await sleep(1000);
    lastPollCount += 1;

    // Check every 5s whether the client cancelled the job remotely
    if (lastPollCount % 5 === 0) {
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
      // Tab may have briefly detached or reloaded; re-attach content script and retry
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
    // (1) Stop button / streaming gone + post-response actions (copy/thumbs/redo) visible + 1.2s stable
    const fastComplete = !poll.isGenerating && poll.hasActionButtons && stableMs >= 1200;
    // (2) Stop button / streaming gone + 2.6s stable (resilient even if action button labels change)
    const cleanStabilityComplete = !poll.isGenerating && stableMs >= 2600;
    // (3) Stability fallback even if stop-button selector misfires after text grew
    const fallbackStabilityComplete =
      hasGrown &&
      poll.textLength >= 10 &&
      stableMs >= (poll.hasActionButtons ? 3000 : 6500);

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
        };
      }
    }
  }

  // Last-chance scrape if Gemini actually had stable text right before timeout
  try {
    const finalPoll = await chrome.tabs.sendMessage(tabId, {
      type: 'POLL_GEMINI_RESPONSE',
      jobId,
      selectors: config.selectors,
      initialCount,
      prevLastTextHash,
      includeMarkdown: true,
    });
    if (finalPoll && finalPoll.ok && finalPoll.hasNewResponse && finalPoll.markdown && !finalPoll.isGenerating) {
      return {
        ok: true,
        markdown: finalPoll.markdown,
        resolvedModel: finalPoll.resolvedModel || currentActiveModel || 'Gemini Web',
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

    // Strict Dedicated Relay Tab check — NEVER inject into unbound personal Gemini tabs
    let tab = await getBoundRelayTab();
    if (!tab || !tab.id) {
      const errMsg =
        'No dedicated Relay tab is bound/open. Click "Open / Bind Relay Tab" in the MarginMD Relay extension popup.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
      return;
    }

    // Optional "New chat per job" mode: navigate the dedicated bound tab to a fresh Gemini chat
    if (config.chatMode === 'new_chat') {
      await chrome.tabs.update(tab.id, { url: GEMINI_NEW_CHAT_URL });
      await waitForTabLoadComplete(tab.id, 15_000);
      await waitForComposerReady(tab.id, 15_000);
    }

    const ready = await ensureContentScriptReady(tab.id);
    if (!ready) {
      const errMsg =
        'Could not attach relay script to the bound Relay tab. Refresh your bound Gemini Relay tab.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
      return;
    }

    const submitRes = await chrome.tabs.sendMessage(tab.id, {
      type: 'SUBMIT_GEMINI_PROMPT',
      jobId: job.id,
      prompt: claimed.prompt,
      requestedModel: claimed.requested_model || 'tab_default',
      selectors: config.selectors,
      modelLabels: config.modelLabels,
    });

    if (!submitRes || !submitRes.ok) {
      const errMsg = (submitRes && submitRes.error) || 'Failed submitting prompt to Gemini Web.';
      await updateJob(job.id, { status: 'failed', error_message: errMsg });
      await appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: claimed.requested_model || 'tab_default',
        error: errMsg,
      });
      return;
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
      currentActiveModel = result.resolvedModel || submitRes.resolvedModel || currentActiveModel || 'Gemini Web';

      // Remember the dedicated chat URL if Gemini navigated to /app/<chatId> in reuse mode
      try {
        const updatedTab = await chrome.tabs.get(tab.id);
        if (updatedTab && isGeminiUrl(updatedTab.url) && updatedTab.url !== config.boundTabUrl) {
          await persistConfigPatch({ boundTabUrl: updatedTab.url });
        }
      } catch {
        // Ignore
      }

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
    // Cap completedJobIds memory size cleanly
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

// Track bound tab closure / URL navigation
if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    if (tabId === config.boundTabId) {
      void persistConfigPatch({ boundTabId: null }).then(() => {
        currentActiveModel = '';
        void pushPresenceTrack();
        void saveRuntimeStatus();
      });
    }
  });
}

if (chrome.tabs && chrome.tabs.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (tabId === config.boundTabId && changeInfo.url && isGeminiUrl(changeInfo.url)) {
      void persistConfigPatch({ boundTabUrl: changeInfo.url });
    }
  });
}

// Keep MV3 service worker responsive via lightweight periodic alarm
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
        runtime: {
          status: getLiveStatus(),
          wsConnected,
          channelJoined,
          isBusy,
          activeModel: currentActiveModel,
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
        type: 'GET_ACTIVE_MODEL',
        selectors: config.selectors,
      });
      currentActiveModel = (res && res.activeModel) || '';
      void pushPresenceTrack();
      await saveRuntimeStatus();
      sendResponse({
        ok: true,
        activeModel: currentActiveModel || 'Detected (label unknown)',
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

// Boot on service worker start
void connectRealtime();
