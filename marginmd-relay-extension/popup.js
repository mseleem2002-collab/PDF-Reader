/* MarginMD PC Gemini Web Relay — Popup Controller */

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

const $ = (id) => document.getElementById(id);

let currentBoundTabId = null;
let currentBoundTabUrl = '';
let currentThreadJobCount = 0;

function normalizePopupModel(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'gemini_auto' || clean === 'auto' || clean === 'auto_smart') return 'gemini_auto';
  if (clean === 'hydrogen' || clean === 'fast' || clean === 'flash') return 'hydrogen';
  if (clean === 'neon' || clean === 'thinking') return 'neon';
  if (clean === 'carbon' || clean === 'pro') return 'carbon';
  return 'pc_default';
}

function normalizePopupThinking(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'low' || clean === 'minimal') return 'low';
  if (clean === 'medium') return 'medium';
  if (clean === 'high') return 'high';
  if (clean === 'xhigh' || clean === 'x-high' || clean === 'extra high') return 'xhigh';
  return 'pc_default';
}

function setFeedback(text, isError = false) {
  const el = $('feedback');
  el.textContent = text || '';
  el.className = isError ? 'feedback error' : 'feedback';
}

function updatePartitionFieldVisibility() {
  const mode = $('partition-mode-select').value;
  $('notebook-fields').classList.toggle('hidden', mode !== 'notebook');
  $('bound-rotate-fields').classList.toggle('hidden', mode !== 'bound_rotate');
}

function updateAutoThinkingState() {
  const isAuto = $('default-model-select').value === 'gemini_auto';
  const thinkSelect = $('default-thinking-select');
  thinkSelect.disabled = isAuto;
  const hint = $('auto-thinking-hint');
  if (hint) hint.classList.toggle('hidden', !isAuto);
}

function renderStatus(res) {
  const runtime = res.runtime || {};
  const pill = $('status-pill');
  const status = runtime.status || 'paused';
  const labels = {
    online: 'Online',
    busy: 'Busy',
    offline: 'Offline',
    paused: 'Paused',
  };
  pill.textContent = labels[status] || 'Paused';
  pill.className = `pill pill-${status}`;

  const tabStatus = $('tab-status');
  const boundMeta = $('bound-tab-meta');
  currentBoundTabId = res.boundTabId ?? res.config?.boundTabId ?? null;
  currentBoundTabUrl = res.boundTabUrl || res.config?.boundTabUrl || '';
  currentThreadJobCount = Number(res.config?.threadJobCount) || 0;

  if (res.hasBoundTab) {
    const modelBits = [res.activeModel, res.activeThinking].filter(Boolean).join(' · ');
    tabStatus.textContent = modelBits
      ? `Bound Relay tab ready · ${modelBits}`
      : 'Bound Relay tab open';
    const shortUrl = currentBoundTabUrl.replace(/^https:\/\//i, '');
    boundMeta.textContent = `Bound Tab #${res.boundTabId} · ${shortUrl || 'gemini.google.com/app'} (jobs on thread: ${currentThreadJobCount})`;
  } else {
    tabStatus.textContent = 'Auto-opens dedicated Relay tab on next job';
    boundMeta.textContent =
      'No tab currently open — personal Gemini tabs are never touched.';
  }

  if (runtime.lastError && status === 'offline') {
    setFeedback(runtime.lastError, true);
  }
}

function renderJobLog(list) {
  const box = $('job-log');
  box.innerHTML = '';
  if (!Array.isArray(list) || list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'No relay jobs yet.';
    box.appendChild(empty);
    return;
  }

  for (const item of list) {
    const row = document.createElement('div');
    row.className = 'job-item';

    const top = document.createElement('div');
    top.className = 'job-top';

    const statusSpan = document.createElement('span');
    statusSpan.className = item.status === 'completed' ? 'job-ok' : 'job-fail';
    const errTag = item.errorCode ? ` [${item.errorCode}]` : '';
    statusSpan.textContent =
      item.status === 'completed'
        ? `✓ ${item.resolvedModel || item.requestedModel || 'Unknown'}`
        : `✕ Failed${errTag} (${item.requestedModel || 'pc_default'})`;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'muted';
    timeSpan.textContent = item.ts ? new Date(item.ts).toLocaleTimeString() : '';

    top.appendChild(statusSpan);
    top.appendChild(timeSpan);
    row.appendChild(top);

    if (item.diag) {
      const diagDiv = document.createElement('div');
      diagDiv.className = 'job-diag';
      diagDiv.textContent = item.diag;
      row.appendChild(diagDiv);
    }

    if (item.error) {
      const errDiv = document.createElement('div');
      errDiv.className = 'job-err';
      errDiv.textContent = item.error;
      row.appendChild(errDiv);
    }

    box.appendChild(row);
  }
}

function populateForm(cfg) {
  $('enabled-toggle').checked = Boolean(cfg.enabled);
  $('supabase-url').value = cfg.supabaseUrl || '';
  $('supabase-anon').value = cfg.supabaseAnonKey || '';
  $('pairing-token').value = cfg.pairingToken || '';

  const pMode =
    cfg.partitionMode === 'notebook' || cfg.partitionMode === 'bound_rotate'
      ? cfg.partitionMode
      : 'temporary';
  $('partition-mode-select').value = pMode;
  $('notebook-url').value = cfg.notebookUrl || '';
  $('notebook-rotate-every').value = String(
    Math.max(1, Math.min(100, Number(cfg.notebookRotateEvery) || 5))
  );
  $('bound-rotate-every').value = String(
    Math.max(1, Math.min(100, Number(cfg.boundRotateEvery) || 10))
  );
  updatePartitionFieldVisibility();

  $('default-model-select').value = normalizePopupModel(cfg.defaultModel);
  $('default-thinking-select').value = normalizePopupThinking(cfg.defaultThinking);
  updateAutoThinkingState();
  $('allow-override-toggle').checked = cfg.allowAppOverride !== false;
  $('keep-awake-toggle').checked = cfg.keepAwake !== false;
  $('timeout-seconds').value = String(
    Math.max(30, Math.min(300, Number(cfg.timeoutSeconds) || 120))
  );

  const mLabels = { ...DEFAULT_MODEL_LABELS, ...(cfg.modelLabels || {}) };
  $('label-gemini-auto').value = mLabels.gemini_auto;
  $('label-hydrogen').value = mLabels.hydrogen;
  $('label-neon').value = mLabels.neon;
  $('label-carbon').value = mLabels.carbon;

  const tLabels = { ...DEFAULT_THINKING_LABELS, ...(cfg.thinkingLabels || {}) };
  $('tlabel-low').value = tLabels.low;
  $('tlabel-medium').value = tLabels.medium;
  $('tlabel-high').value = tLabels.high;

  const sel = { ...DEFAULT_SELECTORS, ...(cfg.selectors || {}) };
  $('sel-composer').value = sel.composer;
  $('sel-send').value = sel.sendButton;
  $('sel-stop').value = sel.stopButton;
  $('sel-temp-chat').value = sel.tempChatButton;
  $('sel-response').value = sel.responseContainer;
  $('sel-picker').value = sel.modelPickerButton;
  $('sel-option').value = sel.modelOptionItem;
  $('sel-model-label').value = sel.activeModelLabel;
  $('sel-think-picker').value = sel.thinkingPickerButton;
  $('sel-think-option').value = sel.thinkingOptionItem;
  $('sel-think-label').value = sel.activeThinkingLabel;
}

function readFormConfig() {
  return {
    enabled: $('enabled-toggle').checked,
    supabaseUrl: $('supabase-url').value.trim(),
    supabaseAnonKey: $('supabase-anon').value.trim(),
    pairingToken: $('pairing-token').value.trim(),
    boundTabId: currentBoundTabId,
    boundTabUrl: currentBoundTabUrl,
    threadJobCount: currentThreadJobCount,
    partitionMode: $('partition-mode-select').value,
    notebookUrl: $('notebook-url').value.trim(),
    notebookRotateEvery: Math.max(1, Math.min(100, Number($('notebook-rotate-every').value) || 5)),
    boundRotateEvery: Math.max(1, Math.min(100, Number($('bound-rotate-every').value) || 10)),
    defaultModel: $('default-model-select').value,
    defaultThinking: $('default-thinking-select').value,
    allowAppOverride: $('allow-override-toggle').checked,
    keepAwake: $('keep-awake-toggle').checked,
    timeoutSeconds: Math.max(30, Math.min(300, Number($('timeout-seconds').value) || 120)),
    modelLabels: {
      gemini_auto: $('label-gemini-auto').value.trim() || DEFAULT_MODEL_LABELS.gemini_auto,
      hydrogen: $('label-hydrogen').value.trim() || DEFAULT_MODEL_LABELS.hydrogen,
      neon: $('label-neon').value.trim() || DEFAULT_MODEL_LABELS.neon,
      carbon: $('label-carbon').value.trim() || DEFAULT_MODEL_LABELS.carbon,
    },
    thinkingLabels: {
      low: $('tlabel-low').value.trim() || DEFAULT_THINKING_LABELS.low,
      medium: $('tlabel-medium').value.trim() || DEFAULT_THINKING_LABELS.medium,
      high: $('tlabel-high').value.trim() || DEFAULT_THINKING_LABELS.high,
      xhigh: DEFAULT_THINKING_LABELS.xhigh,
    },
    selectors: {
      composer: $('sel-composer').value.trim() || DEFAULT_SELECTORS.composer,
      sendButton: $('sel-send').value.trim() || DEFAULT_SELECTORS.sendButton,
      stopButton: $('sel-stop').value.trim() || DEFAULT_SELECTORS.stopButton,
      tempChatButton: $('sel-temp-chat').value.trim() || DEFAULT_SELECTORS.tempChatButton,
      responseContainer: $('sel-response').value.trim() || DEFAULT_SELECTORS.responseContainer,
      modelPickerButton: $('sel-picker').value.trim() || DEFAULT_SELECTORS.modelPickerButton,
      modelOptionItem: $('sel-option').value.trim() || DEFAULT_SELECTORS.modelOptionItem,
      activeModelLabel: $('sel-model-label').value.trim() || DEFAULT_SELECTORS.activeModelLabel,
      thinkingPickerButton:
        $('sel-think-picker').value.trim() || DEFAULT_SELECTORS.thinkingPickerButton,
      thinkingOptionItem:
        $('sel-think-option').value.trim() || DEFAULT_SELECTORS.thinkingOptionItem,
      activeThinkingLabel:
        $('sel-think-label').value.trim() || DEFAULT_SELECTORS.activeThinkingLabel,
    },
  };
}

async function saveAndNotify(feedbackMsg) {
  const relayConfig = readFormConfig();
  await chrome.storage.local.set({ relayConfig });
  const res = await chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED' });
  if (res && res.ok) {
    setFeedback(feedbackMsg || 'Saved & reconnecting…');
  } else {
    setFeedback((res && res.error) || 'Failed updating background worker', true);
  }
  setTimeout(refreshStatus, 600);
}

async function applyPastedConfigJson(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    setFeedback('Paste the JSON from MarginMD → Copy Config first.', true);
    return false;
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    setFeedback('Invalid JSON. Click "Copy Config" in MarginMD Settings and paste it here.', true);
    return false;
  }

  if (!parsed || typeof parsed !== 'object') {
    setFeedback('Config JSON must be an object.', true);
    return false;
  }

  const supabaseUrl = String(parsed.supabaseUrl || parsed.url || '').trim();
  const supabaseAnonKey = String(parsed.supabaseAnonKey || parsed.anonKey || '').trim();
  const pairingToken = String(parsed.pairingToken || parsed.pairingKey || '').trim();

  if (!supabaseUrl || !supabaseAnonKey || !pairingToken) {
    setFeedback(
      'Config JSON is missing supabaseUrl, supabaseAnonKey, or pairingToken.',
      true
    );
    return false;
  }

  $('supabase-url').value = supabaseUrl;
  $('supabase-anon').value = supabaseAnonKey;
  $('pairing-token').value = pairingToken;
  $('enabled-toggle').checked = parsed.enabled !== false;

  if (
    parsed.partitionMode === 'temporary' ||
    parsed.partitionMode === 'notebook' ||
    parsed.partitionMode === 'bound_rotate'
  ) {
    $('partition-mode-select').value = parsed.partitionMode;
    updatePartitionFieldVisibility();
  }
  if (typeof parsed.notebookUrl === 'string') {
    $('notebook-url').value = parsed.notebookUrl.trim();
  }
  if (typeof parsed.notebookRotateEvery === 'number') {
    $('notebook-rotate-every').value = String(
      Math.max(1, Math.min(100, Math.round(parsed.notebookRotateEvery)))
    );
  }
  if (typeof parsed.boundRotateEvery === 'number') {
    $('bound-rotate-every').value = String(
      Math.max(1, Math.min(100, Math.round(parsed.boundRotateEvery)))
    );
  }
  if (typeof parsed.timeoutSeconds === 'number') {
    $('timeout-seconds').value = String(
      Math.max(30, Math.min(300, Math.round(parsed.timeoutSeconds)))
    );
  }

  const pasteInput = $('paste-config-input');
  if (pasteInput) pasteInput.value = '';

  await saveAndNotify('Config imported & connecting…');
  return true;
}

async function refreshStatus() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    if (!res || !res.ok) return;
    populateForm(res.config || {});
    renderStatus(res);
    renderJobLog(res.jobLog || []);
  } catch (err) {
    setFeedback(err instanceof Error ? err.message : 'Unable to query status', true);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  void refreshStatus();

  $('enabled-toggle').addEventListener('change', () => {
    void saveAndNotify(
      $('enabled-toggle').checked ? 'Relay listening enabled.' : 'Relay listening paused.'
    );
  });

  $('partition-mode-select').addEventListener('change', () => {
    updatePartitionFieldVisibility();
    void saveAndNotify('Partition mode saved.');
  });

  $('default-model-select').addEventListener('change', () => {
    updateAutoThinkingState();
    void saveAndNotify('Default Model saved.');
  });

  $('default-thinking-select').addEventListener('change', () => {
    void saveAndNotify('Default Thinking level saved.');
  });

  $('allow-override-toggle').addEventListener('change', () => {
    void saveAndNotify(
      $('allow-override-toggle').checked
        ? 'MarginMD app overrides enabled.'
        : 'Extension popup Model & Thinking locked.'
    );
  });

  $('paste-config-input').addEventListener('paste', (ev) => {
    const text = ev.clipboardData?.getData('text') || '';
    if (text.trim().startsWith('{')) {
      ev.preventDefault();
      void applyPastedConfigJson(text);
    }
  });

  // Also allow pasting full Copy Config JSON directly into any credential input
  for (const fieldId of ['supabase-url', 'supabase-anon', 'pairing-token']) {
    $(fieldId).addEventListener('paste', (ev) => {
      const text = ev.clipboardData?.getData('text') || '';
      if (text.trim().startsWith('{')) {
        ev.preventDefault();
        void applyPastedConfigJson(text);
      }
    });
  }

  $('paste-config-btn').addEventListener('click', async () => {
    const manualText = $('paste-config-input').value.trim();
    if (manualText) {
      await applyPastedConfigJson(manualText);
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      await applyPastedConfigJson(clipText);
    } catch {
      setFeedback('Press Ctrl+V in the Quick Paste box above to paste your Config JSON.', true);
      $('paste-config-input').focus();
    }
  });

  $('save-btn').addEventListener('click', () => {
    void saveAndNotify('Configuration saved & connecting…');
  });

  $('open-bind-btn').addEventListener('click', async () => {
    setFeedback('Opening dedicated Relay tab…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'OPEN_OR_BIND_RELAY_TAB' });
      if (res && res.ok) {
        setFeedback(`Dedicated Relay tab bound (#${res.tabId}).`);
        void refreshStatus();
      } else {
        setFeedback((res && res.error) || 'Failed opening Relay tab.', true);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed opening Relay tab.', true);
    }
  });

  $('bind-current-btn').addEventListener('click', async () => {
    setFeedback('Binding current Gemini tab…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'BIND_CURRENT_TAB' });
      if (res && res.ok) {
        setFeedback(`Bound current Gemini tab (#${res.tab?.id}).`);
        void refreshStatus();
      } else {
        setFeedback((res && res.error) || 'Could not bind current tab.', true);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not bind current tab.', true);
    }
  });

  $('unbind-tab-btn').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'UNBIND_RELAY_TAB' });
    $('scrape-preview').classList.add('hidden');
    setFeedback('Unbound Relay tab.');
    void refreshStatus();
  });

  $('test-tab-btn').addEventListener('click', async () => {
    setFeedback('Checking bound Relay tab…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'TEST_GEMINI_TAB' });
      if (res && res.ok) {
        setFeedback(
          `Relay Tab OK · Model: ${res.activeModel} · Thinking: ${res.activeThinking} · Composer: ${res.composerFound ? 'Found' : 'Not found'} · Replies: ${res.responseCount}`,
          !res.composerFound
        );
      } else {
        setFeedback((res && res.error) || 'Relay tab check failed', true);
      }
      void refreshStatus();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Tab check failed', true);
    }
  });

  $('test-scrape-btn').addEventListener('click', async () => {
    const preview = $('scrape-preview');
    setFeedback('Scraping latest reply from bound Relay tab…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'TEST_SCRAPE_LAST_REPLY' });
      if (res && res.ok) {
        const snippet =
          res.markdown.length > 420 ? `${res.markdown.slice(0, 420)}\n…` : res.markdown;
        const thinkPart = res.resolvedThinking ? ` · ${res.resolvedThinking}` : '';
        const imgPart = res.imageCount ? ` · ${res.imageCount} img` : '';
        preview.textContent = `[${res.resolvedModel}${thinkPart} · ${res.charCount} chars${imgPart} · actions:${res.hasActionButtons ? 'yes' : 'no'} · streaming:${res.isGenerating ? 'yes' : 'no'}]\n\n${snippet}`;
        preview.classList.remove('hidden');
        setFeedback(
          `Scraped ${res.charCount} chars${imgPart} cleanly from reply #${res.responseCount}.`
        );
      } else {
        preview.classList.add('hidden');
        setFeedback((res && res.error) || 'Scrape test failed', true);
      }
    } catch (err) {
      preview.classList.add('hidden');
      setFeedback(err instanceof Error ? err.message : 'Scrape test failed', true);
    }
  });

  $('reset-selectors-btn').addEventListener('click', () => {
    $('timeout-seconds').value = '120';
    $('label-gemini-auto').value = DEFAULT_MODEL_LABELS.gemini_auto;
    $('label-hydrogen').value = DEFAULT_MODEL_LABELS.hydrogen;
    $('label-neon').value = DEFAULT_MODEL_LABELS.neon;
    $('label-carbon').value = DEFAULT_MODEL_LABELS.carbon;
    $('tlabel-low').value = DEFAULT_THINKING_LABELS.low;
    $('tlabel-medium').value = DEFAULT_THINKING_LABELS.medium;
    $('tlabel-high').value = DEFAULT_THINKING_LABELS.high;
    $('sel-composer').value = DEFAULT_SELECTORS.composer;
    $('sel-send').value = DEFAULT_SELECTORS.sendButton;
    $('sel-stop').value = DEFAULT_SELECTORS.stopButton;
    $('sel-temp-chat').value = DEFAULT_SELECTORS.tempChatButton;
    $('sel-response').value = DEFAULT_SELECTORS.responseContainer;
    $('sel-picker').value = DEFAULT_SELECTORS.modelPickerButton;
    $('sel-option').value = DEFAULT_SELECTORS.modelOptionItem;
    $('sel-model-label').value = DEFAULT_SELECTORS.activeModelLabel;
    $('sel-think-picker').value = DEFAULT_SELECTORS.thinkingPickerButton;
    $('sel-think-option').value = DEFAULT_SELECTORS.thinkingOptionItem;
    $('sel-think-label').value = DEFAULT_SELECTORS.activeThinkingLabel;
    setFeedback('Defaults restored. Click Save & Connect to apply.');
  });

  $('clear-log-btn').addEventListener('click', async () => {
    await chrome.storage.local.set({ relayJobLog: [] });
    renderJobLog([]);
  });
});
