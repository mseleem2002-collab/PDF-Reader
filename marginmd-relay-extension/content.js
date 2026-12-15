/* MarginMD PC Gemini Web Relay — Content Script (https://gemini.google.com/*)
 *
 * - Supports Temporary Chat activation, Model switching (Gemini Auto / Hydrogen /
 *   Neon / Carbon / Fast / Thinking / Pro), and Thinking Level switching
 *   (Low / Medium / High / xHigh) with graceful fallback if unavailable on the account.
 * - Reads back both `resolvedModel` and `resolvedThinking`.
 * - Strictly snapshots & tags pre-existing model response nodes before submitting.
 * - Prevents duplicate submissions per `jobId`.
 * - Supports background-driven polling (`SUBMIT_GEMINI_PROMPT` + `POLL_GEMINI_RESPONSE`)
 *   with layered completion signals (text + action buttons + stop gone + stability fallback).
 * - Cleanly serializes DOM to Markdown (headings, lists, bold/italic, code blocks, tables)
 *   while skipping `<model-thoughts>` drawers and UI chrome.
 * - Supports 1-click `SCRAPE_LAST_REPLY` testing from the extension popup.
 */

(() => {
  if (window.__MARGINMD_RELAY_CONTENT_LOADED__) return;
  window.__MARGINMD_RELAY_CONTENT_LOADED__ = true;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const submittedJobIds = new Set();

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
    'message-actions button',
    '.response-footer button',
    'copy-button button',
  ].join(', ');

  function queryFirst(selectorList, root = document) {
    if (!selectorList) return null;
    const parts = String(selectorList)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sel of parts) {
      try {
        const el = root.querySelector(sel);
        if (el) return el;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return null;
  }

  function queryAllCombined(selectorList, root = document) {
    if (!selectorList) return [];
    const parts = String(selectorList)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sel of parts) {
      try {
        const found = Array.from(root.querySelectorAll(sel));
        if (found.length > 0) return found;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return [];
  }

  function isElementVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  function cleanLabel(raw, fallback = '') {
    const text = String(raw || '')
      .replace(/arrow_drop_down|expand_more|keyboard_arrow_down|check|chevron_right/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return fallback;
    return text.length > 48 ? text.slice(0, 48).trim() : text;
  }

  function readActiveModelLabel(selectors) {
    const el = queryFirst(selectors && selectors.activeModelLabel);
    if (el) {
      const txt = cleanLabel(el.textContent || el.getAttribute('aria-label') || '', '');
      if (txt) return txt;
    }
    const fallbackBtn = document.querySelector(
      'header button[aria-haspopup="menu"], bard-mode-switcher button, button[data-test-id="bard-mode-menu-button"]'
    );
    if (fallbackBtn) {
      return cleanLabel(fallbackBtn.textContent || '', 'Gemini Web');
    }
    return 'Gemini Web';
  }

  function readActiveThinkingLabel(selectors) {
    const el = queryFirst(selectors && selectors.activeThinkingLabel);
    if (el) {
      const txt = cleanLabel(el.textContent || el.getAttribute('aria-label') || '', '');
      if (txt) return txt;
    }
    const fallback = document.querySelector(
      'button[aria-label*="Thinking"], button[data-test-id*="thinking"], button[aria-label*="Reasoning"]'
    );
    if (fallback) {
      const txt = cleanLabel(fallback.textContent || fallback.getAttribute('aria-label') || '', '');
      const m = txt.match(/\b(xhigh|high|medium|low)\b/i);
      if (m) return m[1];
      return txt;
    }
    return '';
  }

  async function ensureTemporaryChat(selectors) {
    // Check if already in Temporary Chat mode
    const alreadyTemp = Boolean(
      document.querySelector(
        '[data-test-id="temporary-chat-banner"], [aria-label*="Temporary chat"][aria-pressed="true"], .temporary-chat-indicator'
      ) || /temporary/i.test(window.location.pathname + window.location.search)
    );
    if (alreadyTemp) return true;

    const btn = queryFirst(selectors && selectors.tempChatButton);
    if (btn && isElementVisible(btn)) {
      try {
        btn.click();
        await sleep(500);
        return true;
      } catch {
        // Fallback gracefully to fresh /app chat
      }
    }
    return false;
  }

  function getResponseWrappers(selectors) {
    for (const sel of RESPONSE_WRAPPER_FALLBACKS) {
      try {
        const els = Array.from(document.querySelectorAll(sel)).filter(
          (el) => !el.closest('model-thoughts') && !el.closest('.thoughts-container')
        );
        if (els.length > 0) return els;
      } catch {
        // Ignore selector error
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

  function isGenerating(selectors) {
    const stopBtn = queryFirst(selectors && selectors.stopButton);
    if (stopBtn && isElementVisible(stopBtn)) return true;
    const streamingEl = document.querySelector(
      '[data-is-streaming="true"], .response-streaming, mat-progress-bar[mode="indeterminate"], .stop-icon'
    );
    if (streamingEl && isElementVisible(streamingEl)) return true;
    return false;
  }

  async function maybeSwitchModel(requestedModel, selectors, modelLabels) {
    const current = readActiveModelLabel(selectors);
    if (
      !requestedModel ||
      requestedModel === 'tab_default' ||
      requestedModel === 'extension_default' ||
      requestedModel === 'auto_smart'
    ) {
      return current;
    }

    const desiredLabel = (modelLabels && modelLabels[requestedModel]) || requestedModel;
    if (!desiredLabel) return current;

    if (current.toLowerCase().includes(desiredLabel.toLowerCase())) {
      return current;
    }

    const pickerBtn = queryFirst(selectors && selectors.modelPickerButton);
    if (!pickerBtn) {
      return current;
    }

    try {
      pickerBtn.click();
      await sleep(450);

      const items = queryAllCombined(selectors && selectors.modelOptionItem);
      const match = items.find((item) => {
        const t = (item.textContent || '').toLowerCase();
        return t.includes(desiredLabel.toLowerCase());
      });

      if (match) {
        match.click();
        await sleep(500);
        return readActiveModelLabel(selectors);
      }

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(150);
    } catch {
      // Graceful fallback to active tab model
    }
    return readActiveModelLabel(selectors);
  }

  async function maybeSwitchThinking(requestedThinking, selectors, thinkingLabels) {
    const current = readActiveThinkingLabel(selectors);
    if (
      !requestedThinking ||
      requestedThinking === 'tab_default' ||
      requestedThinking === 'extension_default' ||
      requestedThinking === 'auto'
    ) {
      return current;
    }

    const desiredLabel = (thinkingLabels && thinkingLabels[requestedThinking]) || requestedThinking;
    if (!desiredLabel) return current;

    if (current && current.toLowerCase().includes(desiredLabel.toLowerCase())) {
      return current;
    }

    const pickerBtn = queryFirst(selectors && selectors.thinkingPickerButton);
    if (!pickerBtn) {
      return current || requestedThinking;
    }

    try {
      pickerBtn.click();
      await sleep(400);

      const items = queryAllCombined(selectors && selectors.thinkingOptionItem);
      // Match exact word first (so "high" does not accidentally click "xhigh")
      const lowerDesired = desiredLabel.toLowerCase();
      const exactRegex = new RegExp(`\\b${lowerDesired.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      const match =
        items.find((item) => exactRegex.test(item.textContent || '')) ||
        items.find((item) => (item.textContent || '').toLowerCase().includes(lowerDesired));

      if (match) {
        match.click();
        await sleep(400);
        return readActiveThinkingLabel(selectors) || desiredLabel;
      }

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(150);
    } catch {
      // Graceful fallback if account/tier lacks thinking selector
    }
    return readActiveThinkingLabel(selectors) || current;
  }

  function injectPromptIntoComposer(composer, promptText) {
    composer.focus();

    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const proto = Object.getPrototypeOf(composer);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(composer, promptText);
      else composer.value = promptText;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    composer.innerHTML = '';
    const lines = String(promptText).split('\n');
    for (const line of lines) {
      const p = document.createElement('p');
      if (line.length === 0) {
        p.appendChild(document.createElement('br'));
      } else {
        p.textContent = line;
      }
      composer.appendChild(p);
    }

    composer.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: promptText,
      })
    );
    composer.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---- Clean DOM-to-Markdown Serializer ----
  function escapeTableCell(text) {
    return text
      .replace(/\|/g, '\\|')
      .replace(/\n+/g, '<br>')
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
        'mat-icon',
        'model-thoughts',
        'message-actions',
        'copy-button',
        'tts-control',
      ].includes(tag)
    ) {
      return true;
    }
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (
      el.classList.contains('code-block-decoration') ||
      el.classList.contains('buttons') ||
      el.classList.contains('header-formatted') ||
      el.classList.contains('thoughts-container') ||
      el.classList.contains('thought-content') ||
      el.classList.contains('response-footer') ||
      el.classList.contains('table-footer') ||
      el.classList.contains('export-sheets-button')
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

  function serializeTable(tableEl) {
    const rows = Array.from(tableEl.querySelectorAll('tr'));
    if (rows.length === 0) return '';
    const matrix = rows
      .map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          escapeTableCell(serializeChildren(cell, { inTable: true }).replace(/\s+/g, ' '))
        )
      )
      .filter((r) => r.length > 0);
    if (matrix.length === 0) return '';

    const colCount = Math.max(...matrix.map((r) => r.length));
    const padRow = (r) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push('');
      return copy;
    };

    const header = padRow(matrix[0]);
    const sep = new Array(colCount).fill('---');
    const body = matrix.slice(1).map(padRow);

    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...body.map((r) => `| ${r.join(' | ')} |`),
    ];
    return `\n\n${lines.join('\n')}\n\n`;
  }

  function serializeNode(node, ctx = {}) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      return ctx.inPre ? text : text.replace(/\u00a0/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node;
    if (shouldSkipNode(el)) return '';

    const tag = el.tagName.toLowerCase();

    if (tag === 'br') return ctx.inTable ? '<br>' : '\n';
    if (tag === 'hr') return '\n\n---\n\n';

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const inner = serializeChildren(el, ctx).trim();
      return inner ? `\n\n${'#'.repeat(level)} ${inner}\n\n` : '';
    }

    if (tag === 'strong' || tag === 'b') {
      const inner = serializeChildren(el, ctx).trim();
      return inner ? `**${inner}**` : '';
    }

    if (tag === 'em' || tag === 'i') {
      const inner = serializeChildren(el, ctx).trim();
      return inner ? `*${inner}*` : '';
    }

    if (tag === 'del' || tag === 's') {
      const inner = serializeChildren(el, ctx).trim();
      return inner ? `~~${inner}~~` : '';
    }

    if (tag === 'code') {
      if (ctx.inPre) return el.textContent || '';
      const raw = (el.textContent || '').replace(/`/g, '\\`');
      return raw ? `\`${raw}\`` : '';
    }

    if (tag === 'pre') {
      const codeEl = el.querySelector('code');
      const className = (codeEl && codeEl.className) || el.className || '';
      const langMatch = className.match(/language-([a-zA-Z0-9_+-]+)/);
      let lang = langMatch ? langMatch[1] : '';
      if (!lang) {
        const wrapper = el.closest('code-block');
        const labelEl = wrapper ? wrapper.querySelector('.code-block-decoration span') : null;
        if (labelEl) lang = (labelEl.textContent || '').trim().toLowerCase().split(/\s+/)[0] || '';
      }
      const codeText = (codeEl ? codeEl.textContent : el.textContent) || '';
      return `\n\n\`\`\`${lang}\n${codeText.replace(/\n$/, '')}\n\`\`\`\n\n`;
    }

    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      const label = serializeChildren(el, ctx).trim() || href;
      if (!href || href.startsWith('javascript:')) return label;
      return `[${label}](${href})`;
    }

    if (tag === 'blockquote') {
      const inner = serializeChildren(el, ctx).trim();
      if (!inner) return '';
      return `\n\n${inner
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}\n\n`;
    }

    if (tag === 'table') {
      return serializeTable(el);
    }

    if (tag === 'ul' || tag === 'ol') {
      const depth = ctx.listDepth || 0;
      const items = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === 'li');
      const lines = items.map((li, idx) => {
        const prefix = tag === 'ol' ? `${idx + 1}. ` : '- ';
        const indent = '  '.repeat(depth);
        const content = serializeChildren(li, { ...ctx, listDepth: depth + 1 })
          .replace(/^\n+|\n+$/g, '')
          .replace(/\n{2,}/g, '\n');
        return `${indent}${prefix}${content}`;
      });
      return `${depth === 0 ? '\n\n' : '\n'}${lines.join('\n')}${depth === 0 ? '\n\n' : ''}`;
    }

    if (tag === 'p') {
      const inner = serializeChildren(el, ctx).trim();
      return inner ? `\n\n${inner}\n\n` : '';
    }

    return serializeChildren(el, ctx);
  }

  function extractResponseMarkdown(containerEl) {
    if (!containerEl) return '';
    const raw = serializeNode(containerEl, {});
    return raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function quickHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${str.length}:${(h >>> 0).toString(16)}`;
  }

  async function submitGeminiPrompt({
    jobId,
    prompt,
    requestedModel,
    requestedThinking,
    useTemporaryChat,
    selectors,
    modelLabels,
    thinkingLabels,
  }) {
    if (jobId && submittedJobIds.has(jobId)) {
      return {
        ok: true,
        duplicateSkipped: true,
        resolvedModel: readActiveModelLabel(selectors),
        resolvedThinking: readActiveThinkingLabel(selectors),
      };
    }

    if (useTemporaryChat) {
      await ensureTemporaryChat(selectors);
    }

    const composer = queryFirst(selectors && selectors.composer);
    if (!composer) {
      return {
        ok: false,
        error:
          'Gemini prompt composer not found in the bound Relay tab. Open a Gemini chat or update CSS selectors in Advanced.',
      };
    }

    const resolvedModel = await maybeSwitchModel(requestedModel, selectors, modelLabels);
    const resolvedThinking = await maybeSwitchThinking(
      requestedThinking,
      selectors,
      thinkingLabels
    );

    // Strictly snapshot & tag all pre-existing model response nodes before sending
    const existingWrappers = getResponseWrappers(selectors);
    for (const el of existingWrappers) {
      el.setAttribute('data-mmd-seen', '1');
    }
    const initialCount = existingWrappers.length;
    const prevLastBody =
      initialCount > 0
        ? resolveAnswerBodyElement(existingWrappers[initialCount - 1], selectors)
        : null;
    const prevLastText = prevLastBody ? extractResponseMarkdown(prevLastBody) : '';

    if (jobId) submittedJobIds.add(jobId);

    injectPromptIntoComposer(composer, prompt);
    await sleep(300);

    let sent = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      const sendBtn = queryFirst(selectors && selectors.sendButton);
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        sendBtn.click();
        sent = true;
        break;
      }
      await sleep(150);
    }

    if (!sent) {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
        })
      );
    }

    return {
      ok: true,
      resolvedModel,
      resolvedThinking,
      initialCount,
      prevLastTextHash: quickHash(prevLastText),
      submittedAt: Date.now(),
    };
  }

  function pollGeminiResponse({ selectors, initialCount, prevLastTextHash, includeMarkdown }) {
    const wrappers = getResponseWrappers(selectors);
    let targetWrapper = wrappers.findLast((el) => el.getAttribute('data-mmd-seen') !== '1') || null;
    if (!targetWrapper && wrappers.length > (initialCount || 0)) {
      targetWrapper = wrappers[wrappers.length - 1];
    }
    if (!targetWrapper && wrappers.length > 0 && prevLastTextHash) {
      const last = wrappers[wrappers.length - 1];
      const body = resolveAnswerBodyElement(last, selectors);
      const md = extractResponseMarkdown(body);
      if (md && quickHash(md) !== prevLastTextHash) {
        targetWrapper = last;
      }
    }

    const generating = isGenerating(selectors);
    if (!targetWrapper) {
      return {
        ok: true,
        hasNewResponse: false,
        textLength: 0,
        snapshotHash: '0:0',
        isGenerating: generating,
        hasActionButtons: false,
        resolvedModel: readActiveModelLabel(selectors),
        resolvedThinking: readActiveThinkingLabel(selectors),
      };
    }

    const bodyEl = resolveAnswerBodyElement(targetWrapper, selectors);
    const md = extractResponseMarkdown(bodyEl);
    const textLength = md.length;
    const hasActions = hasPostResponseActions(targetWrapper);

    return {
      ok: true,
      hasNewResponse: true,
      textLength,
      snapshotHash: quickHash(md),
      isGenerating: generating,
      hasActionButtons: hasActions,
      resolvedModel: readActiveModelLabel(selectors),
      resolvedThinking: readActiveThinkingLabel(selectors),
      markdown: includeMarkdown ? md : undefined,
    };
  }

  function scrapeLastReply(selectors) {
    const wrappers = getResponseWrappers(selectors);
    if (wrappers.length === 0) {
      return {
        ok: false,
        error: 'No Gemini replies found on this page yet.',
      };
    }
    const lastWrapper = wrappers[wrappers.length - 1];
    const bodyEl = resolveAnswerBodyElement(lastWrapper, selectors);
    const markdown = extractResponseMarkdown(bodyEl);
    if (!markdown) {
      return {
        ok: false,
        error: 'Found response element, but extracted Markdown was empty.',
      };
    }
    return {
      ok: true,
      markdown,
      charCount: markdown.length,
      responseCount: wrappers.length,
      hasActionButtons: hasPostResponseActions(lastWrapper),
      isGenerating: isGenerating(selectors),
      resolvedModel: readActiveModelLabel(selectors),
      resolvedThinking: readActiveThinkingLabel(selectors),
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'PING_MARGINMD_RELAY') {
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'GET_ACTIVE_MODEL') {
      const selectors = msg.selectors || {};
      sendResponse({
        ok: true,
        activeModel: readActiveModelLabel(selectors),
        activeThinking: readActiveThinkingLabel(selectors),
        composerFound: Boolean(queryFirst(selectors.composer)),
        responseCount: getResponseWrappers(selectors).length,
      });
      return false;
    }

    if (msg.type === 'SUBMIT_GEMINI_PROMPT') {
      void submitGeminiPrompt(msg)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Prompt submission error',
          })
        );
      return true;
    }

    if (msg.type === 'POLL_GEMINI_RESPONSE') {
      try {
        sendResponse(pollGeminiResponse(msg));
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Poll error',
        });
      }
      return false;
    }

    if (msg.type === 'SCRAPE_LAST_REPLY') {
      try {
        sendResponse(scrapeLastReply(msg.selectors || {}));
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Scrape error',
        });
      }
      return false;
    }

    return false;
  });
})();
