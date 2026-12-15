/* MarginMD PC Gemini Web Relay — Popup Controller */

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

const $ = (id) => document.getElementById(id);

function setFeedback(text, isError = false) {
  const el = $('feedback');
  el.textContent = text || '';
  el.className = isError ? 'feedback error' : 'feedback';
}

function renderStatus(runtime, hasGeminiTab, activeModel) {
  const pill = $('status-pill');
  const status = (runtime && runtime.status) || 'paused';
  const labels = {
    online: 'Online',
    busy: 'Busy',
    offline: 'Offline',
    paused: 'Paused',
  };
  pill.textContent = labels[status] || 'Paused';
  pill.className = `pill pill-${status}`;

  const tabStatus = $('tab-status');
  if (hasGeminiTab) {
    tabStatus.textContent = activeModel
      ? `Gemini tab ready · ${activeModel}`
      : 'Gemini tab detected';
  } else {
    tabStatus.textContent = 'No gemini.google.com tab open';
  }

  if (runtime && runtime.lastError && status === 'offline') {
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
    statusSpan.textContent =
      item.status === 'completed'
        ? `✓ ${item.resolvedModel || item.requestedModel || 'Gemini Web'}`
        : `✕ Failed (${item.requestedModel || 'tab_default'})`;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'muted';
    timeSpan.textContent = item.ts ? new Date(item.ts).toLocaleTimeString() : '';

    top.appendChild(statusSpan);
    top.appendChild(timeSpan);
    row.appendChild(top);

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

  const labels = { ...DEFAULT_MODEL_LABELS, ...(cfg.modelLabels || {}) };
  $('label-fast').value = labels.fast;
  $('label-thinking').value = labels.thinking;
  $('label-pro').value = labels.pro;

  const sel = { ...DEFAULT_SELECTORS, ...(cfg.selectors || {}) };
  $('sel-composer').value = sel.composer;
  $('sel-send').value = sel.sendButton;
  $('sel-stop').value = sel.stopButton;
  $('sel-response').value = sel.responseContainer;
  $('sel-picker').value = sel.modelPickerButton;
  $('sel-option').value = sel.modelOptionItem;
  $('sel-model-label').value = sel.activeModelLabel;
}

function readFormConfig() {
  return {
    enabled: $('enabled-toggle').checked,
    supabaseUrl: $('supabase-url').value.trim(),
    supabaseAnonKey: $('supabase-anon').value.trim(),
    pairingToken: $('pairing-token').value.trim(),
    modelLabels: {
      fast: $('label-fast').value.trim() || DEFAULT_MODEL_LABELS.fast,
      thinking: $('label-thinking').value.trim() || DEFAULT_MODEL_LABELS.thinking,
      pro: $('label-pro').value.trim() || DEFAULT_MODEL_LABELS.pro,
    },
    selectors: {
      composer: $('sel-composer').value.trim() || DEFAULT_SELECTORS.composer,
      sendButton: $('sel-send').value.trim() || DEFAULT_SELECTORS.sendButton,
      stopButton: $('sel-stop').value.trim() || DEFAULT_SELECTORS.stopButton,
      responseContainer: $('sel-response').value.trim() || DEFAULT_SELECTORS.responseContainer,
      modelPickerButton: $('sel-picker').value.trim() || DEFAULT_SELECTORS.modelPickerButton,
      modelOptionItem: $('sel-option').value.trim() || DEFAULT_SELECTORS.modelOptionItem,
      activeModelLabel: $('sel-model-label').value.trim() || DEFAULT_SELECTORS.activeModelLabel,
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

async function refreshStatus() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    if (!res || !res.ok) return;
    populateForm(res.config || {});
    renderStatus(res.runtime, res.hasGeminiTab, res.activeModel);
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

  $('save-btn').addEventListener('click', () => {
    void saveAndNotify('Configuration saved & connecting…');
  });

  $('test-tab-btn').addEventListener('click', async () => {
    setFeedback('Checking active Gemini Web tab…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'TEST_GEMINI_TAB' });
      if (res && res.ok) {
        setFeedback(
          `Tab OK · Model: ${res.activeModel} · Composer: ${res.composerFound ? 'Found' : 'Not found'}`,
          !res.composerFound
        );
      } else {
        setFeedback((res && res.error) || 'Gemini tab check failed', true);
      }
      void refreshStatus();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Tab check failed', true);
    }
  });

  $('reset-selectors-btn').addEventListener('click', () => {
    $('label-fast').value = DEFAULT_MODEL_LABELS.fast;
    $('label-thinking').value = DEFAULT_MODEL_LABELS.thinking;
    $('label-pro').value = DEFAULT_MODEL_LABELS.pro;
    $('sel-composer').value = DEFAULT_SELECTORS.composer;
    $('sel-send').value = DEFAULT_SELECTORS.sendButton;
    $('sel-stop').value = DEFAULT_SELECTORS.stopButton;
    $('sel-response').value = DEFAULT_SELECTORS.responseContainer;
    $('sel-picker').value = DEFAULT_SELECTORS.modelPickerButton;
    $('sel-option').value = DEFAULT_SELECTORS.modelOptionItem;
    $('sel-model-label').value = DEFAULT_SELECTORS.activeModelLabel;
    setFeedback('Default selectors restored. Click Save & Connect to apply.');
  });

  $('clear-log-btn').addEventListener('click', async () => {
    await chrome.storage.local.set({ relayJobLog: [] });
    renderJobLog([]);
  });
});
