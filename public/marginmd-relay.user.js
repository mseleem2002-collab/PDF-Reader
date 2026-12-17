// ==UserScript==
// @name         MarginMD PC Relay
// @namespace    marginmd-relay
// @version      1.0.10
// @description  Auto-updating PC Gemini Web Relay for MarginMD (GM_xmlhttpRequest REST heartbeat + REST job polling + hardened model/thinking picker + DOM-to-Markdown + Storage image upload).
// NOTE: Always bump @version on every edit to this file so Tampermonkey auto-updates trigger!
// @match        https://gemini.google.com/*
// @match        https://*.vercel.app/*
// @match        http://localhost:*/*
// @match        http://127.0.0.1:*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      *.supabase.co
// @connect      *.supabase.in
// @connect      *.googleusercontent.com
// @connect      *.gstatic.com
// @connect      *.googleapis.com
// @connect      *
// @run-at       document-idle
// ==/UserScript==

/* global GM_xmlhttpRequest, GM_getValue, GM_setValue, GM_deleteValue, GM_registerMenuCommand, unsafeWindow */

(() => {
  'use strict';

  const SCRIPT_VERSION = '1.0.10';
  const CONFIG_STORAGE_KEY = 'marginmd_relay_config_v1';
  const JOB_LOG_STORAGE_KEY = 'marginmd_relay_job_log_v1';
  const PILL_POS_STORAGE_KEY = 'marginmd_relay_pill_pos_v1';

  const IS_GEMINI_HOST = /^https:\/\/gemini\.google\.com(\/|$)/i.test(window.location.href);

  const DEFAULT_SELECTORS = {
    composer:
      'rich-textarea div[contenteditable="true"], rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], div[role="textbox"][contenteditable="true"], [contenteditable="true"][aria-label*="prompt" i], textarea[aria-label*="Enter a prompt"]',
    sendButton:
      'button[aria-label*="Send message" i], button[aria-label="Send"], button.send-button, button[data-test-id*="send"]',
    stopButton:
      'button[aria-label*="Stop generating"], button[aria-label*="Stop response"], button[aria-label="Stop"], mat-icon[data-mat-icon-name="stop"]',
    tempChatButton:
      'button[data-test-id="temp-chat-button"], button[data-test-id*="temporary-chat"], button[aria-label*="Temporary chat" i], a[aria-label*="Temporary chat" i], button[mattooltip*="Temporary chat" i], button[title*="Temporary chat" i]',
    newChatButton:
      '[data-test-id="new-chat-button"], button[data-test-id*="new-chat"], a[data-test-id*="new-chat"], button[aria-label*="New chat" i], a[aria-label*="New chat" i], button[mattooltip*="New chat" i], a[href="/app"]',
    modelPickerButton:
      'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, input-area-v2 bard-mode-switcher button, button[aria-label*="Switch model" i], button[aria-label*="Choose your model" i], button[aria-label*="Select model" i]',
    modelOptionItem:
      '[role="menuitem"], [role="option"], [role="menuitemradio"], .mat-mdc-menu-item, .mat-mdc-option',
    activeModelLabel:
      'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, .logo-pill-label-container, [data-test-id="model-selector-label"]',
    thinkingPickerButton:
      'button[aria-label*="Thinking" i], button[data-test-id*="thinking"], button[aria-label*="Reasoning" i]',
    thinkingOptionItem:
      '[role="menuitem"], [role="option"], [role="menuitemradio"], [role="radio"], .mat-mdc-menu-item, .mat-mdc-option',
    activeThinkingLabel:
      'button[aria-label*="Thinking" i], button[data-test-id*="thinking"], [data-test-id="thinking-level-label"]',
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
  };

  const DEFAULT_CONFIG = {
    enabled: true,
    supabaseUrl: '',
    supabaseAnonKey: '',
    pairingToken: '',
    deviceName: 'PC Browser',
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

  function normalizeBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function normalizePartitionMode(raw) {
    if (raw === 'temporary' || raw === 'notebook' || raw === 'bound_rotate') return raw;
    return 'temporary';
  }

  function loadConfig() {
    let saved = {};
    try {
      const raw = GM_getValue(CONFIG_STORAGE_KEY, '');
      if (raw && typeof raw === 'string') {
        saved = JSON.parse(raw);
      } else if (raw && typeof raw === 'object') {
        saved = raw;
      }
    } catch {
      saved = {};
    }
    return {
      ...DEFAULT_CONFIG,
      ...saved,
      supabaseUrl: normalizeBaseUrl(saved.supabaseUrl || ''),
      supabaseAnonKey: String(saved.supabaseAnonKey || '').trim(),
      pairingToken: String(saved.pairingToken || '').trim(),
      deviceName: String(saved.deviceName || DEFAULT_CONFIG.deviceName).trim() || 'PC Browser',
      partitionMode: normalizePartitionMode(saved.partitionMode),
      notebookUrl: String(saved.notebookUrl || '').trim(),
      notebookRotateEvery: Math.max(1, Math.min(100, Number(saved.notebookRotateEvery) || 5)),
      boundRotateEvery: Math.max(1, Math.min(100, Number(saved.boundRotateEvery) || 10)),
      threadJobCount: Math.max(0, Number(saved.threadJobCount) || 0),
      allowAppOverride: saved.allowAppOverride !== false,
      enabled: saved.enabled !== false,
      timeoutSeconds: Math.max(30, Math.min(300, Number(saved.timeoutSeconds) || 120)),
      selectors: { ...DEFAULT_SELECTORS, ...(saved.selectors || {}) },
      modelLabels: { ...DEFAULT_MODEL_LABELS, ...(saved.modelLabels || {}) },
      thinkingLabels: { ...DEFAULT_THINKING_LABELS, ...(saved.thinkingLabels || {}) },
    };
  }

  function saveConfig(patch) {
    const current = loadConfig();
    const next = {
      ...current,
      ...(patch || {}),
      supabaseUrl: normalizeBaseUrl(
        patch && patch.supabaseUrl !== undefined ? patch.supabaseUrl : current.supabaseUrl
      ),
      supabaseAnonKey: String(
        patch && patch.supabaseAnonKey !== undefined ? patch.supabaseAnonKey : current.supabaseAnonKey
      ).trim(),
      pairingToken: String(
        patch && patch.pairingToken !== undefined ? patch.pairingToken : current.pairingToken
      ).trim(),
      deviceName:
        String(
          patch && patch.deviceName !== undefined ? patch.deviceName : current.deviceName
        ).trim() || 'PC Browser',
      partitionMode: normalizePartitionMode(
        patch && patch.partitionMode !== undefined ? patch.partitionMode : current.partitionMode
      ),
      notebookUrl: String(
        patch && patch.notebookUrl !== undefined ? patch.notebookUrl : current.notebookUrl
      ).trim(),
      notebookRotateEvery: Math.max(
        1,
        Math.min(
          100,
          Number(
            patch && patch.notebookRotateEvery !== undefined
              ? patch.notebookRotateEvery
              : current.notebookRotateEvery
          ) || 5
        )
      ),
      boundRotateEvery: Math.max(
        1,
        Math.min(
          100,
          Number(
            patch && patch.boundRotateEvery !== undefined
              ? patch.boundRotateEvery
              : current.boundRotateEvery
          ) || 10
        )
      ),
      threadJobCount: Math.max(
        0,
        Number(
          patch && patch.threadJobCount !== undefined ? patch.threadJobCount : current.threadJobCount
        ) || 0
      ),
      timeoutSeconds: Math.max(
        30,
        Math.min(
          300,
          Number(
            patch && patch.timeoutSeconds !== undefined
              ? patch.timeoutSeconds
              : current.timeoutSeconds
          ) || 120
        )
      ),
      selectors: {
        ...DEFAULT_SELECTORS,
        ...(current.selectors || {}),
        ...((patch && patch.selectors) || {}),
      },
      modelLabels: {
        ...DEFAULT_MODEL_LABELS,
        ...(current.modelLabels || {}),
        ...((patch && patch.modelLabels) || {}),
      },
      thinkingLabels: {
        ...DEFAULT_THINKING_LABELS,
        ...(current.thinkingLabels || {}),
        ...((patch && patch.thinkingLabels) || {}),
      },
    };
    GM_setValue(CONFIG_STORAGE_KEY, JSON.stringify(next));
    return next;
  }

  function isPairedConfig(cfg) {
    return Boolean(cfg && cfg.supabaseUrl && cfg.supabaseAnonKey && cfg.pairingToken);
  }

  // ============================================================================
  // MODE A: MarginMD Web App Origin — Expose Auto-Pairing Bridge
  // ============================================================================
  if (!IS_GEMINI_HOST) {
    const sanitizeConfigForApp = (cfg) => ({
      version: SCRIPT_VERSION,
      paired: isPairedConfig(cfg),
      enabled: Boolean(cfg.enabled),
      supabaseUrl: cfg.supabaseUrl || '',
      hasAnonKey: Boolean(cfg.supabaseAnonKey),
      hasPairingToken: Boolean(cfg.pairingToken),
      deviceName: cfg.deviceName || 'PC Browser',
      partitionMode: cfg.partitionMode || 'temporary',
      timeoutSeconds: cfg.timeoutSeconds || 120,
    });

    const handleIncomingConfig = (rawPayload) => {
      if (!rawPayload || typeof rawPayload !== 'object') {
        return { ok: false, error: 'Invalid config payload', version: SCRIPT_VERSION };
      }
      const patch = {};
      if (typeof rawPayload.supabaseUrl === 'string' && rawPayload.supabaseUrl.trim()) {
        patch.supabaseUrl = rawPayload.supabaseUrl.trim();
      }
      if (typeof rawPayload.supabaseAnonKey === 'string' && rawPayload.supabaseAnonKey.trim()) {
        patch.supabaseAnonKey = rawPayload.supabaseAnonKey.trim();
      }
      if (typeof rawPayload.pairingToken === 'string' && rawPayload.pairingToken.trim()) {
        patch.pairingToken = rawPayload.pairingToken.trim();
      }
      if (typeof rawPayload.deviceName === 'string' && rawPayload.deviceName.trim()) {
        patch.deviceName = rawPayload.deviceName.trim();
      }
      if (
        rawPayload.partitionMode === 'temporary' ||
        rawPayload.partitionMode === 'notebook' ||
        rawPayload.partitionMode === 'bound_rotate'
      ) {
        patch.partitionMode = rawPayload.partitionMode;
      }
      if (typeof rawPayload.notebookUrl === 'string') {
        patch.notebookUrl = rawPayload.notebookUrl.trim();
      }
      if (typeof rawPayload.notebookRotateEvery === 'number') {
        patch.notebookRotateEvery = rawPayload.notebookRotateEvery;
      }
      if (typeof rawPayload.boundRotateEvery === 'number') {
        patch.boundRotateEvery = rawPayload.boundRotateEvery;
      }
      if (typeof rawPayload.timeoutSeconds === 'number') {
        patch.timeoutSeconds = rawPayload.timeoutSeconds;
      }
      if (typeof rawPayload.enabled === 'boolean') {
        patch.enabled = rawPayload.enabled;
      } else {
        patch.enabled = true;
      }

      const saved = saveConfig(patch);
      return {
        ok: isPairedConfig(saved),
        version: SCRIPT_VERSION,
        config: sanitizeConfigForApp(saved),
      };
    };

    const bridge = {
      version: SCRIPT_VERSION,
      saveConfig: (payload) => handleIncomingConfig(payload),
      getConfig: () => sanitizeConfigForApp(loadConfig()),
    };

    try {
      const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      pageWin.__MARGINMD_RELAY_USERSCRIPT__ = bridge;
      if (pageWin !== window) {
        window.__MARGINMD_RELAY_USERSCRIPT__ = bridge;
      }
    } catch {
      window.__MARGINMD_RELAY_USERSCRIPT__ = bridge;
    }

    try {
      document.documentElement.setAttribute('data-marginmd-relay-version', SCRIPT_VERSION);
    } catch {
      // Ignore
    }

    window.addEventListener('marginmd:sync-relay-config', (ev) => {
      const detail = ev && ev.detail ? ev.detail : null;
      const result = handleIncomingConfig(detail);
      try {
        window.dispatchEvent(
          new CustomEvent('marginmd:relay-config-synced', {
            detail: result,
          })
        );
      } catch {
        // Ignore
      }
    });

    try {
      window.dispatchEvent(
        new CustomEvent('marginmd:relay-bridge-ready', {
          detail: { version: SCRIPT_VERSION, paired: isPairedConfig(loadConfig()) },
        })
      );
    } catch {
      // Ignore
    }

    return;
  }

  // ============================================================================
  // MODE B: gemini.google.com — Full PC Relay Worker + Hardened DOM Automation
  // ============================================================================
  if (window.__MARGINMD_RELAY_USERSCRIPT_ACTIVE__) return;
  window.__MARGINMD_RELAY_USERSCRIPT_ACTIVE__ = true;

  const RELAY_IMAGES_BUCKET = 'relay-images';
  const IMAGE_MAX_EDGE = 1024;
  const IMAGE_QUALITY = 0.8;
  const FALLBACK_DATA_URI_MAX_BYTES = 180 * 1024;
  const FALLBACK_TOTAL_MAX_BYTES = 450 * 1024;
  const MAX_JOB_LOG = 15;
  const POLL_INTERVAL_MS = 900;
  const HEARTBEAT_INTERVAL_MS = 12_000;
  const PARTITION_SWITCH_TIMEOUT_MS = 3000;
  const MODEL_MENU_WAIT_MS = 1500;
  const MODEL_MENU_POLL_MS = 60;
  const MODEL_SELECTION_HARD_TIMEOUT_MS = 6000;
  const THINKING_STEP_MAX_WAIT_MS = 1800;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function sha256Hex(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(clean);
      const hashBuf = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuf))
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

  function gmRequest(options) {
    return new Promise((resolve, reject) => {
      try {
        GM_xmlhttpRequest({
          timeout: 30_000,
          ...options,
          onload: (res) => resolve(res),
          onerror: (err) =>
            reject(new Error((err && (err.error || err.statusText)) || 'GM_xmlhttpRequest network error')),
          ontimeout: () => reject(new Error('GM_xmlhttpRequest timed out')),
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  const TAB_ACTIVE_SESSION_KEY = 'marginmd_relay_tab_active';

  function hasRelayUrlHash() {
    try {
      return String(window.location.hash || '').toLowerCase().includes('marginmd-relay');
    } catch {
      return false;
    }
  }

  function readTabActiveFlag() {
    try {
      if (hasRelayUrlHash()) {
        window.sessionStorage.setItem(TAB_ACTIVE_SESSION_KEY, '1');
        return true;
      }
      return window.sessionStorage.getItem(TAB_ACTIVE_SESSION_KEY) === '1';
    } catch {
      return hasRelayUrlHash();
    }
  }

  let tabRelayActive = readTabActiveFlag();

  function setTabRelayActive(active) {
    tabRelayActive = Boolean(active);
    try {
      if (tabRelayActive) {
        window.sessionStorage.setItem(TAB_ACTIVE_SESSION_KEY, '1');
      } else {
        window.sessionStorage.removeItem(TAB_ACTIVE_SESSION_KEY);
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }

  let config = loadConfig();
  let tokenHash = '';
  let isBusy = false;
  let currentJobSummary = '';
  let currentActiveModel = '';
  let currentActiveThinking = '';
  let lastError = '';
  let restError = '';
  let lastWarning = '';
  let restConnected = false;
  let lastHeartbeatSuccessAt = 0;
  let consecutiveRestFailures = 0;
  let heartbeatTimer = null;
  let pollTimer = null;
  let pollInFlight = false;
  let pollStartedAt = 0;
  let pollSeq = 0;
  let heartbeatInFlight = false;
  let broadcastError = '';
  const instanceKey = `usr_${Math.random().toString(36).slice(2, 10)}`;
  const processingJobIds = new Set();
  const completedJobIds = new Set();
  const submittedJobIds = new Set();

  function recordDiagnosticWarning(message) {
    const clean = String(message || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    lastWarning = clean.length > 360 ? `${clean.slice(0, 357)}...` : clean;
    console.warn(`[MarginMD Relay] ${lastWarning}`);
    updateStatusPill();
  }

  function appendJobLog(entry) {
    let list = [];
    try {
      const raw = GM_getValue(JOB_LOG_STORAGE_KEY, '[]');
      list = Array.isArray(raw) ? raw : JSON.parse(raw || '[]');
      if (!Array.isArray(list)) list = [];
    } catch {
      list = [];
    }
    const next = [{ ...entry, ts: Date.now() }, ...list].slice(0, MAX_JOB_LOG);
    GM_setValue(JOB_LOG_STORAGE_KEY, JSON.stringify(next));
  }

  function getJobLog() {
    try {
      const raw = GM_getValue(JOB_LOG_STORAGE_KEY, '[]');
      const parsed = Array.isArray(raw) ? raw : JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  // ---- Supabase REST via GM_xmlhttpRequest (CSP/CORS-immune) ----

  async function supabaseRest(path, options = {}) {
    const base = normalizeBaseUrl(config.supabaseUrl);
    if (!base || !config.supabaseAnonKey) {
      throw new Error('Supabase URL or anon key is missing.');
    }
    const method = (options.method || 'GET').toUpperCase();
    const headers = {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };
    const res = await gmRequest({
      method,
      url: `${base}/rest/v1/${path}`,
      headers,
      data: options.body,
      responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) {
      const text = String(res.responseText || '').slice(0, 180);
      throw new Error(`Supabase REST ${res.status}: ${text}`);
    }
    const raw = String(res.responseText || '').trim();
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async function fetchBlobViaGm(url) {
    const res = await gmRequest({
      method: 'GET',
      url,
      responseType: 'blob',
    });
    if (res.status < 200 || res.status >= 300) return null;
    if (res.response instanceof Blob && res.response.size > 0) {
      return res.response;
    }
    return null;
  }

  async function uploadImageToSupabaseStorage({ ownerPrefix, jobId, index, bytes, mimeType }) {
    const base = normalizeBaseUrl(config.supabaseUrl);
    if (!base || !config.supabaseAnonKey) return null;

    const ext = mimeType.includes('webp')
      ? 'webp'
      : mimeType.includes('png')
        ? 'png'
        : 'jpg';
    const safeOwner =
      String(ownerPrefix || 'anon')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 36) || 'anon';
    const safeJob =
      String(jobId || 'job')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 48) || 'job';
    const rand = Math.random().toString(36).slice(2, 8);
    const objectPath = `${safeOwner}/${safeJob}/img_${index}_${rand}.${ext}`;
    const uploadUrl = `${base}/storage/v1/object/${RELAY_IMAGES_BUCKET}/${objectPath}`;

    const blob = new Blob([bytes], { type: mimeType });
    const res = await gmRequest({
      method: 'POST',
      url: uploadUrl,
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${config.supabaseAnonKey}`,
        'Content-Type': mimeType,
        'x-upsert': 'true',
      },
      data: blob,
      responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) {
      return null;
    }
    return `${base}/storage/v1/object/public/${RELAY_IMAGES_BUCKET}/${objectPath}`;
  }

  // ---- Supabase Realtime REST Broadcast Heartbeat via GM_xmlhttpRequest (CSP-immune) ----

  async function ensureTokenHash() {
    if (tokenHash) return tokenHash;
    if (!config.pairingToken) return '';
    tokenHash = await sha256Hex(config.pairingToken);
    return tokenHash;
  }

  function markRestSuccess(isHeartbeat = false) {
    restConnected = true;
    consecutiveRestFailures = 0;
    const prevRestErr = restError;
    restError = broadcastError;
    if (!lastError || lastError === prevRestErr) {
      lastError = broadcastError;
    }
    if (isHeartbeat) {
      lastHeartbeatSuccessAt = Date.now();
    }
    updateStatusPill();
  }

  function markRestFailure(message) {
    consecutiveRestFailures += 1;
    restError = message || 'GM_xmlhttpRequest failed';
    lastError = restError;
    if (!restConnected || consecutiveRestFailures >= 2) {
      restConnected = false;
    }
    updateStatusPill();
  }

  const PRESENCE_MARKER = '__marginmd_presence__';

  async function writeDbPresence(hash) {
    const body = {
      status: 'cancelled',
      response_markdown: JSON.stringify({
        role: 'extension',
        instanceKey,
        version: SCRIPT_VERSION,
        status: isBusy ? 'busy' : 'online',
        activeModel: currentActiveModel || undefined,
        updatedAt: Date.now(),
      }),
    };
    const filter = `bridge_jobs?pairing_token_hash=eq.${encodeURIComponent(hash)}&prompt=eq.${PRESENCE_MARKER}`;
    const updated = await supabaseRest(filter, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(body),
    });
    if (Array.isArray(updated) && updated.length > 0) return;
    await supabaseRest('bridge_jobs', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ ...body, pairing_token_hash: hash, prompt: PRESENCE_MARKER }),
    });
  }

  async function sendRestHeartbeat(force = false) {
    if (!tabRelayActive || !config.enabled || !isPairedConfig(config)) return false;
    if (heartbeatInFlight && !force) return false;
    const base = normalizeBaseUrl(config.supabaseUrl);
    const anonKey = String(config.supabaseAnonKey || '').trim();
    if (!base || !anonKey) return false;

    const hash = await ensureTokenHash();
    if (!hash) return false;

    heartbeatInFlight = true;
    try {
      currentActiveModel = readActiveModelLabel(config.selectors);
      currentActiveThinking = readActiveThinkingLabel(config.selectors);

      const res = await gmRequest({
        method: 'POST',
        url: `${base}/realtime/v1/api/broadcast`,
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
        },
        data: JSON.stringify({
          messages: [
            {
              topic: `marginmd-relay-presence:${hash}`,
              event: 'relay_heartbeat',
              private: false,
              payload: {
                role: 'extension',
                client: 'userscript',
                instanceKey,
                version: SCRIPT_VERSION,
                deviceName: config.deviceName,
                status: isBusy ? 'busy' : 'online',
                activeModel: currentActiveModel || undefined,
                activeThinking: currentActiveThinking || undefined,
                partitionMode: config.partitionMode,
                updatedAt: Date.now(),
              },
            },
          ],
        }),
        responseType: 'text',
      });

      const broadcastOk = res.status >= 200 && res.status < 300;
      if (broadcastOk) {
        broadcastError = '';
      } else {
        const detail = String(res.responseText || '').slice(0, 140);
        broadcastError = `Broadcast HTTP ${res.status}${detail ? `: ${detail}` : ''}`;
      }

      // DB presence fallback (existing bridge_jobs table, no migration): iPad polls this row.
      let dbOk = false;
      try {
        await writeDbPresence(hash);
        dbOk = true;
      } catch (dbErr) {
        const m = dbErr instanceof Error ? dbErr.message : 'DB presence failed';
        broadcastError = broadcastError ? `${broadcastError}; ${m}` : m;
      }

      if (broadcastOk || dbOk) {
        markRestSuccess(true);
        return true;
      }
      markRestFailure(broadcastError);
      return false;
    } catch (err) {
      markRestFailure(err instanceof Error ? err.message : 'REST heartbeat failed');
      return false;
    } finally {
      heartbeatInFlight = false;
    }
  }

  function stopRelayLoops() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    restConnected = false;
    consecutiveRestFailures = 0;
    lastHeartbeatSuccessAt = 0;
    updateStatusPill();
  }

  async function startRelayLoops() {
    config = loadConfig();
    if (!tabRelayActive) {
      stopRelayLoops();
      return;
    }
    tokenHash = await sha256Hex(config.pairingToken);
    if (!config.enabled || !isPairedConfig(config) || !tokenHash) {
      stopRelayLoops();
      return;
    }

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!tabRelayActive || !config.enabled || !isPairedConfig(config)) return;
      // Background tabs may throttle timers; also trigger heartbeat if overdue
      if (Date.now() - lastHeartbeatSuccessAt >= HEARTBEAT_INTERVAL_MS) {
        void sendRestHeartbeat();
      }
      void pollQueuedJobs();
    }, POLL_INTERVAL_MS);

    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (!tabRelayActive || !config.enabled || !isPairedConfig(config)) return;
      void sendRestHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);

    updateStatusPill();
    void sendRestHeartbeat(true);
    void pollQueuedJobs();
  }

  // ---- Hardened Gemini Web DOM Selectors & Automation ----

  const RESPONSE_WRAPPER_FALLBACKS = [
    'model-response',
    '.response-container',
    'article[data-turn="model"]',
    '[data-message-author-role="model"]',
    'message-content',
  ];

  const ANSWER_BODY_SELECTORS = [
    '.markdown-main-panel',
    'message-content .markdown',
    '.markdown',
    '.model-response-text',
    'message-content',
  ];

  const ACTION_BUTTON_SELECTORS = [
    'button[aria-label*="Copy"]',
    'button[aria-label*="Good response"]',
    'button[aria-label*="Bad response"]',
    'button[aria-label*="Redo"]',
    'button[aria-label*="Modify"]',
    'button[aria-label*="Share"]',
    'button[aria-label*="More"]',
    'button[data-test-id*="copy"]',
    'button[aria-label*="Thumbs up" i]',
    'button[aria-label*="Thumbs down" i]',
    'button[aria-label*="Copy response" i]',
    'button[mattooltip*="Copy" i]',
    'button[mattooltip*="Good response" i]',
    'mat-icon[fonticon="thumb_up"]',
    'mat-icon[data-mat-icon-name="thumb_up"]',
    'message-actions button',
    '.response-footer button',
    'copy-button button',
  ].join(', ');

  const OVERLAY_MENU_SELECTORS = [
    'cdk-overlay-container .cdk-overlay-pane [role="menu"]',
    'cdk-overlay-container .cdk-overlay-pane [role="listbox"]',
    'cdk-overlay-container .cdk-overlay-pane .mat-mdc-menu-panel',
    'cdk-overlay-container .cdk-overlay-pane',
    'cdk-overlay-container',
    '.cdk-overlay-pane [role="menu"]',
    '.cdk-overlay-pane [role="listbox"]',
    '.cdk-overlay-pane .mat-mdc-menu-panel',
    '.cdk-overlay-pane',
    '[role="menu"]',
    '[role="listbox"]',
    '.mat-mdc-menu-panel',
  ];

  const COMPOSER_FALLBACK_SELECTORS = [
    'rich-textarea div[contenteditable="true"]',
    'rich-textarea [contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    'div[role="textbox"][contenteditable="true"]',
    '[contenteditable="true"][aria-label*="prompt" i]',
    '[contenteditable="true"][aria-label*="Gemini" i]',
    '[contenteditable="true"][data-placeholder]',
    'textarea[aria-label*="Enter a prompt" i]',
    'textarea[placeholder*="Ask" i]',
  ].join(', ');

  const SEND_BUTTON_FALLBACK_SELECTORS = [
    'button[aria-label*="Send message" i]',
    'button[aria-label="Send"]',
    'button.send-button',
    'button[data-test-id*="send"]',
    'button[mattooltip*="Send" i]',
    'button[title*="Send" i]',
  ].join(', ');

  const TEMP_CHAT_FALLBACK_SELECTORS = [
    'button[data-test-id="temp-chat-button"]',
    'button[data-test-id*="temporary-chat"]',
    'button[data-test-id*="temp-chat"]',
    'a[data-test-id*="temporary-chat"]',
    'button[aria-label*="Temporary chat" i]',
    'a[aria-label*="Temporary chat" i]',
    'button[mattooltip*="Temporary chat" i]',
    'button[title*="Temporary chat" i]',
  ].join(', ');

  const NEW_CHAT_FALLBACK_SELECTORS = [
    '[data-test-id="new-chat-button"]',
    'button[data-test-id*="new-chat"]',
    'a[data-test-id*="new-chat"]',
    'button[aria-label*="New chat" i]',
    'a[aria-label*="New chat" i]',
    'button[mattooltip*="New chat" i]',
    'a[mattooltip*="New chat" i]',
    'button[title*="New chat" i]',
    'a[title*="New chat" i]',
    'a[href="/app"]',
    'a[href^="/app?"]',
  ].join(', ');

  const MODEL_PICKER_FALLBACK_SELECTORS = [
    'button[data-test-id="bard-mode-menu-button"]',
    'bard-mode-switcher button',
    'input-area-v2 bard-mode-switcher button',
    '.input-area-container bard-mode-switcher button',
    '.input-area bard-mode-switcher button',
    'model-picker button',
    'button[aria-label*="Switch model" i]',
    'button[aria-label*="Choose your model" i]',
    'button[aria-label*="Select model" i]',
    'button[aria-label*="Open mode picker" i]',
    'button[aria-label*="mode picker" i]',
    'button[aria-label*="model picker" i]',
    '[data-test-id*="model-selector"] button',
    '[data-test-id*="mode-switcher"] button',
    '[data-test-id*="bard-mode"] button',
  ].join(', ');

  const THINKING_PICKER_FALLBACK_SELECTORS = [
    'button[aria-label*="Thinking level" i]',
    'button[aria-label*="Thinking depth" i]',
    'button[aria-label*="Reasoning level" i]',
    'button[aria-label*="Reasoning" i]',
    'button[data-test-id*="thinking-level"]',
    'button[data-test-id*="thinking"]',
    'input-area-v2 button[aria-label*="Thinking" i]',
    '.input-area-container button[aria-label*="Thinking" i]',
    '.input-area button[aria-label*="Thinking" i]',
  ].join(', ');

  const OVERLAY_OPTION_FALLBACK_SELECTORS = [
    '[role="menuitem"]',
    '[role="menuitemradio"]',
    '[role="option"]',
    'mat-option',
    '[role="radio"]',
    'button.mat-mdc-menu-item',
    '[data-test-id*="bard-mode-option"]',
    '.mat-mdc-menu-item',
    '.mat-mdc-option',
  ].join(', ');

  const CANONICAL_MODEL_DISPLAY = {
    gemini_auto: 'Auto',
    hydrogen: 'Hydrogen',
    neon: 'Neon',
    carbon: 'Carbon',
  };

  const MODEL_ALIAS_MAP = {
    gemini_auto: ['Auto', 'Gemini Auto', 'Gemini 4 Auto'],
    hydrogen: ['Hydrogen', 'Gemini 4 Hydrogen', 'Gemini Hydrogen', 'Fast'],
    neon: ['Neon', 'Gemini 4 Neon', 'Gemini Neon', 'Thinking'],
    carbon: ['Carbon', 'Gemini 4 Carbon', 'Gemini Carbon', 'Pro'],
  };

  const THINKING_ALIAS_MAP = {
    low: ['Low'],
    medium: ['Medium'],
    high: ['High'],
    xhigh: ['XHigh', 'xHigh'],
  };

  const KNOWN_MODEL_BUTTON_REGEX =
    /\b(auto|hydrogen|neon|carbon|gemini\s*4|gemini\s*3|gemini\s*2)\b/i;

  const NON_MODEL_BUTTON_REGEX =
    /\b(send|stop|upload|add files|attach|microphone|mic|voice|tools|canvas|deep research|new chat|temporary chat|settings|help|menu|account|close|cancel|copy|redo|share|more|image|video)\b/i;

  const ICON_LIGATURE_REGEX =
    /\b(arrow_drop_down|expand_more|keyboard_arrow_down|keyboard_arrow_up|check|check_circle|chevron_right|chevron_left|lock|lock_outline|workspace_premium|auto_awesome|bolt|spark|sparkles|star|verified|info|help_outline|close)\b/gi;

  const LOCKED_TEXT_REGEX =
    /\b(upgrade|ultra required|get ultra|subscribe|subscription required|locked|unavailable|not available|limit reached|try again later|pro only|ultra only)\b/i;

  const RATE_LIMIT_TEXT_REGEX =
    /(you(?:'|’)ve reached (?:your|the) (?:usage |message |model )?limit|reached your limit|usage limit|too many requests|quota exceeded|limit resets|temporarily unavailable due to high demand|try again (?:later|in \d+))/i;

  function splitSelectorList(selectorList) {
    if (!selectorList) return [];
    return String(selectorList)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function mergeSelectorLists(...lists) {
    const seen = new Set();
    const merged = [];
    for (const list of lists) {
      for (const sel of splitSelectorList(list)) {
        if (!seen.has(sel)) {
          seen.add(sel);
          merged.push(sel);
        }
      }
    }
    return merged.join(', ');
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    return true;
  }


  // ---- Shadow-DOM-aware deep querying + resilient composer/send discovery ----
  // Gemini's Angular components render in the Light DOM, so direct querySelectorAll is the hot path.
  // Shadow roots are only walked as a rare fallback (cached, never a full-tree walk per tick).
  let lightOnlyDepth = 0;
  let shadowRootCache = { at: 0, roots: [] };
  const SHADOW_CACHE_TTL_MS = 10_000;

  function queryAllLight(root, selector) {
    try {
      return Array.from((root || document).querySelectorAll(selector));
    } catch {
      return [];
    }
  }

  function getCachedShadowRoots() {
    const now = Date.now();
    if (now - shadowRootCache.at >= SHADOW_CACHE_TTL_MS) {
      const roots = [];
      const walk = (node) => {
        let all = [];
        try {
          all = node.querySelectorAll('*');
        } catch {
          return;
        }
        for (const el of all) {
          if (el.shadowRoot) {
            roots.push(el.shadowRoot);
            walk(el.shadowRoot);
          }
        }
      };
      walk(document);
      shadowRootCache = { at: now, roots };
    }
    return shadowRootCache.roots.filter((r) => r.host && r.host.isConnected);
  }

  function queryAllDeep(root, selector) {
    const direct = queryAllLight(root, selector);
    if (direct.length > 0 || lightOnlyDepth > 0) return direct;
    const base = root || document;
    const out = [];
    const seen = new Set();
    const consider = (sr) => {
      for (const el of queryAllLight(sr, selector)) {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    };
    if (base.shadowRoot) consider(base.shadowRoot);
    for (const sr of getCachedShadowRoots()) {
      if (base === document || base.nodeType === 9 || (base.contains && base.contains(sr.host))) {
        consider(sr);
      }
    }
    return out;
  }

  function runLightOnly(fn) {
    lightOnlyDepth++;
    try {
      return fn();
    } finally {
      lightOnlyDepth--;
    }
  }

  // Try the cheap Light-DOM path first; only fall back to the shadow-root-aware path when it finds nothing.
  function lightFirst(fn) {
    const r = runLightOnly(fn);
    const ok = Array.isArray(r) ? r.length > 0 : Boolean(r);
    return ok ? r : fn();
  }

  function isUsableElement(el) {
    if (!el || !el.isConnected) return false;
    let style;
    try {
      style = window.getComputedStyle(el);
    } catch {
      return false;
    }
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (document.hidden) return true; // background tab: layout may be throttled
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0 && el.getClientRects().length === 0) return false;
    return true;
  }

  const MARGINMD_OVERLAY_SELECTOR = '#marginmd-relay-status-pill, #marginmd-relay-modal-backdrop';
  const MAIN_WORKSPACE_SELECTOR = 'bard-sidenav-content, chat-window, input-area-v2, rich-textarea';
  const FOREIGN_AREA_SELECTOR =
    '#marginmd-relay-status-pill, #marginmd-relay-modal-backdrop, side-navigation-v2, mat-sidenav, nav, [role="search"], [role="navigation"]';

  function deepIsMarginMdOverlay(el) {
    let node = el;
    while (node) {
      if (node.nodeType === 1 && node.closest && node.closest(MARGINMD_OVERLAY_SELECTOR)) {
        return true;
      }
      node = node.parentNode || node.host || null;
    }
    return false;
  }

  function isInRichTextarea(el) {
    let node = el;
    while (node) {
      if (node.nodeType === 1) {
        if (node.tagName === 'RICH-TEXTAREA' || (node.closest && node.closest('rich-textarea'))) {
          return true;
        }
      }
      node = node.parentNode || node.host || null;
    }
    return false;
  }

  function isForeignComposerArea(el) {
    if (!el || !el.closest) return false;
    if (el.closest(MARGINMD_OVERLAY_SELECTOR)) return true;
    if (el.closest(MAIN_WORKSPACE_SELECTOR)) return false;
    return !!el.closest(FOREIGN_AREA_SELECTOR);
  }

  function deepClosestForeign(el) {
    // closest() does not cross shadow boundaries; walk host chain manually.
    let node = el;
    let inMainWorkspace = false;
    while (node) {
      if (node.nodeType === 1 && node.closest) {
        if (node.closest(MARGINMD_OVERLAY_SELECTOR)) return true;
        if (node.closest(MAIN_WORKSPACE_SELECTOR)) {
          inMainWorkspace = true;
        } else if (!inMainWorkspace && isForeignComposerArea(node)) {
          return true;
        }
      }
      node = node.parentNode || node.host || null;
    }
    return false;
  }

  const DEEP_COMPOSER_PRIORITY = [
    'rich-textarea .ql-editor[contenteditable="true"]',
    'rich-textarea [contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    'div[role="textbox"][contenteditable="true"]',
  ];
  const COMPOSER_HINT_REGEX = /ask|prompt|gemini|message/i;
  const COMPOSER_CANDIDATE_SELECTOR =
    '[contenteditable]:not([contenteditable="false"]), textarea, [role="textbox"]';
  const COMPOSER_CONTAINER_SELECTOR =
    'rich-textarea, input-area-v2, .text-input-field, [data-placeholder]';

  function isEditableEl(el) {
    return (
      !!el &&
      (el.isContentEditable === true ||
        el.tagName === 'TEXTAREA' ||
        (el.getAttribute && el.getAttribute('role') === 'textbox'))
    );
  }

  function isEditableCandidate(el) {
    return isEditableEl(el) && isUsableElement(el) && !deepClosestForeign(el);
  }

  function isFocusedEditableEl(el) {
    return !!el && (el.isContentEditable === true || el.tagName === 'TEXTAREA');
  }

  function deepActiveElement() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  function resolveEditableFromElement(el) {
    if (!el || el === document.body || el === document.documentElement) return null;
    if (isFocusedEditableEl(el) && !deepClosestForeign(el)) return el;
    const inner = queryAllDeep(el, COMPOSER_CANDIDATE_SELECTOR).find(
      (child) => isFocusedEditableEl(child) && !deepClosestForeign(child)
    );
    return inner || null;
  }

  async function findComposerByContainerFocusAsync() {
    const containers = queryAllDeep(document, COMPOSER_CONTAINER_SELECTOR).filter(
      (el) => isUsableElement(el) && !deepClosestForeign(el)
    );
    for (const c of containers) {
      try {
        if (typeof c.click === 'function') c.click();
        if (typeof c.focus === 'function') c.focus();
      } catch {
        // Ignore
      }
      await sleep(150);
      const deepHit = resolveEditableFromElement(deepActiveElement());
      if (deepHit) return deepHit;
      const docHit = resolveEditableFromElement(document.activeElement);
      if (docHit) return docHit;
    }
    return null;
  }

  function findComposerDeepImpl(selectors) {
    const custom = splitSelectorList((selectors && selectors.composer) || '');
    const fallbackSels = splitSelectorList(COMPOSER_FALLBACK_SELECTORS);
    for (const sel of [...DEEP_COMPOSER_PRIORITY, ...custom, ...fallbackSels]) {
      const hit = queryAllDeep(document, sel).find(
        (el) => isUsableElement(el) && !deepClosestForeign(el)
      );
      if (hit) return hit;
    }
    const candidates = queryAllDeep(document, COMPOSER_CANDIDATE_SELECTOR).filter(
      (el) => isEditableCandidate(el)
    );
    const hinted = candidates.find((el) => {
      const hint = [
        el.getAttribute('aria-label'),
        el.getAttribute('placeholder'),
        el.getAttribute('data-placeholder'),
      ]
        .filter(Boolean)
        .join(' ');
      return COMPOSER_HINT_REGEX.test(hint);
    });
    if (hinted) return hinted;
    let best = null;
    let bestArea = -1;
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        best = el;
        bestArea = area;
      }
    }
    if (best) return best;

    const activeHit =
      resolveEditableFromElement(deepActiveElement()) ||
      resolveEditableFromElement(document.activeElement);
    if (activeHit) return activeHit;

    // Last-resort guarantee: never return null when rich-textarea / .ql-editor / [contenteditable]
    // exists outside MarginMD's own pill/modal, even if an ancestor or zero-rect quirk filtered it out.
    const lastResortPool = queryAllDeep(
      document,
      'rich-textarea [contenteditable]:not([contenteditable="false"]), rich-textarea textarea, .ql-editor, [contenteditable]:not([contenteditable="false"])'
    ).filter((el) => el && el.isConnected && isEditableEl(el) && !deepIsMarginMdOverlay(el));

    if (lastResortPool.length > 0) {
      let bestFallback = null;
      let bestScore = -Infinity;
      for (const el of lastResortPool) {
        let score = 0;
        if (isUsableElement(el)) score += 1000;
        if (isInRichTextarea(el)) score += 500;
        if (!deepClosestForeign(el)) score += 250;
        if (el.classList && el.classList.contains('ql-editor')) score += 150;
        const hint = [
          el.getAttribute && el.getAttribute('aria-label'),
          el.getAttribute && el.getAttribute('placeholder'),
          el.getAttribute && el.getAttribute('data-placeholder'),
        ]
          .filter(Boolean)
          .join(' ');
        if (COMPOSER_HINT_REGEX.test(hint)) score += 100;
        try {
          const r = el.getBoundingClientRect();
          score += Math.min(99, Math.max(0, (r.width * r.height) / 1000));
        } catch {
          // Ignore
        }
        if (score > bestScore) {
          bestScore = score;
          bestFallback = el;
        }
      }
      if (bestFallback) return bestFallback;
    }

    return null;
  }

  function findComposerDeep(selectors) {
    return lightFirst(() => findComposerDeepImpl(selectors));
  }

  async function waitForComposer(selectors, timeoutMs = 6000, intervalMs = 150) {
    const deadline = Date.now() + timeoutMs;
    let triedContainerFocus = false;
    while (true) {
      const el = findComposerDeep(selectors);
      if (el) return el;
      if (!triedContainerFocus) {
        triedContainerFocus = true;
        const focused = await findComposerByContainerFocusAsync();
        if (focused) return focused;
      }
      if (Date.now() >= deadline) return null;
      await sleep(intervalMs);
    }
  }

  function findSendButtonDeepImpl(selectors) {
    const buttons = queryAllDeep(document, 'button, [role="button"]').filter(
      (b) => isUsableElement(b) && !deepClosestForeign(b)
    );
    const isSend = (b) => {
      const label = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('mattooltip') || ''}`;
      if (/send|submit/i.test(label)) return true;
      if (b.matches && b.matches('button.send-button, .send-button')) return true;
      return !!b.querySelector(
        'mat-icon[data-mat-icon-name="send"], mat-icon[fonticon="send"], .send-button-icon'
      );
    };
    const matches = buttons.filter(isSend);
    const enabled = matches.find(
      (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true'
    );
    return enabled || findSendButton(selectors) || matches[0] || null;
  }

  function findSendButtonDeep(selectors) {
    return lightFirst(() => findSendButtonDeepImpl(selectors));
  }

  function composerDiagnosticTail() {
    let ceCount = 0;
    let taCount = 0;
    let richCount = 0;
    let details = '';
    try {
      const allCandidates = queryAllDeep(
        document,
        'rich-textarea, .ql-editor, [contenteditable]:not([contenteditable="false"]), textarea, [role="textbox"]'
      );
      ceCount = allCandidates.filter(
        (el) => el.isContentEditable === true || el.getAttribute('role') === 'textbox'
      ).length;
      taCount = queryAllDeep(document, 'textarea').length;
      richCount = queryAllDeep(document, 'rich-textarea').length;
      const diagEntries = allCandidates.slice(0, 8).map((el) => {
        const tag = (el.tagName || '').toLowerCase();
        const cls =
          typeof el.className === 'string'
            ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.')
            : '';
        const idPart = cls ? `${tag}.${cls}` : tag;
        const reasons = [];
        if (!el.isConnected) reasons.push('disconnected');
        if (!isEditableEl(el)) reasons.push('not-editable');
        if (deepIsMarginMdOverlay(el)) reasons.push('marginmd-overlay');
        else if (deepClosestForeign(el)) reasons.push('foreign');
        let style = null;
        try {
          style = window.getComputedStyle(el);
        } catch {
          reasons.push('no-style');
        }
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
          reasons.push(`css:${style.display === 'none' ? 'none' : 'hidden'}`);
        }
        if (!document.hidden) {
          try {
            const r = el.getBoundingClientRect();
            if (r.width <= 0 && r.height <= 0 && el.getClientRects().length === 0) {
              reasons.push('zero-rect');
            }
          } catch {
            reasons.push('no-rect');
          }
        }
        return `${idPart}(${reasons.length > 0 ? reasons.join(',') : 'ok'})`;
      });
      if (diagEntries.length > 0) {
        details = ` cands=[${diagEntries.join('; ')}]`;
      }
    } catch {
      // Ignore
    }
    return `[url=${location.href} hidden=${document.hidden} ce=${ceCount} ta=${taCount} rich=${richCount} v=${SCRIPT_VERSION}${details}]`;
  }

  function queryFirstVisible(selectorList, root = document) {
    for (const sel of splitSelectorList(selectorList)) {
      try {
        const els = Array.from(root.querySelectorAll(sel));
        const vis = els.find((el) => isElementVisible(el));
        if (vis) return vis;
      } catch {
        // Ignore invalid CSS selector
      }
    }
    return null;
  }

  function queryAllCombined(selectorList, root = document) {
    for (const sel of splitSelectorList(selectorList)) {
      try {
        const found = Array.from(root.querySelectorAll(sel));
        if (found.length > 0) return found;
      } catch {
        // Ignore invalid CSS selector
      }
    }
    return [];
  }

  function queryAllVisible(selectorList, root = document) {
    const out = [];
    const seen = new Set();
    for (const sel of splitSelectorList(selectorList)) {
      try {
        const found = Array.from(root.querySelectorAll(sel));
        for (const el of found) {
          if (!seen.has(el) && isElementVisible(el)) {
            seen.add(el);
            out.push(el);
          }
        }
      } catch {
        // Ignore invalid CSS selector
      }
    }
    return out;
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function cleanLabel(raw, fallback = '') {
    const text = String(raw || '')
      .replace(ICON_LIGATURE_REGEX, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return fallback;
    return text.length > 48 ? text.slice(0, 48).trim() : text;
  }

  function extractVisibleTextWithoutIcons(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    try {
      clone
        .querySelectorAll('mat-icon, svg, [aria-hidden="true"], .mat-ripple, .cdk-visually-hidden')
        .forEach((n) => n.remove());
    } catch {
      // Ignore
    }
    return (clone.textContent || '').replace(/\u00a0/g, ' ');
  }

  function findSendButton(selectors) {
    const combined = mergeSelectorLists(
      selectors && selectors.sendButton,
      SEND_BUTTON_FALLBACK_SELECTORS
    );
    const direct = queryFirstVisible(combined);
    if (direct) return direct;

    // Handle <button><mat-icon data-mat-icon-name="send">...</mat-icon></button>
    try {
      const sendIcons = Array.from(
        document.querySelectorAll(
          'mat-icon[data-mat-icon-name="send"], mat-icon[fonticon="send"], .send-button-icon'
        )
      );
      for (const icon of sendIcons) {
        const btn = icon.closest('button');
        if (btn && isElementVisible(btn)) return btn;
      }
    } catch {
      // Ignore
    }
    return null;
  }

  function deepIsInsideNavOrMarginMd(el) {
    let node = el;
    let inAllowedArea = false;
    while (node) {
      if (node.nodeType === 1 && node.closest) {
        if (node.closest(MARGINMD_OVERLAY_SELECTOR)) return true;
        if (
          node.closest(
            'bard-mode-switcher, input-area-v2, rich-textarea, chat-window, bard-sidenav-content, cdk-overlay-container, .cdk-overlay-pane'
          )
        ) {
          inAllowedArea = true;
        } else if (
          !inAllowedArea &&
          node.closest('side-navigation-v2, side-navigation-content, mat-sidenav, nav, [role="navigation"], [role="search"]')
        ) {
          return true;
        }
      }
      node = node.parentNode || node.host || null;
    }
    return false;
  }

  function getComposerRootDeep() {
    const candidates = queryAllDeep(
      document,
      'input-area-v2, .input-area-container, .input-area, .input-box-container, form'
    ).filter((el) => isUsableElement(el) && !deepIsInsideNavOrMarginMd(el));
    return candidates[0] || document;
  }

  function normalizeCanonicalModelDisplay(raw) {
    const cleaned = cleanLabel(raw, '');
    if (!cleaned) return '';
    const stripped = cleaned
      .replace(/^(?:switch|choose|select|change|open|current)\s+(?:your\s+)?(?:model|mode)(?:\s+picker)?(?:\s*[:\-–—]|\s+from)?\s*/i, '')
      .replace(/\s*(?:model|mode)\s+picker\s*$/i, '')
      .trim();
    if (!stripped || NON_MODEL_BUTTON_REGEX.test(stripped)) return '';
    if (/^(low|medium|high|xhigh|x-high)$/i.test(stripped)) return '';
    if (/^(?:gemini\s*(?:4\s*)?)?auto(?:\s+smart)?$/i.test(stripped)) return 'Auto';
    if (/^(?:gemini\s*(?:4\s*)?)?hydrogen$/i.test(stripped)) return 'Hydrogen';
    if (/^(?:gemini\s*(?:4\s*)?)?neon$/i.test(stripped)) return 'Neon';
    if (/^(?:gemini\s*(?:4\s*)?)?carbon$/i.test(stripped)) return 'Carbon';
    const canonicalToken = stripped.match(/\b(Auto|Hydrogen|Neon|Carbon)\b/i);
    if (canonicalToken && stripped.length <= 28) {
      const tok = canonicalToken[1].toLowerCase();
      return tok.charAt(0).toUpperCase() + tok.slice(1);
    }
    return stripped;
  }

  function parsePrimaryModelLabel(el) {
    if (!el) return '';
    const rawVisible = extractVisibleTextWithoutIcons(el);
    const lines = String(rawVisible || '')
      .split(/\r?\n/)
      .map((l) => cleanLabel(l, ''))
      .filter(Boolean);
    for (const line of lines) {
      const normalized = normalizeCanonicalModelDisplay(line);
      if (normalized) return normalized;
    }
    const aria = el.getAttribute ? el.getAttribute('aria-label') || '' : '';
    if (aria) {
      const normalizedAria = normalizeCanonicalModelDisplay(aria);
      if (normalizedAria) return normalizedAria;
    }
    return '';
  }

  function isLikelyModelPickerButton(btn) {
    if (!btn || !isUsableElement(btn) || deepIsInsideNavOrMarginMd(btn)) return false;
    const rawVisible = cleanLabel(extractVisibleTextWithoutIcons(btn), '');
    const rawAria = cleanLabel((btn.getAttribute && btn.getAttribute('aria-label')) || '', '');
    const combined = `${rawVisible} ${rawAria}`.trim();
    if (!combined || rawVisible.length > 44) return false;
    if (NON_MODEL_BUTTON_REGEX.test(rawVisible || rawAria)) return false;
    if (/^(low|medium|high|xhigh|x-high)$/i.test(rawVisible)) return false;
    const primary = parsePrimaryModelLabel(btn);
    if (primary && KNOWN_MODEL_BUTTON_REGEX.test(primary)) return true;
    if (/\b(switch model|choose your model|select model|mode picker|model picker|bard-mode)\b/i.test(rawAria)) {
      return true;
    }
    return false;
  }

  function findModelPickerButtonImpl(selectors) {
    const combined = mergeSelectorLists(
      selectors && selectors.modelPickerButton,
      MODEL_PICKER_FALLBACK_SELECTORS
    );
    const directCandidates = queryAllDeep(document, combined).filter(
      (el) => isUsableElement(el) && !deepIsInsideNavOrMarginMd(el)
    );
    // Prefer a direct selector match inside the composer bar / bard-mode-switcher
    const directInComposer = directCandidates.find(
      (el) =>
        isLikelyModelPickerButton(el) ||
        Boolean(el.closest && el.closest('bard-mode-switcher, input-area-v2, .input-area-container'))
    );
    if (directInComposer) return directInComposer;
    if (directCandidates.length > 0) return directCandidates[0];

    // 1. Scan compact buttons in the composer bar (e.g. next to the mic showing Auto/Hydrogen/Neon/Carbon)
    const composerRoot = getComposerRootDeep();
    const composerButtons = queryAllDeep(composerRoot, 'button, [role="button"]').filter(
      (el) => isUsableElement(el) && !deepIsInsideNavOrMarginMd(el)
    );
    for (const btn of composerButtons) {
      const primary = parsePrimaryModelLabel(btn);
      if (primary && /^(Auto|Hydrogen|Neon|Carbon)$/i.test(primary)) {
        return btn;
      }
    }
    for (const btn of composerButtons) {
      if (isLikelyModelPickerButton(btn)) {
        return btn;
      }
    }

    // 2. Fallback: popup menu/listbox buttons anywhere outside sidebar nav / MarginMD overlay
    const popupButtons = queryAllDeep(
      document,
      'button[aria-haspopup="menu"], button[aria-haspopup="listbox"], bard-mode-switcher button'
    ).filter((el) => isUsableElement(el) && !deepIsInsideNavOrMarginMd(el));
    for (const btn of popupButtons) {
      if (isLikelyModelPickerButton(btn)) return btn;
    }

    return null;
  }

  function findModelPickerButton(selectors) {
    return lightFirst(() => findModelPickerButtonImpl(selectors));
  }

  function normalizeThinkingDisplay(raw) {
    const clean = cleanLabel(raw, '');
    if (!clean) return null;
    const m = clean.match(/\b(xhigh|x-high|high|medium|low)\b/i);
    if (!m) return null;
    const tok = m[1].toLowerCase();
    if (tok === 'xhigh' || tok === 'x-high') return 'XHigh';
    if (tok === 'high') return 'High';
    if (tok === 'medium') return 'Medium';
    if (tok === 'low') return 'Low';
    return null;
  }

  function findThinkingPickerButtonImpl(selectors) {
    const modelBtn = findModelPickerButton(selectors);
    const isSameOrNestedInModelBtn = (btn) =>
      Boolean(modelBtn && (modelBtn === btn || modelBtn.contains(btn) || btn.contains(modelBtn)));

    const combined = mergeSelectorLists(
      selectors && selectors.thinkingPickerButton,
      THINKING_PICKER_FALLBACK_SELECTORS
    );
    const directCandidates = queryAllDeep(document, combined).filter(
      (btn) =>
        isUsableElement(btn) &&
        !deepIsInsideNavOrMarginMd(btn) &&
        !isSameOrNestedInModelBtn(btn)
    );
    for (const btn of directCandidates) {
      const vis = cleanLabel(extractVisibleTextWithoutIcons(btn), '');
      const aria = cleanLabel((btn.getAttribute && btn.getAttribute('aria-label')) || '', '');
      // Guard against matching a "Show thinking" toggle inside a model response
      if (/\b(show|hide)\s+thinking\b/i.test(`${vis} ${aria}`)) continue;
      if (btn.closest && btn.closest('model-response, model-thoughts, .thoughts-container')) continue;
      if (
        normalizeThinkingDisplay(vis) ||
        normalizeThinkingDisplay(aria) ||
        /\b(thinking\s+(?:level|depth|budget|effort)|reasoning\s+(?:level|effort))\b/i.test(aria)
      ) {
        return btn;
      }
    }

    const composerRoot = getComposerRootDeep();
    const buttons = queryAllDeep(composerRoot, 'button, [role="button"]').filter(
      (btn) =>
        isUsableElement(btn) &&
        !deepIsInsideNavOrMarginMd(btn) &&
        !isSameOrNestedInModelBtn(btn)
    );
    for (const btn of buttons) {
      if (btn.closest && btn.closest('model-response, model-thoughts, .thoughts-container')) continue;
      const visibleTxt = cleanLabel(extractVisibleTextWithoutIcons(btn), '');
      const ariaTxt = cleanLabel((btn.getAttribute && btn.getAttribute('aria-label')) || '', '');
      if (/\b(show|hide)\s+thinking\b/i.test(`${visibleTxt} ${ariaTxt}`)) continue;
      if (
        /^(low|medium|high|xhigh|x-high)$/i.test(visibleTxt) ||
        /\b(thinking|reasoning)\s*[:-]?\s*(low|medium|high|xhigh)\b/i.test(`${visibleTxt} ${ariaTxt}`) ||
        /\b(thinking\s+(?:level|depth|effort)|reasoning\s+(?:level|effort))\b/i.test(ariaTxt)
      ) {
        return btn;
      }
    }
    return null;
  }

  function findThinkingPickerButton(selectors) {
    return lightFirst(() => findThinkingPickerButtonImpl(selectors));
  }

  function readActiveModelLabelImpl(selectors) {
    const pickerBtn = findModelPickerButton(selectors);
    if (pickerBtn) {
      const parsed = parsePrimaryModelLabel(pickerBtn);
      if (parsed) return parsed;
    }
    if (selectors && selectors.activeModelLabel) {
      const els = queryAllDeep(document, selectors.activeModelLabel).filter(
        (el) => isUsableElement(el) && !deepIsInsideNavOrMarginMd(el)
      );
      for (const el of els) {
        const parsed = parsePrimaryModelLabel(el);
        if (parsed) return parsed;
      }
    }
    // Never guess 'Auto' or 'Gemini Web' when unreadable
    return '';
  }

  function readActiveModelLabel(selectors) {
    return lightFirst(() => readActiveModelLabelImpl(selectors));
  }

  function readActiveThinkingLabelImpl(selectors) {
    const thinkingBtn = findThinkingPickerButton(selectors);
    if (thinkingBtn) {
      const vis = cleanLabel(extractVisibleTextWithoutIcons(thinkingBtn), '');
      const aria = cleanLabel(
        (thinkingBtn.getAttribute && thinkingBtn.getAttribute('aria-label')) || '',
        ''
      );
      const parsed = normalizeThinkingDisplay(vis) || normalizeThinkingDisplay(aria);
      if (parsed) return parsed;
    }
    if (selectors && selectors.activeThinkingLabel) {
      const modelBtn = findModelPickerButton(selectors);
      const els = queryAllDeep(document, selectors.activeThinkingLabel).filter(
        (el) =>
          isUsableElement(el) &&
          !deepIsInsideNavOrMarginMd(el) &&
          !(el.closest && el.closest('model-response, model-thoughts, .thoughts-container')) &&
          !(modelBtn && (modelBtn === el || modelBtn.contains(el)))
      );
      for (const el of els) {
        const vis = cleanLabel(extractVisibleTextWithoutIcons(el), '');
        const aria = cleanLabel((el.getAttribute && el.getAttribute('aria-label')) || '', '');
        if (/\b(show|hide)\s+thinking\b/i.test(`${vis} ${aria}`)) continue;
        const parsed = normalizeThinkingDisplay(vis) || normalizeThinkingDisplay(aria);
        if (parsed) return parsed;
      }
    }
    return null;
  }

  function readActiveThinkingLabel(selectors) {
    return lightFirst(() => readActiveThinkingLabelImpl(selectors));
  }

  function isPcDefaultModelKey(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    return !clean || clean === 'extension_default' || clean === 'pc_default' || clean === 'tab_default';
  }

  function normalizeStoredModelChoice(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean || clean === 'extension_default' || clean === 'pc_default' || clean === 'tab_default') {
      return 'pc_default';
    }
    if (
      clean === 'auto' ||
      clean === 'gemini-auto' ||
      clean === 'gemini_auto' ||
      clean === 'gemini 4 auto' ||
      clean === 'auto_smart'
    ) {
      return 'gemini_auto';
    }
    if (
      clean === 'hydrogen' ||
      clean === 'gemini-4-hydrogen' ||
      clean === 'gemini-hydrogen' ||
      clean === 'gemini 4 hydrogen'
    ) {
      return 'hydrogen';
    }
    if (
      clean === 'neon' ||
      clean === 'gemini-4-neon' ||
      clean === 'gemini-neon' ||
      clean === 'gemini 4 neon'
    ) {
      return 'neon';
    }
    if (
      clean === 'carbon' ||
      clean === 'gemini-4-carbon' ||
      clean === 'gemini-carbon' ||
      clean === 'gemini 4 carbon'
    ) {
      return 'carbon';
    }
    return 'pc_default';
  }

  function normalizeStoredThinkingChoice(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (
      !clean ||
      clean === 'tab_default' ||
      clean === 'pc_default' ||
      clean === 'extension_default' ||
      clean === 'auto' ||
      clean === 'managed_by_gemini'
    ) {
      return '';
    }
    if (clean === 'low' || clean === 'minimal') return 'low';
    if (clean === 'medium') return 'medium';
    if (clean === 'high' || clean === 'xhigh') return 'high';
    return '';
  }

  function getCanonicalRequestedModelLabel(modelKey, rawFallback = '') {
    if (CANONICAL_MODEL_DISPLAY[modelKey]) return CANONICAL_MODEL_DISPLAY[modelKey];
    const clean = cleanLabel(rawFallback, '');
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Unknown';
  }

  function resolveEffectiveJobModelAndThinking(claimed) {
    const extDefaultModel = normalizeStoredModelChoice(config.defaultModel);
    const extDefaultThinking = normalizeStoredThinkingChoice(config.defaultThinking);

    if (!config.allowAppOverride) {
      return {
        rawRequestedModel: config.defaultModel || 'pc_default',
        requestedModel: extDefaultModel,
        requestedThinking: extDefaultModel === 'gemini_auto' || extDefaultModel === 'pc_default' ? null : extDefaultThinking || null,
      };
    }

    const rawJobModel = String(claimed.requested_model || '').trim();
    const rawJobThinking = claimed.requested_thinking
      ? String(claimed.requested_thinking).trim()
      : '';

    if (isPcDefaultModelKey(rawJobModel)) {
      return {
        rawRequestedModel: rawJobModel || 'pc_default',
        requestedModel: 'pc_default',
        requestedThinking: null,
      };
    }

    const requestedModel = normalizeStoredModelChoice(rawJobModel);
    if (requestedModel === 'gemini_auto' || requestedModel === 'pc_default') {
      return {
        rawRequestedModel: rawJobModel,
        requestedModel,
        requestedThinking: null,
      };
    }

    const requestedThinking = rawJobThinking
      ? normalizeStoredThinkingChoice(rawJobThinking) || null
      : null;

    return {
      rawRequestedModel: rawJobModel,
      requestedModel,
      requestedThinking,
    };
  }

  function normalizeRequestedModelKey(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (isPcDefaultModelKey(clean)) return 'pc_default';
    return normalizeStoredModelChoice(clean);
  }

  function normalizeRequestedThinkingKey(raw) {
    return normalizeStoredThinkingChoice(raw);
  }

  function getModelCandidateLabels(requestedModel, modelLabels) {
    const candidates = [];
    const pushUnique = (val) => {
      const c = cleanLabel(val, '');
      if (!c) return;
      if (!candidates.some((x) => x.toLowerCase() === c.toLowerCase())) {
        candidates.push(c);
      }
    };
    if (CANONICAL_MODEL_DISPLAY[requestedModel]) {
      pushUnique(CANONICAL_MODEL_DISPLAY[requestedModel]);
    }
    if (modelLabels && modelLabels[requestedModel]) {
      pushUnique(modelLabels[requestedModel]);
    }
    const aliases = MODEL_ALIAS_MAP[requestedModel];
    if (Array.isArray(aliases)) {
      for (const a of aliases) pushUnique(a);
    } else if (requestedModel && requestedModel !== 'pc_default') {
      pushUnique(requestedModel.charAt(0).toUpperCase() + requestedModel.slice(1));
    }
    return candidates;
  }

  function getThinkingCandidateLabels(requestedThinking, thinkingLabels) {
    const candidates = [];
    const pushUnique = (val) => {
      const c = cleanLabel(val, '');
      if (!c) return;
      if (!candidates.some((x) => x.toLowerCase() === c.toLowerCase())) {
        candidates.push(c);
      }
    };
    if (thinkingLabels && thinkingLabels[requestedThinking]) {
      pushUnique(thinkingLabels[requestedThinking]);
    }
    const aliases = THINKING_ALIAS_MAP[requestedThinking];
    if (Array.isArray(aliases)) {
      for (const a of aliases) pushUnique(a);
    } else if (requestedThinking) {
      pushUnique(requestedThinking.charAt(0).toUpperCase() + requestedThinking.slice(1));
    }
    return candidates;
  }

  function doesLabelMatchDesired(actualLabel, desiredLabel, { rejectXhigh = false } = {}) {
    const cleanActual = cleanLabel(actualLabel, '').toLowerCase();
    const cleanDesired = cleanLabel(desiredLabel, '').toLowerCase();
    if (!cleanActual || !cleanDesired) return false;
    if (rejectXhigh && /\b(xhigh|x-high|extra\s+high)\b/i.test(cleanActual)) {
      return false;
    }
    if (
      cleanActual === cleanDesired ||
      cleanActual === `gemini ${cleanDesired}` ||
      cleanActual === `gemini 4 ${cleanDesired}`
    ) {
      return true;
    }
    const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');
    return wordRegex.test(cleanActual);
  }

  function doesLabelMatchAny(actualLabel, candidateLabels, opts = {}) {
    if (!actualLabel || !Array.isArray(candidateLabels) || candidateLabels.length === 0) return false;
    return candidateLabels.some((cand) => doesLabelMatchDesired(actualLabel, cand, opts));
  }

  function extractMenuItemInfo(item) {
    const ariaLabel = cleanLabel((item.getAttribute && item.getAttribute('aria-label')) || '', '');
    const titleSelectors = [
      '.mode-title',
      '.title',
      '.label',
      '.option-title',
      '[data-test-id*="title"]',
      '[data-test-id*="name"]',
      '[data-test-id*="label"]',
      'h1',
      'h2',
      'h3',
      'h4',
      'strong',
      '.mat-mdc-menu-item-text > span:first-child',
      '.mat-mdc-menu-item-text > div:first-child',
      '.mdc-list-item__primary-text',
    ];

    let primaryLabel = '';
    for (const sel of titleSelectors) {
      try {
        const sub = item.querySelector(sel);
        if (sub && isUsableElement(sub)) {
          const candidate = cleanLabel(extractVisibleTextWithoutIcons(sub), '');
          if (candidate && candidate.length <= 40) {
            primaryLabel = candidate;
            break;
          }
        }
      } catch {
        // Ignore
      }
    }

    const rawInnerText = (item.innerText || extractVisibleTextWithoutIcons(item) || '').trim();
    const lines = rawInnerText
      .split(/\r?\n/)
      .map((l) => cleanLabel(l, ''))
      .filter(Boolean);

    if (!primaryLabel && lines.length > 0) {
      primaryLabel = lines[0];
    }
    if (!primaryLabel) {
      primaryLabel = ariaLabel;
    }

    const fullText = lines.join(' ') || ariaLabel;

    const hasDisabledAttr =
      Boolean(item.disabled) ||
      (item.getAttribute && item.getAttribute('aria-disabled') === 'true') ||
      (item.classList &&
        (item.classList.contains('mat-mdc-menu-item-disabled') ||
          item.classList.contains('mdc-list-item--disabled') ||
          item.classList.contains('disabled'))) ||
      Boolean(item.closest && item.closest('[aria-disabled="true"], [disabled]'));

    let hasLockIcon = false;
    try {
      const icons = queryAllLight(item, 'mat-icon, svg, [data-mat-icon-name]');
      hasLockIcon = icons.some((ic) => {
        const iconName = (
          (ic.getAttribute && ic.getAttribute('data-mat-icon-name')) ||
          (ic.getAttribute && ic.getAttribute('aria-label')) ||
          ic.textContent ||
          ''
        )
          .trim()
          .toLowerCase();
        return (
          iconName === 'lock' ||
          iconName === 'lock_outline' ||
          iconName.includes('lock') ||
          iconName === 'workspace_premium'
        );
      });
    } catch {
      // Ignore
    }

    // Only judge lock state from the title/aria label; descriptions routinely say "unavailable"/"limit" etc.
    const hasLockedText = LOCKED_TEXT_REGEX.test(primaryLabel) || LOCKED_TEXT_REGEX.test(ariaLabel);
    const testId = String((item.getAttribute && item.getAttribute('data-test-id')) || '').toLowerCase();
    const isLockedOrDisabled = hasDisabledAttr || hasLockIcon || hasLockedText;

    const isSelected =
      (item.getAttribute &&
        (item.getAttribute('aria-checked') === 'true' ||
          item.getAttribute('aria-selected') === 'true' ||
          item.getAttribute('aria-pressed') === 'true')) ||
      Boolean(
        item.classList &&
          (item.classList.contains('mat-mdc-option-active') ||
            item.classList.contains('selected'))
      );

    return {
      el: item,
      primaryLabel,
      ariaLabel,
      fullText,
      testId,
      isLockedOrDisabled,
      isSelected,
    };
  }

  function findVisibleOverlayContainers() {
    const out = [];
    const seen = new Set();
    for (const overlaySel of OVERLAY_MENU_SELECTORS) {
      const containers = queryAllDeep(document, overlaySel).filter(
        (c) => isUsableElement(c) && !deepIsMarginMdOverlay(c)
      );
      for (let i = containers.length - 1; i >= 0; i--) {
        if (!seen.has(containers[i])) {
          seen.add(containers[i]);
          out.push(containers[i]);
        }
      }
    }
    return out;
  }

  function findOpenOverlayMenuItems(itemSelectorList, { includeButtons = true } = {}) {
    const roleSelectors = mergeSelectorLists(itemSelectorList, OVERLAY_OPTION_FALLBACK_SELECTORS);
    const fullSelectors = includeButtons ? mergeSelectorLists(roleSelectors, 'button') : roleSelectors;

    const containers = findVisibleOverlayContainers();
    for (const container of containers) {
      const items = queryAllDeep(container, fullSelectors).filter(
        (el) => isUsableElement(el) && !deepIsMarginMdOverlay(el)
      );
      if (items.length > 0) return items;
    }

    // Direct shadow-piercing scan for role-based menu/listbox options outside nav/MarginMD
    const directOptions = queryAllDeep(document, roleSelectors).filter(
      (el) => isUsableElement(el) && !deepIsInsideNavOrMarginMd(el)
    );
    if (directOptions.length > 0) return directOptions;

    return [];
  }

  async function waitForOpenMenuItems(itemSelectorList, deadlineMs, maxWaitMs = MODEL_MENU_WAIT_MS) {
    const end = Math.min(deadlineMs, Date.now() + maxWaitMs);
    const readLight = () =>
      runLightOnly(() => findOpenOverlayMenuItems(itemSelectorList, { includeButtons: true }));
    while (Date.now() < end) {
      const items = readLight();
      if (items.length > 0) {
        const settle = Math.min(100, Math.max(0, end - Date.now()));
        if (settle > 0) await sleep(settle);
        const again = readLight();
        return again.length > 0 ? again : items;
      }
      await sleep(MODEL_MENU_POLL_MS);
    }
    // Rare shadow-root fallback exactly once, after the cheap Light-DOM polling window expired
    return findOpenOverlayMenuItems(itemSelectorList, { includeButtons: true });
  }

  function findMatchingMenuItem(items, candidateLabels, { rejectXhigh = false } = {}) {
    const infos = items.map(extractMenuItemInfo);
    const unlocked = infos.filter((info) => !info.isLockedOrDisabled);
    const isSafe = (text) => !(rejectXhigh && /\b(xhigh|x-high|extra\s+high)\b/i.test(text));

    const searchList = (list) => {
      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const exact = list.find((info) => {
          const p = info.primaryLabel.toLowerCase();
          return (
            isSafe(p) &&
            (p === cleanDesired || p === `gemini ${cleanDesired}` || p === `gemini 4 ${cleanDesired}`)
          );
        });
        if (exact) return exact;
      }

      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');
        const wordMatch = list.find((info) => {
          const p = info.primaryLabel.toLowerCase();
          return isSafe(p) && wordRegex.test(p);
        });
        if (wordMatch) return wordMatch;
      }

      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');
        const ariaMatch = list.find((info) => {
          const a = info.ariaLabel.toLowerCase();
          return Boolean(a) && isSafe(a) && (a === cleanDesired || wordRegex.test(a));
        });
        if (ariaMatch) return ariaMatch;
      }

      // Title/description text that starts with the model name (e.g. "Hydrogen  Fast all-round help")
      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const startRegex = new RegExp(`^(?:gemini\\s*(?:4\\s*)?)?${escapeRegex(cleanDesired)}\\b`, 'i');
        const startMatch = list.find((info) => isSafe(info.fullText) && startRegex.test(info.fullText));
        if (startMatch) return startMatch;
      }

      // data-test-id hints (e.g. bard-mode-option-hydrogen)
      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase().replace(/\s+/g, '-');
        if (!cleanDesired) continue;
        const idMatch = list.find((info) => info.testId && new RegExp(`(^|[^a-z])${escapeRegex(cleanDesired)}($|[^a-z])`).test(info.testId));
        if (idMatch) return idMatch;
      }

      return null;
    };

    const match = searchList(unlocked);
    const lockedMatch = match ? null : searchList(infos.filter((i) => i.isLockedOrDisabled));

    return { match, lockedMatch, allInfos: infos };
  }

  function triggerSafeClick(el) {
    if (!el || !el.isConnected) return;
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch {
      // Ignore
    }
    let clientX = 0;
    let clientY = 0;
    try {
      const rect = el.getBoundingClientRect();
      clientX = rect.left + rect.width / 2;
      clientY = rect.top + rect.height / 2;
    } catch {
      // Ignore
    }
    const pointerOpts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      buttons: 1,
      clientX,
      clientY,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    };
    const mouseOpts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      buttons: 1,
      clientX,
      clientY,
    };
    try {
      el.dispatchEvent(new PointerEvent('pointerover', pointerOpts));
      el.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
      el.dispatchEvent(new PointerEvent('pointerdown', pointerOpts));
      el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
      el.dispatchEvent(new PointerEvent('pointerup', { ...pointerOpts, buttons: 0 }));
      el.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
    } catch {
      // Fallback to direct click
    }
    try {
      el.click();
    } catch {
      // Ignore
    }
  }

  function closeOpenOverlays({ force = false } = {}) {
    try {
      const hasBackdrop = queryAllDeep(document, '.cdk-overlay-backdrop').some((b) =>
        isElementVisible(b)
      );
      if (!force && !hasBackdrop && findVisibleOverlayContainers().length === 0) {
        return;
      }
      const escDown = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      const escUp = new KeyboardEvent('keyup', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      const target = deepActiveElement() || document.activeElement || document.body || document;
      target.dispatchEvent(escDown);
      target.dispatchEvent(escUp);
      document.dispatchEvent(escDown);
      document.dispatchEvent(escUp);

      const backdrops = queryAllDeep(document, '.cdk-overlay-backdrop').filter((b) =>
        isElementVisible(b)
      );
      for (const backdrop of backdrops) {
        triggerSafeClick(backdrop);
      }

      const remainingOverlays = findVisibleOverlayContainers();
      if (remainingOverlays.length > 0) {
        const safeBg =
          document.querySelector('main') ||
          document.querySelector('header') ||
          document.body;
        if (safeBg && !(safeBg.closest && safeBg.closest('.cdk-overlay-pane'))) {
          safeBg.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 4, clientY: 4 })
          );
          safeBg.dispatchEvent(
            new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: 4, clientY: 4 })
          );
          safeBg.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 4, clientY: 4 })
          );
        }
      }
    } catch {
      // Ignore
    }
  }

  function detectUpgradeModal() {
    try {
      const dialogs = queryAllDeep(
        document,
        '[role="dialog"], mat-dialog-container, .cdk-overlay-pane dialog'
      ).filter((d) => isElementVisible(d) && !deepIsMarginMdOverlay(d));
      for (const dlg of dialogs) {
        const txt = (dlg.textContent || '').trim();
        if (/(upgrade|google ai ultra|google ai pro|subscribe|unlock|plan required)/i.test(txt)) {
          return txt.slice(0, 180);
        }
      }
    } catch {
      // Ignore
    }
    return '';
  }

  async function waitForActiveLabelMatch(readFn, candidateLabels, opts = {}, deadlineMs = 0, maxWaitMs = 900) {
    const end = deadlineMs ? Math.min(deadlineMs, Date.now() + maxWaitMs) : Date.now() + maxWaitMs;
    while (Date.now() < end) {
      const cur = readFn();
      if (cur && doesLabelMatchAny(cur, candidateLabels, opts)) {
        return { matched: true, label: cur };
      }
      await sleep(60);
    }
    const finalLabel = readFn();
    return {
      matched: Boolean(finalLabel && doesLabelMatchAny(finalLabel, candidateLabels, opts)),
      label: finalLabel || '',
    };
  }

  let modelSwitchTriggerText = '';
  let partitionActionAt = 0;

  function recordModelSwitchFailure(reason, details) {
    const seenOpts =
      Array.isArray(details.visibleMenuOptions) && details.visibleMenuOptions.length > 0
        ? details.visibleMenuOptions.join(', ')
        : '';
    const diag = `${reason} (req=${details.requestedModel || 'pc_default'}, active=${details.activeModel || 'unreadable'}, trigger=${details.triggerText || modelSwitchTriggerText || 'none'} items=[${seenOpts}])`;
    lastError = diag.length > 360 ? `${diag.slice(0, 357)}...` : diag;
    recordDiagnosticWarning(diag);
  }

  function summarizeVisibleMenuOptions(infos) {
    if (!Array.isArray(infos)) return [];
    const out = [];
    const seen = new Set();
    for (const info of infos) {
      const lbl = info.primaryLabel || info.ariaLabel || info.fullText;
      if (!lbl) continue;
      const tag = info.isLockedOrDisabled ? `${lbl} [disabled]` : lbl;
      if (!seen.has(tag)) {
        seen.add(tag);
        out.push(tag);
      }
    }
    return out;
  }

  function buildTransparentModelReport({
    rawRequestedModel,
    normalizedRequestedModel,
    detectedModel,
    detectedThinking,
    modelLabels,
  }) {
    const cleanDetectedModel = String(detectedModel || '').trim();
    const cleanDetectedThinking = normalizeThinkingDisplay(detectedThinking);
    const isAutoActive = /^auto$/i.test(cleanDetectedModel);
    const reportedThinking = isAutoActive ? null : cleanDetectedThinking;

    if (isPcDefaultModelKey(rawRequestedModel) || normalizedRequestedModel === 'pc_default') {
      return {
        actualModel: `${cleanDetectedModel || 'Unknown'} (PC default)`,
        actualThinking: reportedThinking,
      };
    }

    const requestedLabel = getCanonicalRequestedModelLabel(
      normalizedRequestedModel,
      rawRequestedModel
    );
    const candidates = getModelCandidateLabels(normalizedRequestedModel, modelLabels);

    if (!cleanDetectedModel) {
      return {
        actualModel: `Unknown (requested ${requestedLabel})`,
        actualThinking: reportedThinking,
      };
    }

    if (doesLabelMatchAny(cleanDetectedModel, candidates)) {
      return {
        actualModel: cleanDetectedModel,
        actualThinking: reportedThinking,
      };
    }

    return {
      actualModel: `${cleanDetectedModel} (fallback from ${requestedLabel})`,
      actualThinking: reportedThinking,
    };
  }

  async function selectThinkingBounded(
    requestedThinking,
    activeModelLabel,
    selectors,
    thinkingLabels,
    deadlineMs,
    diagState
  ) {
    // Never switch thinking when active model is Auto
    if (/^auto$/i.test(String(activeModelLabel || '').trim())) {
      return { actualThinking: null, skipped: true };
    }

    const normThink = normalizeRequestedThinkingKey(requestedThinking);
    const currentBefore = readActiveThinkingLabel(selectors);
    if (!normThink) {
      return { actualThinking: currentBefore, skipped: true };
    }

    const candidates = getThinkingCandidateLabels(normThink, thinkingLabels);
    const rejectXhigh = normThink === 'high';

    if (currentBefore && doesLabelMatchAny(currentBefore, candidates, { rejectXhigh })) {
      return { actualThinking: currentBefore, switched: false };
    }

    const thinkingBtn = findThinkingPickerButton(selectors);
    const openOverlayItems = findOpenOverlayMenuItems(selectors && selectors.thinkingOptionItem, {
      includeButtons: true,
    });

    // If gemini.google.com does not expose any thinking control, return null honestly (do not error or echo)
    if (!thinkingBtn && openOverlayItems.length === 0) {
      return { actualThinking: null, skipped: true };
    }

    const thinkingDeadline = Math.min(deadlineMs, Date.now() + THINKING_STEP_MAX_WAIT_MS);

    if (openOverlayItems.length > 0) {
      const { match, allInfos } = findMatchingMenuItem(openOverlayItems, candidates, {
        rejectXhigh,
      });
      const optsList = summarizeVisibleMenuOptions(allInfos);
      if (optsList.length > 0) diagState.visibleMenuOptions = optsList;

      if (match) {
        if (!match.isSelected) {
          triggerSafeClick(match.el);
          await sleep(Math.min(350, Math.max(0, thinkingDeadline - Date.now())));
        }
        closeOpenOverlays();
        return {
          actualThinking: readActiveThinkingLabel(selectors),
          switched: !match.isSelected,
        };
      }
    }

    if (thinkingBtn) {
      triggerSafeClick(thinkingBtn);
      const menuItems = await waitForOpenMenuItems(
        selectors && selectors.thinkingOptionItem,
        thinkingDeadline,
        Math.max(300, thinkingDeadline - Date.now())
      );

      if (menuItems.length > 0) {
        const { match, allInfos } = findMatchingMenuItem(menuItems, candidates, {
          rejectXhigh,
        });
        const optsList = summarizeVisibleMenuOptions(allInfos);
        if (optsList.length > 0) diagState.visibleMenuOptions = optsList;

        if (match) {
          if (!match.isSelected) {
            triggerSafeClick(match.el);
            await sleep(Math.min(350, Math.max(0, thinkingDeadline - Date.now())));
          }
          closeOpenOverlays();
          return {
            actualThinking: readActiveThinkingLabel(selectors),
            switched: !match.isSelected,
          };
        }
      }

      closeOpenOverlays({ force: true });
    }

    return { actualThinking: readActiveThinkingLabel(selectors), fallback: true };
  }

  async function runModelAndThinkingSelection(
    rawRequestedModel,
    rawRequestedThinking,
    selectors,
    modelLabels,
    thinkingLabels,
    deadlineMs,
    diagState
  ) {
    const requestedModel = normalizeRequestedModelKey(rawRequestedModel);
    const requestedThinking =
      requestedModel === 'gemini_auto' || requestedModel === 'pc_default'
        ? ''
        : normalizeRequestedThinkingKey(rawRequestedThinking);

    // extension_default / pc_default / tab_default -> do NOT touch Gemini Web picker at all
    if (requestedModel === 'pc_default') {
      return {
        detectedModel: readActiveModelLabel(selectors),
        detectedThinking: readActiveThinkingLabel(selectors),
        switched: false,
      };
    }

    modelSwitchTriggerText = '';
    const modelCandidates = getModelCandidateLabels(requestedModel, modelLabels);
    const activeModelBefore = readActiveModelLabel(selectors);
    const modelAlreadyActive = doesLabelMatchAny(activeModelBefore, modelCandidates);

    if (!modelAlreadyActive) {
      const pickerWaitEnd = Math.min(deadlineMs, Date.now() + 1000);
      let pickerBtn = findModelPickerButton(selectors);
      while (!pickerBtn && Date.now() < pickerWaitEnd) {
        await sleep(80);
        pickerBtn = findModelPickerButton(selectors);
      }

      const hydratedModel = readActiveModelLabel(selectors);
      if (!doesLabelMatchAny(hydratedModel, modelCandidates)) {
        if (!pickerBtn) {
          recordModelSwitchFailure('Model picker button not found', {
            requestedModel: getCanonicalRequestedModelLabel(requestedModel, rawRequestedModel),
            activeModel: hydratedModel,
            visibleMenuOptions: [],
          });
          closeOpenOverlays({ force: true });
        } else {
          // Click model trigger; poll the overlay every ~60ms and fail fast (~1.5s total, one re-click)
          modelSwitchTriggerText = cleanLabel(
            extractVisibleTextWithoutIcons(pickerBtn) ||
              (pickerBtn.getAttribute && pickerBtn.getAttribute('aria-label')) ||
              '',
            ''
          );
          const menuDeadline = Math.min(deadlineMs, Date.now() + MODEL_MENU_WAIT_MS);
          let items = [];
          for (let openAttempt = 0; openAttempt < 2; openAttempt++) {
            triggerSafeClick(pickerBtn);
            items = await waitForOpenMenuItems(
              selectors && selectors.modelOptionItem,
              menuDeadline,
              openAttempt === 0 ? 850 : Math.max(200, menuDeadline - Date.now())
            );
            if (items.length > 0) break;
            if (Date.now() >= menuDeadline - 150) break;
            pickerBtn = findModelPickerButton(selectors) || pickerBtn;
          }

          if (items.length === 0) {
            recordModelSwitchFailure('Model menu did not open', {
              requestedModel: getCanonicalRequestedModelLabel(requestedModel, rawRequestedModel),
              activeModel: readActiveModelLabel(selectors),
              visibleMenuOptions: [],
              triggerText: modelSwitchTriggerText,
            });
            closeOpenOverlays({ force: true });
          } else {
            const { match, lockedMatch, allInfos } = findMatchingMenuItem(items, modelCandidates);
            const optsList = summarizeVisibleMenuOptions(allInfos);
            diagState.visibleMenuOptions = optsList;

            if (!match) {
              recordModelSwitchFailure(
                lockedMatch
                  ? 'Requested model is disabled/locked on plan'
                  : 'Requested model not found in menu',
                {
                  requestedModel: getCanonicalRequestedModelLabel(requestedModel, rawRequestedModel),
                  activeModel: readActiveModelLabel(selectors),
                  visibleMenuOptions: optsList,
                }
              );
              closeOpenOverlays({ force: true });
            } else {
              triggerSafeClick(match.el);
              await sleep(Math.min(150, Math.max(0, deadlineMs - Date.now())));

              const upgradePrompt = detectUpgradeModal();
              if (upgradePrompt) {
                recordModelSwitchFailure(`Upgrade modal appeared (${upgradePrompt.slice(0, 70)})`, {
                  requestedModel: getCanonicalRequestedModelLabel(requestedModel, rawRequestedModel),
                  activeModel: readActiveModelLabel(selectors),
                  visibleMenuOptions: optsList,
                });
                closeOpenOverlays({ force: true });
              } else {
                const verification = await waitForActiveLabelMatch(
                  () => readActiveModelLabel(selectors),
                  modelCandidates,
                  {},
                  deadlineMs,
                  1000
                );
                if (!verification.matched) {
                  recordModelSwitchFailure('Model switch did not take effect after click', {
                    requestedModel: getCanonicalRequestedModelLabel(
                      requestedModel,
                      rawRequestedModel
                    ),
                    activeModel: verification.label,
                    visibleMenuOptions: optsList,
                  });
                  closeOpenOverlays({ force: true });
                }
              }
            }
          }
        }
      }
    }

    const activeAfterModel = readActiveModelLabel(selectors);

    // Only attempt thinking switching if a thinking control exists and active model is not Auto
    if (requestedThinking && activeAfterModel && !/^auto$/i.test(activeAfterModel)) {
      await selectThinkingBounded(
        requestedThinking,
        activeAfterModel,
        selectors,
        thinkingLabels,
        deadlineMs,
        diagState
      );
    }

    closeOpenOverlays();
    return {
      detectedModel: readActiveModelLabel(selectors),
      detectedThinking: readActiveThinkingLabel(selectors),
      switched: !modelAlreadyActive,
    };
  }

  async function selectModelAndThinkingSafe(
    rawRequestedModel,
    rawRequestedThinking,
    selectors,
    modelLabels,
    thinkingLabels
  ) {
    const deadlineMs = Date.now() + MODEL_SELECTION_HARD_TIMEOUT_MS;
    const diagState = { visibleMenuOptions: [] };
    let timeoutId = null;

    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        if (diagState.visibleMenuOptions.length === 0) {
          const openItems = findOpenOverlayMenuItems(selectors && selectors.modelOptionItem, {
            includeButtons: true,
          });
          diagState.visibleMenuOptions = summarizeVisibleMenuOptions(
            openItems.map(extractMenuItemInfo)
          );
        }
        recordModelSwitchFailure(`Model switch timed out (${MODEL_SELECTION_HARD_TIMEOUT_MS}ms)`, {
          requestedModel: rawRequestedModel,
          activeModel: readActiveModelLabel(selectors),
          visibleMenuOptions: diagState.visibleMenuOptions,
        });
        closeOpenOverlays({ force: true });
        resolve({
          detectedModel: readActiveModelLabel(selectors),
          detectedThinking: readActiveThinkingLabel(selectors),
          fallback: true,
          timedOut: true,
        });
      }, MODEL_SELECTION_HARD_TIMEOUT_MS);
    });

    try {
      return await Promise.race([
        runModelAndThinkingSelection(
          rawRequestedModel,
          rawRequestedThinking,
          selectors,
          modelLabels,
          thinkingLabels,
          deadlineMs,
          diagState
        ),
        timeoutPromise,
      ]);
    } catch (err) {
      recordModelSwitchFailure(err instanceof Error ? err.message : 'Unexpected model switch error', {
        requestedModel: rawRequestedModel,
        activeModel: readActiveModelLabel(selectors),
        visibleMenuOptions: diagState.visibleMenuOptions,
      });
      closeOpenOverlays({ force: true });
      return {
        detectedModel: readActiveModelLabel(selectors),
        detectedThinking: readActiveThinkingLabel(selectors),
        fallback: true,
      };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      closeOpenOverlays();
    }
  }

  function isTemporaryChatActive() {
    try {
      if (
        document.querySelector(
          '[data-test-id="temporary-chat-banner"], [data-test-id*="temporary-chat-header"], [aria-label*="Temporary chat" i][aria-pressed="true"], .temporary-chat-indicator, .temp-chat-banner'
        )
      ) {
        return true;
      }
      if (/temporary/i.test(window.location.pathname + window.location.search)) {
        return true;
      }
    } catch {
      // Ignore
    }
    return false;
  }

  function getElementControlHints(el) {
    if (!el) return '';
    const parts = [
      el.getAttribute('aria-label') || '',
      el.getAttribute('data-test-id') || '',
      el.getAttribute('mattooltip') || '',
      el.getAttribute('title') || '',
      el.getAttribute('data-tooltip') || '',
      extractVisibleTextWithoutIcons(el) || '',
    ];
    try {
      const icon = el.querySelector('mat-icon, [data-mat-icon-name], [fonticon]');
      if (icon) {
        parts.push(
          icon.getAttribute('data-mat-icon-name') ||
            icon.getAttribute('fonticon') ||
            icon.getAttribute('aria-label') ||
            icon.textContent ||
            ''
        );
      }
    } catch {
      // Ignore
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function isClickableControl(el) {
    if (!el || !isElementVisible(el)) return false;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    return true;
  }

  function isExplicitTempChatControl(el) {
    if (!el || !el.matches || !el.matches('button, a, [role="button"]')) return false;
    const name = `${el.getAttribute('aria-label') || ''} ${el.innerText || el.textContent || ''}`;
    return /temporary\s*chat/i.test(name);
  }

  function findTempChatControl(selectors) {
    const combined = mergeSelectorLists(
      selectors && selectors.tempChatButton,
      TEMP_CHAT_FALLBACK_SELECTORS
    );
    for (const el of queryAllVisible(combined)) {
      if (isClickableControl(el) && isExplicitTempChatControl(el)) return el;
    }

    // Scan sidebar / nav / header controls (both expanded and collapsed rail states)
    const roots = queryAllVisible('side-navigation-content, mat-sidenav, nav, aside, header');
    const scanRoots = roots.length > 0 ? roots : [document];
    for (const root of scanRoots) {
      const controls = queryAllVisible('button, a[role="button"], a[href]', root);
      for (const el of controls) {
        if (!isClickableControl(el)) continue;
        if (isExplicitTempChatControl(el)) {
          return el;
        }
      }
    }
    return null;
  }

  function findNewChatControl(selectors) {
    const combined = mergeSelectorLists(
      selectors && selectors.newChatButton,
      NEW_CHAT_FALLBACK_SELECTORS
    );
    for (const el of queryAllVisible(combined)) {
      if (isClickableControl(el)) return el;
    }

    // Scan sidebar / nav / header controls (expanded + collapsed icon buttons)
    const roots = queryAllVisible('side-navigation-content, mat-sidenav, nav, aside, header');
    const scanRoots = roots.length > 0 ? roots : [document];
    for (const root of scanRoots) {
      const controls = queryAllVisible('button, a[role="button"], a[href]', root);
      for (const el of controls) {
        if (!isClickableControl(el)) continue;
        const hints = getElementControlHints(el);
        if (/\b(new\s*chat|edit_square|add_comment|start\s*new\s*chat)\b/i.test(hints)) {
          return el;
        }
      }
    }
    return null;
  }

  async function waitForControl(findFn, deadlineMs, intervalMs = 120) {
    let found = findFn();
    while (!found && Date.now() < deadlineMs) {
      await sleep(Math.min(intervalMs, Math.max(0, deadlineMs - Date.now())));
      found = findFn();
    }
    return found;
  }

  async function ensureTemporaryChat(selectors, deadlineMs) {
    if (isTemporaryChatActive()) return true;

    const btn = await waitForControl(
      () => findTempChatControl(selectors),
      Math.min(deadlineMs, Date.now() + 1200)
    );
    if (!btn) return false;

    try {
      partitionActionAt = Date.now();
      triggerSafeClick(btn);
      const settleEnd = Math.min(deadlineMs, Date.now() + 800);
      while (Date.now() < settleEnd) {
        if (isTemporaryChatActive()) return true;
        await sleep(100);
      }
      return isTemporaryChatActive() || Boolean(findComposerDeep(selectors));
    } catch {
      return false;
    }
  }

  async function startFreshChatInSpa(selectors, deadlineMs, { force = false } = {}) {
    const existingResponses = getResponseWrappers(selectors);
    if (!force && existingResponses.length === 0) return true;

    const newChatBtn = await waitForControl(
      () => findNewChatControl(selectors),
      Math.min(deadlineMs, Date.now() + 1000)
    );
    if (!newChatBtn) return false;

    try {
      partitionActionAt = Date.now();
      triggerSafeClick(newChatBtn);
      await sleep(Math.min(300, Math.max(0, deadlineMs - Date.now())));
      const composerDeadline = Math.min(deadlineMs, Date.now() + 1200);
      while (Date.now() < composerDeadline) {
        if (findComposerDeep(selectors)) return true;
        await sleep(100);
      }
      return Boolean(findComposerDeep(selectors));
    } catch {
      return false;
    }
  }

  function isOnGeminiAppRoute() {
    return location.pathname === '/app' || location.pathname.startsWith('/app/');
  }

  async function recoverComposerAfterPartition(selectors) {
    if (!isOnGeminiAppRoute()) {
      location.assign('https://gemini.google.com/app');
      return false; // page reload; next job starts fresh
    }
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      if (findComposerDeep(selectors)) return true;
      await sleep(200);
    }
    if (!isOnGeminiAppRoute()) {
      location.assign('https://gemini.google.com/app');
      return false;
    }
    const focused = await findComposerByContainerFocusAsync();
    if (focused) return true;
    const btn = findNewChatControl(selectors);
    if (btn) {
      try {
        triggerSafeClick(btn);
      } catch {
        // Ignore
      }
    }
    return Boolean(await waitForComposer(selectors, 5000, 200));
  }

  // Opening a new/temporary chat re-hydrates Gemini's UI and resets the picker to Auto, so wait until the
  // composer + model trigger exist and stay stable before touching the model picker.
  async function waitForPartitionSettle(selectors, maxMs = 1800) {
    const end = Date.now() + maxMs;
    await sleep(250);
    let lastBtn = null;
    let stableReads = 0;
    while (Date.now() < end) {
      const btn = findModelPickerButton(selectors);
      const composer = findComposerDeep(selectors);
      if (btn && composer && btn.isConnected) {
        stableReads = btn === lastBtn ? stableReads + 1 : 1;
        if (stableReads >= 3) return true;
      } else {
        stableReads = 0;
      }
      lastBtn = btn;
      await sleep(80);
    }
    return false;
  }

  async function prepareChatForPartitionMode() {
    try {
      await prepareChatForPartitionModeInner();
    } finally {
      try {
        const ok = await recoverComposerAfterPartition(config.selectors);
        if (!ok) recordDiagnosticWarning('Partition switch: composer not recovered. ' + composerDiagnosticTail());
      } catch {
        // Ignore
      }
    }
  }

  async function prepareChatForPartitionModeInner() {
    const deadlineMs = Date.now() + PARTITION_SWITCH_TIMEOUT_MS;
    try {
      // Before clicking Temporary Chat or New Chat, verify whether a valid composer is already present.
      const hadComposerBefore = Boolean(findComposerDeep(config.selectors));
      if (!hadComposerBefore && !isOnGeminiAppRoute()) {
        return;
      }

      if (config.partitionMode === 'temporary') {
        const hasResponses = getResponseWrappers(config.selectors).length > 0;
        // If already in a fresh temporary chat with no prior turns and a valid composer, proceed immediately
        if (isTemporaryChatActive() && !hasResponses && hadComposerBefore) return;

        // Try Temporary Chat directly first (only clicks controls explicitly labeled "Temporary chat")
        const tempSwitched = await ensureTemporaryChat(config.selectors, deadlineMs);
        if (tempSwitched) {
          if (hasResponses && getResponseWrappers(config.selectors).length > 0 && Date.now() < deadlineMs) {
            await startFreshChatInSpa(config.selectors, deadlineMs, { force: true });
          }
          return;
        }

        // Fallback 1: click regular New chat if available
        const newChatSwitched = await startFreshChatInSpa(config.selectors, deadlineMs, {
          force: hasResponses,
        });
        if (newChatSwitched) {
          recordDiagnosticWarning(
            'Partition switch: Temporary chat button unavailable; fell back to New chat.'
          );
          return;
        }

        // Fallback 2: proceed directly in active chat if composer is present
        if (findComposerDeep(config.selectors)) {
          recordDiagnosticWarning(
            'Partition switch: Temporary chat and New chat controls not clickable within 3s; continuing in active chat.'
          );
        } else {
          recordDiagnosticWarning(
            'Partition switch: Temporary chat and New chat controls not found within 3s.'
          );
        }
        return;
      }

      if (config.partitionMode === 'notebook') {
        if (config.threadJobCount >= config.notebookRotateEvery) {
          const rotated = await startFreshChatInSpa(config.selectors, deadlineMs, { force: true });
          if (rotated) {
            config = saveConfig({ threadJobCount: 0 });
          } else {
            recordDiagnosticWarning(
              'Partition rotate (notebook): New chat button not clickable within 3s; continuing in active chat.'
            );
          }
        }
        return;
      }

      if (config.partitionMode === 'bound_rotate') {
        if (config.threadJobCount >= config.boundRotateEvery) {
          const rotated = await startFreshChatInSpa(config.selectors, deadlineMs, { force: true });
          if (rotated) {
            config = saveConfig({ threadJobCount: 0 });
          } else {
            recordDiagnosticWarning(
              'Partition rotate (bound): New chat button not clickable within 3s; continuing in active chat.'
            );
          }
        }
      }
    } catch (err) {
      recordDiagnosticWarning(
        `Partition switch non-fatal error: ${err instanceof Error ? err.message : String(err)}. Continuing in active chat.`
      );
    }
  }

  function getResponseWrappers(selectors) {
    for (const sel of RESPONSE_WRAPPER_FALLBACKS) {
      try {
        const els = Array.from(document.querySelectorAll(sel)).filter(
          (el) => !el.closest('model-thoughts') && !el.closest('.thoughts-container')
        );
        if (els.length > 0) return els;
      } catch {
        // Ignore
      }
    }
    if (selectors && selectors.responseContainer) {
      return queryAllCombined(selectors.responseContainer).filter(
        (el) => !el.closest('model-thoughts') && !el.closest('.thoughts-container')
      );
    }
    return [];
  }

  function resolveAnswerBodyElement(wrapper, selectors) {
    if (!wrapper) return null;
    if (selectors && selectors.responseContainer) {
      const innerCustom = queryAllCombined(selectors.responseContainer, wrapper).filter(
        (el) => !el.closest('model-thoughts') && !el.closest('.thoughts-container')
      );
      if (innerCustom.length > 0) return innerCustom[innerCustom.length - 1];
    }
    for (const sel of ANSWER_BODY_SELECTORS) {
      try {
        const matches = Array.from(wrapper.querySelectorAll(sel)).filter(
          (el) => !el.closest('model-thoughts') && !el.closest('.thoughts-container')
        );
        if (matches.length > 0) {
          matches.sort(
            (a, b) => (b.textContent || '').trim().length - (a.textContent || '').trim().length
          );
          return matches[0];
        }
      } catch {
        // Ignore
      }
    }
    return wrapper;
  }

  function hasPostResponseActions(wrapper) {
    if (!wrapper) return false;
    try {
      const candidates = Array.from(wrapper.querySelectorAll(ACTION_BUTTON_SELECTORS));
      if (candidates.some((btn) => isElementVisible(btn))) return true;
      const parent = wrapper.parentElement;
      if (parent) {
        const siblingBtns = Array.from(parent.querySelectorAll(ACTION_BUTTON_SELECTORS));
        if (siblingBtns.some((btn) => isElementVisible(btn))) return true;
      }
    } catch {
      // Ignore
    }
    return false;
  }

  const TRANSIENT_STATUS_RE =
    /^(?:\W*)(searching(?: the web)?|searching for .{0,80}|thinking|show thinking|hide thinking|analy[sz]ing|generating(?: image)?|creating image|just a sec|loading|working on it|researching|browsing)\W*$/i;

  function isTransientStatusText(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return true;
    if (t.length > 80) return false;
    return TRANSIENT_STATUS_RE.test(t);
  }

  const GENERATING_DOC_SELECTOR =
    'button[aria-label*="Stop" i], button[mattooltip*="Stop" i], mat-icon[fonticon="stop"], mat-icon[data-mat-icon-name="stop"], .stop-icon, mat-progress-bar[mode="indeterminate"], mat-spinner, [data-is-streaming="true"], .response-streaming';
  const GENERATING_WRAPPER_SELECTOR =
    'mat-progress-bar, mat-progress-spinner, .streaming-cursor, .typing-cursor, .thinking-indicator, .loading-indicator';

  function anyVisible(root, selector) {
    let list;
    try {
      list = root.querySelectorAll(selector);
    } catch {
      return false;
    }
    for (const el of list) {
      if (isElementVisible(el)) return true;
    }
    return false;
  }

  // Hot-path: direct Light-DOM selectors only (no shadow walk / no '*' scan).
  function isGenerating(selectors, wrapper) {
    try {
      if (selectors && selectors.stopButton && anyVisible(document, selectors.stopButton)) return true;
      if (anyVisible(document, GENERATING_DOC_SELECTOR)) return true;
      if (wrapper && anyVisible(wrapper, GENERATING_WRAPPER_SELECTOR)) return true;
    } catch {
      // Ignore
    }
    return false;
  }

  function hasPendingImages(wrapper) {
    if (!wrapper) return false;
    try {
      const imgs = queryAllLight(wrapper, 'generated-image img, single-image img, .image-container img, img');
      for (const img of imgs) {
        if (img.closest('model-thoughts') || img.closest('.thoughts-container')) continue;
        if (!img.complete || img.naturalWidth === 0) {
          const src = img.currentSrc || img.src || '';
          if (src) return true;
        }
      }
      const holders = queryAllLight(wrapper, 'generated-image, single-image');
      if (holders.length > 0 && imgs.length === 0) return true;
    } catch {
      // Ignore
    }
    return false;
  }

  function hasImageHolder(wrapper) {
    try {
      return queryAllLight(wrapper, 'generated-image, single-image').length > 0;
    } catch {
      return false;
    }
  }

  function detectGeminiRuntimeError(responseText = '') {
    try {
      const banners = Array.from(
        document.querySelectorAll(
          '[role="alert"], .mat-mdc-snack-bar-label, .error-message, .rate-limit-banner, [data-test-id*="error"]'
        )
      ).filter((el) => isElementVisible(el));
      for (const b of banners) {
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt) continue;
        if (RATE_LIMIT_TEXT_REGEX.test(txt)) {
          return { errorCode: 'RATE_LIMIT', errorDetail: txt.slice(0, 220) };
        }
      }
    } catch {
      // Ignore
    }

    const trimmed = String(responseText || '').trim();
    if (trimmed.length > 0 && trimmed.length < 320 && RATE_LIMIT_TEXT_REGEX.test(trimmed)) {
      return { errorCode: 'RATE_LIMIT', errorDetail: trimmed };
    }
    return null;
  }

  async function pasteImageAttachmentIntoComposer(composer, attachmentSource) {
    if (!composer || !attachmentSource) return false;
    try {
      let blob = null;
      if (attachmentSource.startsWith('data:')) {
        const res = await fetch(attachmentSource);
        if (res.ok) blob = await res.blob();
      } else if (/^https?:\/\//i.test(attachmentSource)) {
        blob = await fetchBlobViaGm(attachmentSource);
      }
      if (!blob || blob.size === 0) return false;

      const mime = blob.type || 'image/png';
      const ext = mime.includes('webp') ? 'webp' : mime.includes('jpeg') ? 'jpg' : 'png';
      const file = new File([blob], `marginmd-crop.${ext}`, { type: mime });
      const dt = new DataTransfer();
      dt.items.add(file);

      composer.focus();
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      composer.dispatchEvent(pasteEvent);
      await sleep(500);
      return true;
    } catch {
      return false;
    }
  }

  function readComposerText(composer) {
    if (!composer) return '';
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      return String(composer.value || '');
    }
    return String(composer.textContent || '');
  }

  function normalizeWs(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function isFullPromptInserted(composer, expectedText) {
    const got = normalizeWs(readComposerText(composer));
    const want = normalizeWs(expectedText);
    if (!want) return true;
    if (got.length < want.length * 0.85) return false;
    if (want.length > 40) {
      const tail = String(expectedText).replace(/\s+/g, '').slice(-16);
      if (!got.replace(/\s+/g, '').includes(tail)) return false;
    }
    return true;
  }

  function placeCaretAtEnd(el) {
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      // Ignore
    }
  }

  // Returns { ok, gotLen, expectedLen, stage }. Never uses innerHTML (Trusted Types CSP).
  async function injectPromptIntoComposer(composer, promptText) {
    if (!composer) return { ok: false, gotLen: 0, expectedLen: 0, stage: 'none' };
    const text = String(promptText || '');
    const expectedLen = normalizeWs(text).length;
    composer.focus();

    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const proto = Object.getPrototypeOf(composer);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(composer, text);
      else composer.value = text;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      const gotLen = normalizeWs(readComposerText(composer)).length;
      return { ok: !text.trim() || gotLen > 0, gotLen, expectedLen, stage: 'textarea' };
    }

    const result = (ok, stage) => ({
      ok,
      gotLen: normalizeWs(readComposerText(composer)).length,
      expectedLen,
      stage,
    });

    // Stage 1: synthetic paste (Quill's native multi-line path)
    try {
      composer.focus();
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(composer);
      sel.removeAllRanges();
      sel.addRange(range);
      if (typeof composer.replaceChildren === 'function') composer.replaceChildren();
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      composer.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true, clipboardData: dt })
      );
    } catch {
      // fall through to stage 2
    }
    await sleep(120);
    if (isFullPromptInserted(composer, text)) return result(true, 'paste');

    // Stage 2: Trusted-Types-safe <p> paragraph build
    try {
      const paragraphs = text.split(/\r?\n/).map((line) => {
        const p = document.createElement('p');
        if (line) p.textContent = line;
        else p.appendChild(document.createElement('br'));
        return p;
      });
      composer.replaceChildren(...paragraphs);
      placeCaretAtEnd(composer);
      composer.dispatchEvent(
        new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertFromPaste', data: null })
      );
      composer.dispatchEvent(new Event('change', { bubbles: true }));
    } catch {
      // verified below
    }
    await sleep(150);
    return result(isFullPromptInserted(composer, text), 'paragraphs');
  }

  // ---- High-Fidelity DOM-to-Markdown Serializer ----

  function stripOuterMathDelimiters(rawTex) {
    let s = String(rawTex || '').trim();
    if (!s) return '';
    if (s.startsWith('$$') && s.endsWith('$$') && s.length >= 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length >= 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length >= 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('$') && s.endsWith('$') && s.length >= 2 && !s.startsWith('$$')) {
      s = s.slice(1, -1).trim();
    }
    return s;
  }

  function detectAndExtractMath(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = el.tagName.toLowerCase();
    const cls = el.classList;

    const isMathNode =
      el.hasAttribute('data-math') ||
      el.hasAttribute('data-latex') ||
      el.hasAttribute('data-tex') ||
      cls.contains('katex-display') ||
      cls.contains('katex') ||
      cls.contains('math-block') ||
      cls.contains('math-inline') ||
      cls.contains('MathJax') ||
      cls.contains('MathJax_Display') ||
      tag === 'mjx-container' ||
      tag === 'math';

    if (!isMathNode) return null;

    const isDisplay =
      cls.contains('katex-display') ||
      cls.contains('math-block') ||
      cls.contains('MathJax_Display') ||
      el.getAttribute('display') === 'block' ||
      el.getAttribute('display') === 'true' ||
      (tag === 'div' && (el.hasAttribute('data-math') || el.hasAttribute('data-latex')));

    let tex =
      el.getAttribute('data-math') ||
      el.getAttribute('data-latex') ||
      el.getAttribute('data-tex') ||
      '';

    if (!tex) {
      const nestedDataMath = el.querySelector('[data-math], [data-latex], [data-tex]');
      if (nestedDataMath) {
        tex =
          nestedDataMath.getAttribute('data-math') ||
          nestedDataMath.getAttribute('data-latex') ||
          nestedDataMath.getAttribute('data-tex') ||
          '';
      }
    }

    if (!tex) {
      const annotation = el.querySelector(
        'annotation[encoding="application/x-tex"], annotation[encoding="application/x-latex"], annotation'
      );
      if (annotation && annotation.textContent) {
        tex = annotation.textContent;
      }
    }

    if (!tex) {
      const mjxScript = el.querySelector('script[type^="math/tex"]');
      if (mjxScript && mjxScript.textContent) {
        tex = mjxScript.textContent;
      }
    }

    const cleaned = stripOuterMathDelimiters(tex);
    if (!cleaned) return null;

    return { tex: cleaned, isDisplay };
  }

  function isMeaningfulContentImage(imgEl) {
    if (!imgEl || imgEl.tagName.toLowerCase() !== 'img') return false;
    if (!isElementVisible(imgEl)) return false;

    if (
      imgEl.closest(
        'button, message-actions, model-thoughts, .thoughts-container, .response-footer, .avatar, .user-avatar, .model-avatar, bard-avatar, mat-icon, .source-favicon, .citation-favicon, .favicon, [role="tooltip"]'
      )
    ) {
      return false;
    }

    const src = (imgEl.currentSrc || imgEl.getAttribute('src') || '').trim();
    if (!src) return false;

    const lowerSrc = src.toLowerCase();
    if (
      lowerSrc.includes('gstatic.com/lamda/images/sparkle') ||
      lowerSrc.includes('gstatic.com/images/branding') ||
      lowerSrc.includes('fonts.gstatic.com') ||
      lowerSrc.includes('/favicon') ||
      lowerSrc.includes('s2/favicons') ||
      /googleusercontent\.com\/a\/|googleusercontent\.com\/a-\//i.test(src) ||
      lowerSrc.startsWith('data:image/svg+xml')
    ) {
      return false;
    }

    const rect = imgEl.getBoundingClientRect();
    const w = Math.max(imgEl.naturalWidth || 0, Math.round(rect.width || 0));
    const h = Math.max(imgEl.naturalHeight || 0, Math.round(rect.height || 0));

    if (w < 48 || h < 48) {
      if (!(Math.max(w, h) >= 120 && Math.min(w, h) >= 36)) {
        return false;
      }
    }
    if (Math.max(w, h) < 72) return false;

    return true;
  }

  function wrapInlineFormatting(rawInner, marker) {
    if (!rawInner || !rawInner.trim()) return '';
    const leadMatch = rawInner.match(/^(\s*)/);
    const trailMatch = rawInner.match(/(\s*)$/);
    const lead = leadMatch ? leadMatch[1] : '';
    const trail = trailMatch ? trailMatch[1] : '';
    const core = rawInner.trim();
    if (!core) return '';
    return `${lead}${marker}${core}${marker}${trail}`;
  }

  function escapeTableCell(text) {
    return text
      .replace(/\|/g, '\\|')
      .replace(/\r?\n+/g, '<br>')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function shouldSkipNode(el) {
    if (el.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = el.tagName.toLowerCase();
    if (
      [
        'button',
        'svg',
        'style',
        'script',
        'noscript',
        'mat-icon',
        'model-thoughts',
        'message-actions',
        'copy-button',
        'tts-control',
        'source-footnote',
        'sources-carousel',
      ].includes(tag)
    ) {
      return true;
    }
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (
      el.classList.contains('code-block-decoration') ||
      el.classList.contains('code-block-header') ||
      el.classList.contains('buttons') ||
      el.classList.contains('header-formatted') ||
      el.classList.contains('thoughts-container') ||
      el.classList.contains('thought-content') ||
      el.classList.contains('response-footer') ||
      el.classList.contains('table-footer') ||
      el.classList.contains('export-sheets-button') ||
      el.classList.contains('katex-html')
    ) {
      return true;
    }
    return false;
  }

  function serializeChildren(node, ctx) {
    let out = '';
    for (const child of Array.from(node.childNodes)) {
      out += serializeNode(child, ctx);
    }
    return out;
  }

  function detectCellAlignment(cell) {
    const attrAlign = (cell.getAttribute('align') || '').toLowerCase();
    const styleAlign = (cell.style && cell.style.textAlign ? cell.style.textAlign : '').toLowerCase();
    const align = attrAlign || styleAlign;
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    if (align === 'left') return ':---';
    return '---';
  }

  function serializeTable(tableEl, ctx) {
    const rows = Array.from(tableEl.querySelectorAll('tr')).filter(
      (tr) => tr.closest('table') === tableEl
    );
    if (rows.length === 0) return '';

    const alignments = [];
    const matrix = rows
      .map((tr, rIdx) => {
        const cells = Array.from(tr.children).filter(
          (c) => c.tagName.toLowerCase() === 'th' || c.tagName.toLowerCase() === 'td'
        );
        if (rIdx === 0) {
          cells.forEach((cell, cIdx) => {
            alignments[cIdx] = detectCellAlignment(cell);
          });
        }
        return cells.map((cell) =>
          escapeTableCell(serializeChildren(cell, { ...ctx, inTable: true }))
        );
      })
      .filter((r) => r.length > 0);

    if (matrix.length === 0) return '';

    const colCount = Math.max(...matrix.map((r) => r.length));
    const padRow = (r) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push('');
      return copy;
    };

    const header = padRow(matrix[0]);
    const sep = Array.from({ length: colCount }, (_, idx) => alignments[idx] || '---');
    const body = matrix.slice(1).map(padRow);

    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...body.map((r) => `| ${r.join(' | ')} |`),
    ];
    return `\n\n${lines.join('\n')}\n\n`;
  }

  function detectCodeBlockLanguage(preEl, codeEl) {
    const className = `${(codeEl && codeEl.className) || ''} ${preEl.className || ''}`;
    const langMatch = className.match(/\blanguage-([a-zA-Z0-9_+#.-]+)/i);
    if (langMatch && langMatch[1]) {
      return langMatch[1].toLowerCase();
    }

    const attrLang =
      (codeEl && codeEl.getAttribute('data-language')) ||
      preEl.getAttribute('data-language') ||
      '';
    if (attrLang.trim()) return attrLang.trim().toLowerCase();

    const wrapper = preEl.closest('code-block, .code-block');
    if (wrapper) {
      const labelEl = wrapper.querySelector(
        '.code-block-decoration span, .code-block-header span, [data-test-id*="language"], .language-label'
      );
      if (labelEl) {
        const raw = (labelEl.textContent || '').trim().toLowerCase();
        const firstToken = raw.split(/\s+/)[0] || '';
        if (firstToken && !/^(copy|code|use|run|download)$/i.test(firstToken)) {
          return firstToken;
        }
      }
    }
    return '';
  }

  function formatInlineCode(raw) {
    if (!raw) return '';
    if (!raw.includes('`')) return `\`${raw}\``;
    const fence = raw.includes('``') ? '```' : '``';
    const pad = raw.startsWith('`') || raw.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${raw}${pad}${fence}`;
  }

  function serializeListItem(li, tag, index, startNum, ctx) {
    const depth = ctx.listDepth || 0;
    const indent = '  '.repeat(depth);
    const prefix = tag === 'ol' ? `${startNum + index}. ` : '- ';
    const contIndent = '  '.repeat(depth + 1);

    const parts = [];
    for (const child of Array.from(li.childNodes)) {
      const serialized = serializeNode(child, { ...ctx, listDepth: depth + 1 });
      if (serialized) parts.push(serialized);
    }

    const content = parts
      .join('')
      .replace(/^\n+|\n+$/g, '')
      .replace(/\n{3,}/g, '\n\n');

    if (!content) return '';

    const lines = content.split('\n');
    const formatted = lines.map((line, i) => {
      if (i === 0) return `${indent}${prefix}${line}`;
      if (!line.trim()) return '';
      if (/^\s*([-*+]|\d+\.)\s/.test(line)) return line;
      return `${contIndent}${line}`;
    });
    return formatted.join('\n');
  }

  function serializeNode(node, ctx = {}) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      return ctx.inPre ? text : text.replace(/\u00a0/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node;

    const math = detectAndExtractMath(el);
    if (math) {
      if (math.isDisplay && !ctx.inTable) {
        return `\n\n$$\n${math.tex}\n$$\n\n`;
      }
      return `$${math.tex}$`;
    }

    if (shouldSkipNode(el)) return '';

    const tag = el.tagName.toLowerCase();

    if (tag === 'img') {
      if (!ctx.collectImages) return '';
      if (!isMeaningfulContentImage(el)) return '';
      const src = (el.currentSrc || el.getAttribute('src') || '').trim();
      if (!src) return '';
      const alt =
        (el.getAttribute('alt') || 'Gemini image')
          .replace(/[\r\n[\]]+/g, ' ')
          .trim()
          .slice(0, 140) || 'Gemini image';
      const idx = ctx.images.length;
      ctx.images.push({ index: idx, src, alt, el });
      const token = `![${alt}](__MARGINMD_IMG_${idx}__)`;
      return ctx.inTable ? token : `\n\n${token}\n\n`;
    }

    if (tag === 'br') return ctx.inTable ? '<br>' : '\n';
    if (tag === 'hr') return '\n\n---\n\n';

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const inner = serializeChildren(el, ctx).trim();
      return inner ? `\n\n${'#'.repeat(level)} ${inner}\n\n` : '';
    }

    if (tag === 'strong' || tag === 'b') {
      return wrapInlineFormatting(serializeChildren(el, ctx), '**');
    }

    if (tag === 'em' || tag === 'i') {
      return wrapInlineFormatting(serializeChildren(el, ctx), '*');
    }

    if (tag === 'del' || tag === 's' || tag === 'strike') {
      return wrapInlineFormatting(serializeChildren(el, ctx), '~~');
    }

    if (tag === 'code') {
      if (ctx.inPre) return el.textContent || '';
      return formatInlineCode(el.textContent || '');
    }

    if (tag === 'pre') {
      const codeEl = el.querySelector('code');
      const lang = detectCodeBlockLanguage(el, codeEl);
      const rawCode = (codeEl ? codeEl.textContent : el.textContent) || '';
      const trimmedCode = rawCode.replace(/\r\n/g, '\n').replace(/\n$/, '');
      const fence = trimmedCode.includes('```') ? '````' : '```';
      if (ctx.inTable) {
        return formatInlineCode(trimmedCode.replace(/\n+/g, ' '));
      }
      return `\n\n${fence}${lang}\n${trimmedCode}\n${fence}\n\n`;
    }

    if (tag === 'a') {
      const href = (el.getAttribute('href') || '').trim();
      const label = serializeChildren(el, ctx).trim() || href;
      if (!href || href.startsWith('javascript:') || href === '#') return label;
      const escapedLabel = label.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      return `[${escapedLabel}](${href})`;
    }

    if (tag === 'blockquote') {
      const inner = serializeChildren(el, ctx).trim();
      if (!inner) return '';
      if (ctx.inTable) return inner;
      const quoted = inner
        .split('\n')
        .map((line) => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }

    if (tag === 'table') {
      return serializeTable(el, ctx);
    }

    if (tag === 'ul' || tag === 'ol') {
      const depth = ctx.listDepth || 0;
      const startAttr = Number(el.getAttribute('start'));
      const startNum = tag === 'ol' && Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
      const items = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === 'li');
      const lines = items
        .map((li, idx) => serializeListItem(li, tag, idx, startNum, ctx))
        .filter(Boolean);
      if (lines.length === 0) return '';
      if (ctx.inTable) return lines.join('<br>');
      return `${depth === 0 ? '\n\n' : '\n'}${lines.join('\n')}${depth === 0 ? '\n\n' : ''}`;
    }

    if (tag === 'p') {
      const inner = serializeChildren(el, ctx).trim();
      if (!inner) return '';
      return ctx.inTable ? `${inner} ` : `\n\n${inner}\n\n`;
    }

    return serializeChildren(el, ctx);
  }

  function extractResponseMarkdown(containerEl, { collectImages = false } = {}) {
    if (!containerEl) return { markdown: '', images: [] };
    const ctx = {
      collectImages,
      images: [],
      listDepth: 0,
      inPre: false,
      inTable: false,
    };
    const raw = serializeNode(containerEl, ctx);
    const markdown = raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return { markdown, images: ctx.images };
  }

  // ---- Image Compression & Storage Upload ----

  function uint8ArrayToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, Array.from(sub));
    }
    return btoa(binary);
  }

  async function compressBitmapToBytes(sourceElOrBitmap, maxEdge = IMAGE_MAX_EDGE, quality = IMAGE_QUALITY) {
    const srcW = sourceElOrBitmap.naturalWidth || sourceElOrBitmap.width || 0;
    const srcH = sourceElOrBitmap.naturalHeight || sourceElOrBitmap.height || 0;
    if (!srcW || !srcH) return null;

    const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;
    ctx2d.drawImage(sourceElOrBitmap, 0, 0, targetW, targetH);

    const toBlobAsync = (mime, q) =>
      new Promise((resolve) => {
        try {
          canvas.toBlob((b) => resolve(b), mime, q);
        } catch {
          resolve(null);
        }
      });

    let blob = await toBlobAsync('image/webp', quality);
    let mimeType = 'image/webp';
    if (!blob || blob.size === 0) {
      blob = await toBlobAsync('image/jpeg', quality);
      mimeType = 'image/jpeg';
    }
    if (!blob || blob.size === 0) return null;

    const buf = await blob.arrayBuffer();
    return { bytes: new Uint8Array(buf), mimeType: blob.type || mimeType };
  }

  async function compressRawBlob(rawBlob, maxEdge = IMAGE_MAX_EDGE, quality = IMAGE_QUALITY) {
    if (typeof createImageBitmap !== 'function') {
      const buf = await rawBlob.arrayBuffer();
      return { bytes: new Uint8Array(buf), mimeType: rawBlob.type || 'image/jpeg' };
    }
    const bitmap = await createImageBitmap(rawBlob);
    try {
      return await compressBitmapToBytes(bitmap, maxEdge, quality);
    } finally {
      bitmap.close();
    }
  }

  async function prepareResponseImage(entry) {
    const isOriginScoped =
      entry.src.startsWith('blob:') ||
      entry.src.startsWith('data:') ||
      entry.src.startsWith(window.location.origin);

    if (isOriginScoped) {
      try {
        const res = await fetch(entry.src, { credentials: 'include' });
        if (res.ok) {
          const rawBlob = await res.blob();
          const compressed = await compressRawBlob(rawBlob, IMAGE_MAX_EDGE, IMAGE_QUALITY);
          if (compressed) return compressed;
        }
      } catch {
        // Fallback below
      }
    }

    if (entry.el && entry.el.complete && entry.el.naturalWidth > 0) {
      try {
        const compressed = await compressBitmapToBytes(entry.el, IMAGE_MAX_EDGE, IMAGE_QUALITY);
        if (compressed) return compressed;
      } catch {
        // Cross-origin canvas taint — fetch via GM_xmlhttpRequest below
      }
    }

    if (/^https?:\/\//i.test(entry.src)) {
      const rawBlob = await fetchBlobViaGm(entry.src);
      if (rawBlob) {
        return compressRawBlob(rawBlob, IMAGE_MAX_EDGE, IMAGE_QUALITY);
      }
    }

    return null;
  }

  async function processAndUploadResponseImages({ markdown, images, jobId, userId }) {
    if (!markdown || !Array.isArray(images) || images.length === 0) {
      return markdown;
    }

    const ownerPrefix = userId || (tokenHash ? tokenHash.slice(0, 24) : 'relay');
    let output = markdown;
    let fallbackBytesUsed = 0;

    for (const img of images) {
      const placeholder = `__MARGINMD_IMG_${img.index}__`;
      if (!output.includes(placeholder)) continue;

      let replacementUrl = null;
      try {
        const prepared = await prepareResponseImage(img);
        if (prepared && prepared.bytes && prepared.bytes.byteLength > 0) {
          replacementUrl = await uploadImageToSupabaseStorage({
            ownerPrefix,
            jobId,
            index: img.index,
            bytes: prepared.bytes,
            mimeType: prepared.mimeType,
          });

          if (!replacementUrl) {
            let fallbackBytes = prepared.bytes;
            let fallbackMime = prepared.mimeType;

            if (fallbackBytes.byteLength > FALLBACK_DATA_URI_MAX_BYTES) {
              try {
                const smaller = await compressRawBlob(
                  new Blob([fallbackBytes], { type: fallbackMime }),
                  768,
                  0.65
                );
                if (smaller && smaller.bytes.byteLength < fallbackBytes.byteLength) {
                  fallbackBytes = smaller.bytes;
                  fallbackMime = smaller.mimeType;
                }
              } catch {
                // Keep existing bytes
              }
            }

            if (
              fallbackBytes.byteLength <= FALLBACK_DATA_URI_MAX_BYTES &&
              fallbackBytesUsed + fallbackBytes.byteLength <= FALLBACK_TOTAL_MAX_BYTES
            ) {
              const b64 = uint8ArrayToBase64(fallbackBytes);
              replacementUrl = `data:${fallbackMime};base64,${b64}`;
              fallbackBytesUsed += fallbackBytes.byteLength;
            }
          }
        }
      } catch {
        replacementUrl = null;
      }

      if (replacementUrl) {
        output = output.split(placeholder).join(replacementUrl);
      } else {
        const altClean = img.alt || 'Gemini image';
        output = output
          .split(`![${altClean}](${placeholder})`)
          .join(
            `*[Inline image "${altClean}" could not be uploaded — ensure Supabase bucket \`${RELAY_IMAGES_BUCKET}\` is configured]*`
          )
          .split(placeholder)
          .join('');
      }
    }

    return output;
  }

  function quickHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${str.length}:${(h >>> 0).toString(16)}`;
  }

  // ---- Job Claiming, Submission, Completion Polling & Writeback ----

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

  // Lightweight activity heartbeat; guarded by status=running so it can never resurrect a cancelled job.
  async function touchRunningJob(jobId) {
    try {
      await supabaseRest(
        `bridge_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.running`,
        {
          method: 'PATCH',
          body: JSON.stringify({ updated_at: new Date().toISOString() }),
        }
      );
    } catch {
      // Best-effort only
    }
  }

  const DIAGNOSTIC_V2_COLUMNS = [
    'actual_model',
    'actual_thinking',
    'error_code',
    'error_detail',
  ];

  async function updateJob(jobId, patch) {
    const body = {
      ...patch,
      updated_at: new Date().toISOString(),
    };
    const patchOnce = (payload) =>
      supabaseRest(`bridge_jobs?id=eq.${encodeURIComponent(jobId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

    try {
      await patchOnce(body);
    } catch (err) {
      if (
        err instanceof Error &&
        /column|schema cache|actual_model|actual_thinking|error_code|error_detail|resolved_thinking/i.test(
          err.message
        )
      ) {
        // Tier 1 fallback: strip 20261216 diagnostic columns while keeping resolved_model & resolved_thinking
        const tier1Body = { ...body };
        for (const col of DIAGNOSTIC_V2_COLUMNS) {
          delete tier1Body[col];
        }
        try {
          await patchOnce(tier1Body);
          return;
        } catch (err2) {
          if (
            err2 instanceof Error &&
            /column|schema cache|resolved_thinking/i.test(err2.message)
          ) {
            // Tier 2 fallback: keep resolved_model on very old schemas without resolved_thinking
            const tier2Body = { ...tier1Body };
            delete tier2Body.resolved_thinking;
            await patchOnce(tier2Body);
            return;
          }
          throw err2;
        }
      }
      throw err;
    }
  }

  async function submitPromptInPage({
    jobId,
    prompt,
    attachmentUrl,
    rawRequestedModel,
    requestedModel,
    requestedThinking,
  }) {
    const buildCurrentReport = () =>
      buildTransparentModelReport({
        rawRequestedModel,
        normalizedRequestedModel: requestedModel,
        detectedModel: readActiveModelLabel(config.selectors),
        detectedThinking: readActiveThinkingLabel(config.selectors),
        modelLabels: config.modelLabels,
      });

    if (jobId && submittedJobIds.has(jobId)) {
      const report = buildCurrentReport();
      return {
        ok: true,
        duplicateSkipped: true,
        resolvedModel: report.actualModel,
        actualModel: report.actualModel,
        resolvedThinking: report.actualThinking,
        actualThinking: report.actualThinking,
      };
    }

    // 0. Chat partition (Temporary Chat / New Chat) FIRST: it resets the Gemini picker to Auto.
    const partitionStartedAt = Date.now();
    await prepareChatForPartitionMode();
    const partitionChanged = partitionActionAt >= partitionStartedAt;
    if (partitionChanged) {
      await waitForPartitionSettle(config.selectors);
    }

    const composer = await waitForComposer(config.selectors, 6000, 150);
    if (!composer) {
      const report = buildCurrentReport();
      return {
        ok: false,
        errorCode: 'COMPOSER_NOT_FOUND',
        errorDetail:
          'Gemini prompt composer not found on this page. Ensure you are logged into gemini.google.com/app. ' +
          composerDiagnosticTail(),
        actualModel: report.actualModel,
        actualThinking: report.actualThinking,
      };
    }

    // 1. Model + thinking selection (never fatal; verifies after click & records seen=[...] on miss)
    await selectModelAndThinkingSafe(
      rawRequestedModel || requestedModel,
      requestedThinking,
      config.selectors,
      config.modelLabels,
      config.thinkingLabels
    );

    // 1b. A late Gemini re-render after a partition switch can still flip the picker back to Auto: re-verify once.
    if (requestedModel && requestedModel !== 'pc_default') {
      if (partitionChanged) await sleep(200);
      const cands = getModelCandidateLabels(requestedModel, config.modelLabels);
      const cur = readActiveModelLabel(config.selectors);
      if (cur && !doesLabelMatchAny(cur, cands)) {
        await selectModelAndThinkingSafe(
          rawRequestedModel || requestedModel,
          requestedThinking,
          config.selectors,
          config.modelLabels,
          config.thinkingLabels
        );
      }
    }

    // 2. Snapshot pre-existing response wrappers
    const existingWrappers = getResponseWrappers(config.selectors);
    for (const el of existingWrappers) {
      el.setAttribute('data-mmd-seen', '1');
    }
    const initialCount = existingWrappers.length;
    const prevLastBody =
      initialCount > 0
        ? resolveAnswerBodyElement(existingWrappers[initialCount - 1], config.selectors)
        : null;
    const prevLastText = prevLastBody ? extractResponseMarkdown(prevLastBody).markdown : '';

    const activeComposer =
      findComposerDeep(config.selectors) ||
      (composer.isConnected ? composer : null) ||
      (await findComposerByContainerFocusAsync());
    if (!activeComposer || !activeComposer.isConnected) {
      const report = buildCurrentReport();
      return {
        ok: false,
        errorCode: 'COMPOSER_NOT_FOUND',
        errorDetail: 'Gemini prompt composer disappeared before prompt injection. ' + composerDiagnosticTail(),
        actualModel: report.actualModel,
        actualThinking: report.actualThinking,
      };
    }

    // 3. Optional Box/image attachment paste if present on job
    if (attachmentUrl) {
      await pasteImageAttachmentIntoComposer(activeComposer, attachmentUrl);
    }

    // 4. Inject prompt text and verify composer was filled
    const injectRes = await injectPromptIntoComposer(activeComposer, prompt);
    if (!injectRes.ok) {
      const report = buildCurrentReport();
      const truncated = injectRes.gotLen > 0;
      return {
        ok: false,
        errorCode: truncated ? 'INJECT_TRUNCATED' : 'PROMPT_FILL_FAILED',
        errorDetail: truncated
          ? `Prompt truncated in composer (${injectRes.gotLen}/${injectRes.expectedLen} chars, stage=${injectRes.stage}); not sent.`
          : 'Unable to fill prompt text into the Gemini composer.',
        actualModel: report.actualModel,
        actualThinking: report.actualThinking,
      };
    }
    await sleep(150);

    // 5. Re-read detectedModel and detectedThinking right before clicking Send for honest reporting
    const preSendDetectedModel = readActiveModelLabel(config.selectors);
    const preSendDetectedThinking = readActiveThinkingLabel(config.selectors);
    const preSendReport = buildTransparentModelReport({
      rawRequestedModel,
      normalizedRequestedModel: requestedModel,
      detectedModel: preSendDetectedModel,
      detectedThinking: preSendDetectedThinking,
      modelLabels: config.modelLabels,
    });

    let sent = false;
    const sendDeadline = Date.now() + 2000;
    while (Date.now() < sendDeadline && !sent) {
      const sendBtn = findSendButtonDeep(config.selectors);
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        try {
          triggerSafeClick(sendBtn);
          sent = true;
          break;
        } catch {
          // fall through to Enter fallback
        }
      }
      await sleep(80);
    }

    if (!sent) {
      activeComposer.focus();
      const enterInit = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        composed: true,
        cancelable: true,
      };
      activeComposer.dispatchEvent(new KeyboardEvent('keydown', enterInit));
      activeComposer.dispatchEvent(new KeyboardEvent('keyup', enterInit));
      await sleep(450);
      const stillHasFullPrompt =
        String(prompt || '').trim().length > 0 &&
        readComposerText(activeComposer).trim().length >= Math.min(20, String(prompt || '').trim().length);
      if (stillHasFullPrompt && !isGenerating(config.selectors) && getResponseWrappers(config.selectors).length <= initialCount) {
        return {
          ok: false,
          errorCode: 'SEND_FAILED',
          errorDetail:
            'Gemini Send button could not be clicked and Enter did not submit the prompt. ' +
            composerDiagnosticTail(),
          actualModel: preSendReport.actualModel,
          actualThinking: preSendReport.actualThinking,
        };
      }
    }

    if (jobId) submittedJobIds.add(jobId);

    return {
      ok: true,
      detectedModel: preSendDetectedModel,
      detectedThinking: preSendDetectedThinking,
      resolvedModel: preSendReport.actualModel,
      actualModel: preSendReport.actualModel,
      resolvedThinking: preSendReport.actualThinking,
      actualThinking: preSendReport.actualThinking,
      initialCount,
      prevLastTextHash: quickHash(prevLastText),
      submittedAt: Date.now(),
    };
  }

  function snapshotGeminiResponse({ initialCount, prevLastTextHash, includeMarkdown, includeImages }) {
    const wrappers = getResponseWrappers(config.selectors);
    let targetWrapper = wrappers.findLast((el) => el.getAttribute('data-mmd-seen') !== '1') || null;
    if (!targetWrapper && wrappers.length > (initialCount || 0)) {
      targetWrapper = wrappers[wrappers.length - 1];
    }
    if (!targetWrapper && wrappers.length > 0 && prevLastTextHash) {
      const last = wrappers[wrappers.length - 1];
      const body = resolveAnswerBodyElement(last, config.selectors);
      const { markdown: md } = extractResponseMarkdown(body);
      if (md && quickHash(md) !== prevLastTextHash) {
        targetWrapper = last;
      }
    }

    const generating = isGenerating(config.selectors, targetWrapper);
    // Polling path stays on Light-DOM selectors only; the full shadow-aware lookup is for one-off reads.
    const activeModel = runLightOnly(() => readActiveModelLabelImpl(config.selectors));
    const activeThinking = runLightOnly(() => readActiveThinkingLabelImpl(config.selectors));

    if (!targetWrapper) {
      const runtimeErr = detectGeminiRuntimeError('');
      return {
        ok: true,
        hasNewResponse: false,
        textLength: 0,
        snapshotHash: '0:0',
        isGenerating: generating,
        hasActionButtons: false,
        resolvedModel: activeModel,
        actualModel: activeModel,
        resolvedThinking: activeThinking,
        actualThinking: activeThinking,
        ...(runtimeErr || {}),
      };
    }

    const bodyEl = resolveAnswerBodyElement(targetWrapper, config.selectors);
    // Cheap text read while polling; the full markdown/image serializer only runs for the final snapshot.
    let md;
    let rawImages = [];
    if (includeMarkdown) {
      const ext = extractResponseMarkdown(bodyEl, { collectImages: Boolean(includeImages) });
      md = ext.markdown;
      rawImages = ext.images || [];
    } else {
      md = String((bodyEl && bodyEl.textContent) || '').replace(/\s+/g, ' ').trim();
    }
    const hasActions = hasPostResponseActions(targetWrapper);
    const runtimeErr = !generating ? detectGeminiRuntimeError(md) : null;
    const transient = isTransientStatusText(md.replace(/__MARGINMD_IMG_\d+__/g, ''));
    const pendingImages = hasPendingImages(targetWrapper);
    const hasImages = hasImageHolder(targetWrapper) || (rawImages && rawImages.length > 0);

    return {
      ok: true,
      hasNewResponse: true,
      isTransient: transient && !hasImages,
      pendingImages,
      textLength: transient && !hasImages ? 0 : md.length,
      snapshotHash: quickHash(md),
      isGenerating: generating,
      hasActionButtons: hasActions,
      resolvedModel: activeModel,
      actualModel: activeModel,
      resolvedThinking: activeThinking,
      actualThinking: activeThinking,
      markdown: includeMarkdown && !(transient && !hasImages) ? md : undefined,
      images: includeMarkdown && includeImages ? rawImages : [],
      ...(runtimeErr || {}),
    };
  }

  async function waitForGeminiCompletion({ jobId, initialCount, prevLastTextHash, timeoutMs }) {
    const deadline = Date.now() + timeoutMs;
    let lastSnapshotHash = '';
    let lastChangeAt = 0;
    let pollTicks = 0;
    let actionsSeenAt = 0;
    let imageWaitStart = 0;
    let lastObservedModel = currentActiveModel || '';
    let lastObservedThinking = currentActiveThinking || null;

    let lastTouchAt = 0;

    while (Date.now() < deadline) {
      await sleep(250);
      pollTicks += 1;

      // Activity heartbeat so the MarginMD client's activity-aware timeout does not abort a live job
      if (Date.now() - lastTouchAt >= 4000) {
        lastTouchAt = Date.now();
        void touchRunningJob(jobId);
      }

      if (pollTicks % 20 === 0) {
        if (await isJobCancelledRemotely(jobId)) {
          return { ok: false, cancelled: true, error: 'Job cancelled by MarginMD client.' };
        }
      }

      const poll = snapshotGeminiResponse({
        initialCount,
        prevLastTextHash,
        includeMarkdown: false,
        includeImages: false,
      });

      if (!poll || !poll.ok) continue;
      if (poll.actualModel || poll.resolvedModel) {
        lastObservedModel = poll.actualModel || poll.resolvedModel;
      }
      if (typeof poll.actualThinking === 'string' && poll.actualThinking) {
        lastObservedThinking = poll.actualThinking;
      }

      if (poll.errorCode === 'RATE_LIMIT') {
        return {
          ok: false,
          errorCode: 'RATE_LIMIT',
          errorDetail: poll.errorDetail || 'Gemini Web reported a usage/rate limit.',
          error: poll.errorDetail || 'Gemini Web reported a usage/rate limit.',
          actualModel: lastObservedModel,
          actualThinking: lastObservedThinking,
        };
      }

      if (!poll.hasNewResponse || poll.textLength === 0) continue;

      if (poll.snapshotHash !== lastSnapshotHash) {
        lastSnapshotHash = poll.snapshotHash;
        lastChangeAt = Date.now();
        continue;
      }

      const stableMs = Date.now() - lastChangeAt;
      if (poll.isGenerating) {
        lastChangeAt = Date.now();
        actionsSeenAt = 0;
        imageWaitStart = 0;
        continue;
      }
      if (poll.pendingImages) {
        if (!imageWaitStart) imageWaitStart = Date.now();
        if (Date.now() - imageWaitStart < 10000) continue;
      }
      if (poll.hasActionButtons) {
        if (!actionsSeenAt) actionsSeenAt = Date.now();
      } else {
        actionsSeenAt = 0;
      }
      const fastComplete = poll.hasActionButtons && Date.now() - actionsSeenAt >= 400 && stableMs >= 400;
      const cleanStabilityComplete = !poll.hasActionButtons && stableMs >= 2500;
      const fallbackStabilityComplete = false;

      if (fastComplete || cleanStabilityComplete || fallbackStabilityComplete) {
        const finalPoll = snapshotGeminiResponse({
          initialCount,
          prevLastTextHash,
          includeMarkdown: true,
          includeImages: true,
        });
        if (finalPoll && finalPoll.errorCode === 'RATE_LIMIT') {
          return {
            ok: false,
            errorCode: 'RATE_LIMIT',
            errorDetail: finalPoll.errorDetail || 'Gemini Web reported a usage/rate limit.',
            error: finalPoll.errorDetail || 'Gemini Web reported a usage/rate limit.',
            actualModel: finalPoll.actualModel || lastObservedModel,
            actualThinking: finalPoll.actualThinking || lastObservedThinking,
          };
        }
        if (finalPoll && finalPoll.ok && finalPoll.markdown) {
          return {
            ok: true,
            markdown: finalPoll.markdown,
            images: Array.isArray(finalPoll.images) ? finalPoll.images : [],
            resolvedModel: finalPoll.actualModel || finalPoll.resolvedModel || lastObservedModel,
            actualModel: finalPoll.actualModel || finalPoll.resolvedModel || lastObservedModel,
            resolvedThinking:
              finalPoll.actualThinking || finalPoll.resolvedThinking || lastObservedThinking,
            actualThinking:
              finalPoll.actualThinking || finalPoll.resolvedThinking || lastObservedThinking,
          };
        }
      }
    }

    // Last-chance scrape before timing out
    const finalPoll = snapshotGeminiResponse({
      initialCount,
      prevLastTextHash,
      includeMarkdown: true,
      includeImages: true,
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
        images: Array.isArray(finalPoll.images) ? finalPoll.images : [],
        resolvedModel: finalPoll.actualModel || finalPoll.resolvedModel || lastObservedModel,
        actualModel: finalPoll.actualModel || finalPoll.resolvedModel || lastObservedModel,
        resolvedThinking:
          finalPoll.actualThinking || finalPoll.resolvedThinking || lastObservedThinking,
        actualThinking:
          finalPoll.actualThinking || finalPoll.resolvedThinking || lastObservedThinking,
      };
    }

    const timeoutDetail = `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Gemini Web completion.`;
    return {
      ok: false,
      errorCode: 'TIMEOUT',
      errorDetail: timeoutDetail,
      error: timeoutDetail,
      actualModel: lastObservedModel,
      actualThinking: lastObservedThinking,
    };
  }

  async function handleBridgeJob(job) {
    if (!config.enabled || !job || !job.id || processingJobIds.has(job.id) || completedJobIds.has(job.id) || isBusy) {
      return;
    }
    processingJobIds.add(job.id);
    isBusy = true;
    currentJobSummary = `Running job ${String(job.id).slice(0, 6)}…`;
    void sendRestHeartbeat(true);
    updateStatusPill();

    try {
      const claimed = await claimJob(job.id);
      if (!claimed) {
        return;
      }

      const { rawRequestedModel, requestedModel, requestedThinking } =
        resolveEffectiveJobModelAndThinking(claimed);
      const attachmentUrl =
        claimed.image_url || claimed.attachment_url || claimed.image_data_url || '';

      const submitRes = await submitPromptInPage({
        jobId: job.id,
        prompt: claimed.prompt,
        attachmentUrl,
        rawRequestedModel,
        requestedModel,
        requestedThinking,
      });

      if (!submitRes || !submitRes.ok) {
        const errCode = (submitRes && submitRes.errorCode) || 'DOM_BLOCKER';
        const errDetail =
          (submitRes && (submitRes.errorDetail || submitRes.error)) ||
          'Failed submitting prompt to Gemini Web.';
        const actualModel = (submitRes && submitRes.actualModel) || currentActiveModel || null;
        const actualThinking = (submitRes && submitRes.actualThinking) || null;
        await updateJob(job.id, {
          status: 'failed',
          actual_model: actualModel,
          actual_thinking: actualThinking,
          resolved_model: actualModel,
          resolved_thinking: actualThinking,
          error_code: errCode,
          error_detail: errDetail,
          error_message: errDetail,
        });
        appendJobLog({
          jobId: job.id,
          status: 'failed',
          requestedModel,
          errorCode: errCode,
          error: errDetail,
        });
        return;
      }

      if (config.partitionMode === 'notebook' || config.partitionMode === 'bound_rotate') {
        config = saveConfig({ threadJobCount: (config.threadJobCount || 0) + 1 });
      }

      const timeoutMs = Math.max(30, Math.min(300, Number(config.timeoutSeconds) || 120)) * 1000;
      const result = await waitForGeminiCompletion({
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
        // Authoritatively report the pre-send verified model & thinking (never echo requested thinking)
        const actualModel = submitRes.actualModel || 'Unknown';
        const actualThinking = submitRes.actualThinking || null;

        currentActiveModel = submitRes.detectedModel || readActiveModelLabel(config.selectors) || '';
        currentActiveThinking = actualThinking || '';

        const finalMarkdown = await processAndUploadResponseImages({
          markdown: result.markdown,
          images: result.images || [],
          jobId: job.id,
          userId: claimed.user_id || null,
        });

        await updateJob(job.id, {
          status: 'completed',
          response_markdown: finalMarkdown,
          resolved_model: actualModel,
          resolved_thinking: actualThinking,
          actual_model: actualModel,
          actual_thinking: actualThinking,
          error_code: null,
          error_detail: null,
          error_message: null,
        });
        appendJobLog({
          jobId: job.id,
          status: 'completed',
          requestedModel,
          resolvedModel: actualThinking ? `${actualModel} (${actualThinking})` : actualModel,
        });
      } else {
        const errCode = (result && result.errorCode) || 'NO_RESPONSE';
        const errDetail =
          (result && (result.errorDetail || result.error)) || 'Gemini Web did not return a response.';
        const actualModel = submitRes.actualModel || (result && result.actualModel) || null;
        const actualThinking = submitRes.actualThinking || (result && result.actualThinking) || null;
        await updateJob(job.id, {
          status: 'failed',
          actual_model: actualModel,
          actual_thinking: actualThinking,
          resolved_model: actualModel,
          resolved_thinking: actualThinking,
          error_code: errCode,
          error_detail: errDetail,
          error_message: errDetail,
        });
        appendJobLog({
          jobId: job.id,
          status: 'failed',
          requestedModel,
          errorCode: errCode,
          error: errDetail,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unexpected relay error';
      lastError = errMsg;
      try {
        await updateJob(job.id, {
          status: 'failed',
          error_code: 'RELAY_ERROR',
          error_detail: errMsg,
          error_message: errMsg,
        });
      } catch {
        // Ignore secondary update failure
      }
      appendJobLog({
        jobId: job.id,
        status: 'failed',
        requestedModel: job.requested_model || 'pc_default',
        errorCode: 'RELAY_ERROR',
        error: errMsg,
      });
    } finally {
      processingJobIds.delete(job.id);
      if (completedJobIds.size > 200) {
        const first = completedJobIds.values().next().value;
        if (first) completedJobIds.delete(first);
      }
      isBusy = false;
      currentJobSummary = '';
      void sendRestHeartbeat(true);
      updateStatusPill();
      void pollQueuedJobs();
    }
  }

  async function pollQueuedJobs() {
    if (!tabRelayActive || !config.enabled || !isPairedConfig(config) || isBusy) return;
    // A slow/hung request must never lock out future polls: stale in-flight flags expire after 6s.
    if (pollInFlight && Date.now() - pollStartedAt < 6000) return;
    const hash = await ensureTokenHash();
    if (!hash) return;
    const mySeq = ++pollSeq;
    pollInFlight = true;
    pollStartedAt = Date.now();
    let rows = null;
    try {
      rows = await supabaseRest(
        `bridge_jobs?pairing_token_hash=eq.${encodeURIComponent(hash)}&status=eq.queued&order=created_at.asc&limit=5`,
        { method: 'GET' }
      );
      markRestSuccess(false);
    } catch (err) {
      markRestFailure(err instanceof Error ? err.message : 'REST poll failed');
    } finally {
      // Release before running jobs so the post-job immediate re-poll is never dropped
      if (pollSeq === mySeq) pollInFlight = false;
    }
    if (Array.isArray(rows) && rows.length > 0) {
      for (const job of rows) {
        if (!isBusy && tabRelayActive && config.enabled) {
          await handleBridgeJob(job);
        }
      }
    }
  }

  // ---- Compact Draggable Floating Status Pill & Config Modal ----

  let pillRoot = null;
  let pillDot = null;
  let pillLabel = null;
  let pauseBtn = null;
  let tabToggleBtn = null;
  let modalBackdrop = null;

  function computeStatusSummary() {
    if (!tabRelayActive) {
      return { color: '#64748b', text: 'MarginMD Relay · Standby' };
    }
    if (!isPairedConfig(config)) {
      return { color: '#94a3b8', text: `MarginMD Relay v${SCRIPT_VERSION} · Not Paired` };
    }
    if (!config.enabled) {
      return { color: '#64748b', text: `MarginMD Relay v${SCRIPT_VERSION} · Paused` };
    }
    if (isBusy) {
      return {
        color: '#f59e0b',
        text: `MarginMD Relay v${SCRIPT_VERSION} · ${currentJobSummary || 'Running job…'}`,
      };
    }
    if (restConnected && !restError) {
      return { color: '#10b981', text: `MarginMD Relay v${SCRIPT_VERSION} · Connected` };
    }
    if (restConnected && restError) {
      return { color: '#f59e0b', text: `MarginMD Relay v${SCRIPT_VERSION} · Retrying…` };
    }
    if (restError) {
      return { color: '#ef4444', text: `MarginMD Relay v${SCRIPT_VERSION} · Connection Error` };
    }
    return { color: '#f59e0b', text: `MarginMD Relay v${SCRIPT_VERSION} · Connecting…` };
  }

  function updateStatusPill() {
    if (!pillRoot || !pillDot || !pillLabel || !pauseBtn || !tabToggleBtn) return;
    const { color, text } = computeStatusSummary();
    pillDot.style.background = color;
    pillLabel.textContent = text;
    if (!tabRelayActive) {
      pillRoot.style.padding = '4px 8px';
      pillRoot.style.opacity = '0.78';
      pillRoot.style.fontSize = '10.5px';
      pillDot.style.width = '7px';
      pillDot.style.height = '7px';
      pillRoot.title =
        'MarginMD Relay is in Standby on this tab. Click "Use This Tab" to activate, or click pill for config.';
      pauseBtn.style.display = 'none';
      tabToggleBtn.textContent = 'Use This Tab';
      tabToggleBtn.style.background = '#0f766e';
      tabToggleBtn.style.borderColor = '#14b8a6';
      tabToggleBtn.style.color = '#ffffff';
      return;
    }

    pillRoot.style.padding = '6px 10px';
    pillRoot.style.opacity = '1';
    pillRoot.style.fontSize = '11px';
    pillDot.style.width = '8px';
    pillDot.style.height = '8px';
    const tooltipParts = [];
    if (lastError) tooltipParts.push(`Last error: ${lastError}`);
    if (lastWarning) tooltipParts.push(`Last warning: ${lastWarning}`);
    pillRoot.title =
      tooltipParts.length > 0
        ? `${tooltipParts.join('\n')}\nClick to open MarginMD Relay config`
        : 'Click to open MarginMD Relay config';
    pauseBtn.textContent = config.enabled ? 'Pause' : 'Resume';
    pauseBtn.style.display = isPairedConfig(config) ? 'inline-flex' : 'none';
    tabToggleBtn.textContent = 'Standby';
    tabToggleBtn.style.background = 'rgba(30, 41, 59, 0.9)';
    tabToggleBtn.style.borderColor = 'rgba(148, 163, 184, 0.35)';
    tabToggleBtn.style.color = '#e2e8f0';
  }

  function openConfigModal() {
    if (modalBackdrop) {
      modalBackdrop.remove();
      modalBackdrop = null;
    }
    config = loadConfig();

    const backdrop = document.createElement('div');
    backdrop.id = 'marginmd-relay-modal-backdrop';
    Object.assign(backdrop.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483647',
      background: 'rgba(15, 23, 42, 0.55)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    });

    const card = document.createElement('div');
    Object.assign(card.style, {
      width: 'min(460px, 92vw)',
      maxHeight: '88vh',
      overflowY: 'auto',
      background: '#0f172a',
      color: '#f8fafc',
      border: '1px solid #334155',
      borderRadius: '14px',
      padding: '16px',
      boxShadow: '0 20px 50px rgba(0,0,0,0.45)',
      fontSize: '12px',
    });

    const closeModal = () => {
      backdrop.remove();
      modalBackdrop = null;
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    const recentLogs = getJobLog().slice(0, 5);
    const logsHtml =
      recentLogs.length === 0
        ? '<div style="color:#94a3b8;font-size:11px;">No jobs run yet.</div>'
        : recentLogs
            .map((entry) => {
              const badgeColor = entry.status === 'completed' ? '#10b981' : '#ef4444';
              const detail = entry.resolvedModel || entry.errorCode || entry.error || '';
              return `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid #1e293b;font-size:11px;">
                <span style="color:${badgeColor};font-weight:600;">${entry.status}</span>
                <span style="color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${String(detail).replace(/</g, '&lt;')}</span>
              </div>`;
            })
            .join('');

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <div>
          <div style="font-size:14px;font-weight:700;">MarginMD PC Relay <span style="color:#5eead4;font-weight:600;">v${SCRIPT_VERSION}</span></div>
          <div style="font-size:11px;color:#94a3b8;">Auto-updating Tampermonkey Userscript</div>
        </div>
        <button id="mmd-close-btn" type="button" style="background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:8px;padding:4px 9px;cursor:pointer;">✕</button>
      </div>

      <div style="margin-bottom:10px;padding:8px 10px;border-radius:10px;background:#1e293b;border:1px solid #334155;font-size:11px;color:#cbd5e1;">
        <strong>Tip:</strong> Open MarginMD Settings → PC Remote Relay and click <strong>Auto-Pair With Tampermonkey</strong>, or paste your Config JSON below.
      </div>

      <label style="display:block;margin-bottom:8px;">
        <span style="display:block;font-weight:600;margin-bottom:3px;">Paste Config JSON (optional quick import)</span>
        <textarea id="mmd-json-import" rows="2" placeholder='{"supabaseUrl":"...","supabaseAnonKey":"...","pairingToken":"..."}' style="width:100%;box-sizing:border-box;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px;font-family:monospace;font-size:11px;"></textarea>
      </label>

      <label style="display:block;margin-bottom:8px;">
        <span style="display:block;font-weight:600;margin-bottom:3px;">Supabase URL</span>
        <input id="mmd-url" type="url" value="${String(config.supabaseUrl || '').replace(/"/g, '&quot;')}" placeholder="https://xxxx.supabase.co" style="width:100%;box-sizing:border-box;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px;font-family:monospace;font-size:11px;" />
      </label>

      <label style="display:block;margin-bottom:8px;">
        <span style="display:block;font-weight:600;margin-bottom:3px;">Supabase Anon Key</span>
        <input id="mmd-key" type="password" value="${String(config.supabaseAnonKey || '').replace(/"/g, '&quot;')}" placeholder="eyJhbGci..." style="width:100%;box-sizing:border-box;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px;font-family:monospace;font-size:11px;" />
      </label>

      <label style="display:block;margin-bottom:8px;">
        <span style="display:block;font-weight:600;margin-bottom:3px;">Pairing Token</span>
        <input id="mmd-token" type="text" value="${String(config.pairingToken || '').replace(/"/g, '&quot;')}" placeholder="mmd_..." style="width:100%;box-sizing:border-box;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px;font-family:monospace;font-size:11px;" />
      </label>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
        <label style="display:block;">
          <span style="display:block;font-weight:600;margin-bottom:3px;">Device Name</span>
          <input id="mmd-device" type="text" value="${String(config.deviceName || 'PC Browser').replace(/"/g, '&quot;')}" style="width:100%;box-sizing:border-box;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px;font-size:11px;" />
        </label>
        <label style="display:block;">
          <span style="display:block;font-weight:600;margin-bottom:3px;">Timeout (sec)</span>
          <input id="mmd-timeout" type="number" min="30" max="300" value="${Number(config.timeoutSeconds) || 120}" style="width:100%;box-sizing:border-box;background:#020617;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px;font-size:11px;" />
        </label>
      </div>

      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <button id="mmd-clear-btn" type="button" style="background:#450a0a;color:#fecaca;border:1px solid #7f1d1d;border-radius:8px;padding:6px 10px;cursor:pointer;font-size:11px;">Reset Config</button>
        <div style="display:flex;gap:8px;">
          <button id="mmd-cancel-btn" type="button" style="background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:8px;padding:6px 12px;cursor:pointer;">Cancel</button>
          <button id="mmd-save-btn" type="button" style="background:#0f766e;color:#ffffff;border:none;border-radius:8px;padding:6px 14px;font-weight:600;cursor:pointer;">Save & Connect</button>
        </div>
      </div>

      <div style="border-top:1px solid #1e293b;padding-top:8px;">
        <div style="font-weight:600;margin-bottom:4px;color:#94a3b8;">Recent Jobs</div>
        ${logsHtml}
      </div>
    `;

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    modalBackdrop = backdrop;

    const jsonBox = card.querySelector('#mmd-json-import');
    const urlInput = card.querySelector('#mmd-url');
    const keyInput = card.querySelector('#mmd-key');
    const tokenInput = card.querySelector('#mmd-token');
    const deviceInput = card.querySelector('#mmd-device');
    const timeoutInput = card.querySelector('#mmd-timeout');

    jsonBox.addEventListener('input', () => {
      try {
        const parsed = JSON.parse(jsonBox.value.trim());
        if (parsed && typeof parsed === 'object') {
          if (parsed.supabaseUrl) urlInput.value = String(parsed.supabaseUrl).trim();
          if (parsed.supabaseAnonKey) keyInput.value = String(parsed.supabaseAnonKey).trim();
          if (parsed.pairingToken) tokenInput.value = String(parsed.pairingToken).trim();
          if (parsed.deviceName) deviceInput.value = String(parsed.deviceName).trim();
          if (parsed.timeoutSeconds) timeoutInput.value = String(parsed.timeoutSeconds);
        }
      } catch {
        // Wait for valid JSON
      }
    });

    card.querySelector('#mmd-close-btn').addEventListener('click', closeModal);
    card.querySelector('#mmd-cancel-btn').addEventListener('click', closeModal);

    card.querySelector('#mmd-clear-btn').addEventListener('click', () => {
      GM_deleteValue(CONFIG_STORAGE_KEY);
      config = loadConfig();
      tokenHash = '';
      lastError = '';
      restError = '';
      lastWarning = '';
      stopRelayLoops();
      updateStatusPill();
      closeModal();
    });

    card.querySelector('#mmd-save-btn').addEventListener('click', () => {
      config = saveConfig({
        enabled: true,
        supabaseUrl: urlInput.value.trim(),
        supabaseAnonKey: keyInput.value.trim(),
        pairingToken: tokenInput.value.trim(),
        deviceName: deviceInput.value.trim() || 'PC Browser',
        timeoutSeconds: Number(timeoutInput.value) || 120,
      });
      setTabRelayActive(true);
      tokenHash = '';
      lastError = '';
      restError = '';
      lastWarning = '';
      restConnected = false;
      consecutiveRestFailures = 0;
      closeModal();
      void startRelayLoops();
    });
  }

  function mountStatusPill() {
    if (pillRoot || !document.body) return;

    const root = document.createElement('div');
    root.id = 'marginmd-relay-status-pill';
    let savedPos = null;
    try {
      const raw = GM_getValue(PILL_POS_STORAGE_KEY, '');
      if (raw) savedPos = JSON.parse(raw);
    } catch {
      savedPos = null;
    }

    Object.assign(root.style, {
      position: 'fixed',
      right: savedPos && typeof savedPos.right === 'number' ? `${savedPos.right}px` : '16px',
      bottom: savedPos && typeof savedPos.bottom === 'number' ? `${savedPos.bottom}px` : '16px',
      zIndex: '2147483640',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '7px',
      padding: '6px 10px',
      borderRadius: '9999px',
      background: 'rgba(15, 23, 42, 0.88)',
      color: '#f8fafc',
      border: '1px solid rgba(148, 163, 184, 0.35)',
      boxShadow: '0 6px 18px rgba(0, 0, 0, 0.28)',
      backdropFilter: 'blur(8px)',
      fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      fontSize: '11px',
      fontWeight: '600',
      userSelect: 'none',
      cursor: 'grab',
      transition: 'opacity 150ms ease',
    });

    root.addEventListener('mouseenter', () => {
      root.style.opacity = '1';
    });
    root.addEventListener('mouseleave', () => {
      if (!tabRelayActive) root.style.opacity = '0.78';
    });

    const dot = document.createElement('span');
    Object.assign(dot.style, {
      width: '8px',
      height: '8px',
      borderRadius: '9999px',
      flexShrink: '0',
      background: '#94a3b8',
    });

    const label = document.createElement('span');
    label.style.whiteSpace = 'nowrap';
    label.style.cursor = 'pointer';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    Object.assign(toggle.style, {
      marginLeft: '4px',
      padding: '2px 7px',
      borderRadius: '9999px',
      border: '1px solid rgba(148, 163, 184, 0.35)',
      background: 'rgba(30, 41, 59, 0.9)',
      color: '#e2e8f0',
      fontSize: '10px',
      fontWeight: '600',
      cursor: 'pointer',
    });

    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      config = saveConfig({ enabled: !config.enabled });
      if (config.enabled && tabRelayActive) {
        void startRelayLoops();
      } else {
        stopRelayLoops();
      }
      updateStatusPill();
    });

    const tabBtn = document.createElement('button');
    tabBtn.type = 'button';
    Object.assign(tabBtn.style, {
      marginLeft: '2px',
      padding: '2px 7px',
      borderRadius: '9999px',
      border: '1px solid rgba(148, 163, 184, 0.35)',
      background: 'rgba(30, 41, 59, 0.9)',
      color: '#e2e8f0',
      fontSize: '10px',
      fontWeight: '600',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    });

    tabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!tabRelayActive) {
        setTabRelayActive(true);
        if (isPairedConfig(config)) {
          if (!config.enabled) {
            config = saveConfig({ enabled: true });
          }
          void startRelayLoops();
        } else {
          updateStatusPill();
        }
      } else {
        setTabRelayActive(false);
        stopRelayLoops();
        updateStatusPill();
      }
    });

    // Drag-to-reposition support
    let dragging = false;
    let draggedDistance = 0;
    let startX = 0;
    let startY = 0;
    let startRight = 16;
    let startBottom = 16;

    root.addEventListener('pointerdown', (e) => {
      if (e.target === toggle || e.target === tabBtn) return;
      dragging = true;
      draggedDistance = 0;
      startX = e.clientX;
      startY = e.clientY;
      startRight = parseFloat(root.style.right) || 16;
      startBottom = parseFloat(root.style.bottom) || 16;
      root.style.cursor = 'grabbing';
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });

    root.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      draggedDistance = Math.max(draggedDistance, Math.hypot(dx, dy));
      const nextRight = Math.max(8, Math.min(window.innerWidth - 140, startRight - dx));
      const nextBottom = Math.max(8, Math.min(window.innerHeight - 48, startBottom - dy));
      root.style.right = `${Math.round(nextRight)}px`;
      root.style.bottom = `${Math.round(nextBottom)}px`;
    });

    root.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      root.style.cursor = 'grab';
      try {
        root.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (draggedDistance > 6) {
        GM_setValue(
          PILL_POS_STORAGE_KEY,
          JSON.stringify({
            right: parseFloat(root.style.right) || 16,
            bottom: parseFloat(root.style.bottom) || 16,
          })
        );
      } else {
        openConfigModal();
      }
    });

    root.appendChild(dot);
    root.appendChild(label);
    root.appendChild(toggle);
    root.appendChild(tabBtn);
    document.body.appendChild(root);

    pillRoot = root;
    pillDot = dot;
    pillLabel = label;
    pauseBtn = toggle;
    tabToggleBtn = tabBtn;
    updateStatusPill();
  }

  // ---- Tampermonkey Menu Commands ----

  try {
    GM_registerMenuCommand('Configure MarginMD Relay', () => openConfigModal());
    GM_registerMenuCommand('Use This Tab / Standby (Per-Tab)', () => {
      if (!tabRelayActive) {
        setTabRelayActive(true);
        if (config.enabled && isPairedConfig(config)) {
          void startRelayLoops();
        } else {
          updateStatusPill();
        }
      } else {
        setTabRelayActive(false);
        stopRelayLoops();
        updateStatusPill();
      }
    });
    GM_registerMenuCommand('Pause / Resume MarginMD Relay', () => {
      config = saveConfig({ enabled: !config.enabled });
      if (config.enabled && tabRelayActive) {
        void startRelayLoops();
      } else {
        stopRelayLoops();
      }
      updateStatusPill();
    });
    GM_registerMenuCommand('Send Heartbeat & Poll Now', () => {
      if (!tabRelayActive) return;
      void sendRestHeartbeat(true);
      void pollQueuedJobs();
    });
  } catch {
    // Ignore if menu command registration is unavailable
  }

  // ---- Resilient Lifecycle Listeners (visibilitychange / focus / online / hashchange) ----

  window.addEventListener('hashchange', () => {
    if (!tabRelayActive && hasRelayUrlHash()) {
      setTabRelayActive(true);
      if (config.enabled && isPairedConfig(config)) {
        void startRelayLoops();
      } else {
        updateStatusPill();
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && tabRelayActive && config.enabled && isPairedConfig(config)) {
      void sendRestHeartbeat(true);
      void pollQueuedJobs();
    }
  });

  window.addEventListener('focus', () => {
    if (tabRelayActive && config.enabled && isPairedConfig(config)) {
      void sendRestHeartbeat();
      void pollQueuedJobs();
    }
  });

  window.addEventListener('online', () => {
    if (tabRelayActive && config.enabled && isPairedConfig(config)) {
      void startRelayLoops();
    }
  });

  // ---- Bootstrap ----
  mountStatusPill();
  if (tabRelayActive && config.enabled && isPairedConfig(config)) {
    void startRelayLoops();
  }
})();
