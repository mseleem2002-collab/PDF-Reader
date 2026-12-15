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
    'model-response .markdown-main-panel, model-response message-content .markdown, model-response .model-response-text, message-content .markdown',
  activeModelLabel:
    'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, .logo-pill-label-container, [data-test-id="model-selector-label"]',
};

const DEFAULT_MODEL_LABELS = {
  fast: 'Fast',
  thinking: 'Thinking',
  pro: 'Pro',
};

const $ = (id) => document.getElementById(id);

let currentBoundTabId = null;
let currentBoundTabUrl = '';

function setFeedback(text, isError = false) {
  const el = $('feedback');
  el.textContent = text || '';
  el.className = isError ? 'feedback error' : 'feedback';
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

  if (res.hasBoundTab) {
    tabStatus.textContent = res.activeModel
      ? `Bound Relay tab ready · ${res.activeModel}`
      : 'Bound Relay tab open';
    const shortUrl = currentBoundTabUrl.replace(/^https:\/\//i, '');
    boundMeta.textContent = `Bound Tab #${res.boundTabId} · ${shortUrl || 'gemini.google.com/app'}`;
  } else if (currentBoundTabUrl) {
    tabStatus.textContent = 'Dedicated Relay tab closed (click Open / Bind)';
    boundMeta.textContent = `Saved chat: ${currentBoundTabUrl.replace(/^https:\/\//i, '')} (closed)`;
  } else {
    tabStatus.textContent = 'No dedicated Relay tab bound yet';
    boundMeta.textContent = 'Not bound — personal Gemini tabs are never touched.';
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
  $('chat-mode-select').value = cfg.chatMode === 'new_chat' ? 'new_chat' : 'reuse';
  $('timeout-seconds').value = String(Math.max(30, Math.min(300, Number(cfg.timeoutSeconds) || 120)));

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
    boundTabId: currentBoundTabId,
    boundTabUrl: currentBoundTabUrl,
    chatMode: $('chat-mode-select').value === 'new_chat' ? 'new_chat' : 'reuse',
    timeoutSeconds: Math.max(30, Math.min(300, Number($('timeout-seconds').value) || 120)),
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

  $('chat-mode-select').addEventListener('change', () => {
    void saveAndNotify('Chat isolation mode updated.');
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
          `Relay Tab OK · Model: ${res.activeModel} · Composer: ${res.composerFound ? 'Found' : 'Not found'} · Replies: ${res.responseCount}`,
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
        preview.textContent = `[${res.resolvedModel} · ${res.charCount} chars · actions:${res.hasActionButtons ? 'yes' : 'no'} · streaming:${res.isGenerating ? 'yes' : 'no'}]\n\n${snippet}`;
        preview.classList.remove('hidden');
        setFeedback(`Scraped ${res.charCount} chars cleanly from reply #${res.responseCount}.`);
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
    setFeedback('Defaults restored. Click Save & Connect to apply.');
  });

  $('clear-log-btn').addEventListener('click', async () => {
    await chrome.storage.local.set({ relayJobLog: [] });
    renderJobLog([]);
  });
});
