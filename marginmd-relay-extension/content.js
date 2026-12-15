/* MarginMD PC Gemini Web Relay — Content Script (https://gemini.google.com/*)
 *
 * Reads the active Gemini model label, optionally switches models with graceful
 * fallback to Tab Default, injects prompts into Gemini's composer, waits for
 * generation to complete, and extracts clean Markdown (preserving headings,
 * lists, bold/italic, code blocks, and Markdown tables).
 */

(() => {
  if (window.__MARGINMD_RELAY_CONTENT_LOADED__) return;
  window.__MARGINMD_RELAY_CONTENT_LOADED__ = true;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function queryFirst(selectorList) {
    if (!selectorList) return null;
    const parts = String(selectorList)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sel of parts) {
      try {
        const el = document.querySelector(sel);
        if (el) return el;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return null;
  }

  function queryAllCombined(selectorList) {
    if (!selectorList) return [];
    const parts = String(selectorList)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sel of parts) {
      try {
        const found = Array.from(document.querySelectorAll(sel));
        if (found.length > 0) return found;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return [];
  }

  function cleanModelLabel(raw) {
    const text = String(raw || '')
      .replace(/arrow_drop_down|expand_more|keyboard_arrow_down|check/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return 'Gemini Web';
    return text.length > 48 ? text.slice(0, 48).trim() : text;
  }

  function readActiveModelLabel(selectors) {
    const el = queryFirst(selectors.activeModelLabel);
    if (el) {
      const txt = cleanModelLabel(el.textContent || el.getAttribute('aria-label') || '');
      if (txt && txt !== 'Gemini Web') return txt;
    }
    // Secondary fallback: look for top-left mode switcher text
    const fallbackBtn = document.querySelector(
      'header button[aria-haspopup="menu"], bard-mode-switcher button'
    );
    if (fallbackBtn) {
      return cleanModelLabel(fallbackBtn.textContent || '');
    }
    return 'Gemini Web';
  }

  async function maybeSwitchModel(requestedModel, selectors, modelLabels) {
    const current = readActiveModelLabel(selectors);
    if (!requestedModel || requestedModel === 'tab_default') {
      return current;
    }

    const desiredLabel = (modelLabels && modelLabels[requestedModel]) || requestedModel;
    if (!desiredLabel) return current;

    if (current.toLowerCase().includes(desiredLabel.toLowerCase())) {
      return current;
    }

    const pickerBtn = queryFirst(selectors.modelPickerButton);
    if (!pickerBtn) {
      // Graceful fallback to Tab Default if selector changed
      return current;
    }

    try {
      pickerBtn.click();
      await sleep(450);

      const items = queryAllCombined(selectors.modelOptionItem);
      const match = items.find((item) => {
        const t = (item.textContent || '').toLowerCase();
        return t.includes(desiredLabel.toLowerCase());
      });

      if (match) {
        match.click();
        await sleep(500);
        return readActiveModelLabel(selectors);
      }

      // Close menu gracefully without failing the job
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(150);
    } catch {
      // Fallback to active tab model
    }
    return readActiveModelLabel(selectors);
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

    // ContentEditable / Quill rich-textarea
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

  function isElementVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  function isGenerating(selectors) {
    const stopBtn = queryFirst(selectors.stopButton);
    if (stopBtn && isElementVisible(stopBtn)) return true;
    const streamingEl = document.querySelector(
      '[data-is-streaming="true"], .response-streaming, mat-progress-bar'
    );
    if (streamingEl && isElementVisible(streamingEl)) return true;
    return false;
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
    if (['button', 'svg', 'style', 'script', 'mat-icon'].includes(tag)) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (
      el.classList.contains('code-block-decoration') ||
      el.classList.contains('buttons') ||
      el.classList.contains('header-formatted')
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
    const raw = serializeNode(containerEl, {});
    return raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function executeGeminiJob({ prompt, requestedModel, selectors, modelLabels, timeoutMs }) {
    const composer = queryFirst(selectors.composer);
    if (!composer) {
      return {
        ok: false,
        error:
          'Gemini prompt composer not found. Open an active Gemini chat or update CSS selectors in the extension popup.',
      };
    }

    const resolvedModel = await maybeSwitchModel(requestedModel, selectors, modelLabels);

    const beforeResponses = queryAllCombined(selectors.responseContainer);
    const initialCount = beforeResponses.length;
    const prevLastText =
      initialCount > 0 ? (beforeResponses[initialCount - 1].textContent || '').trim() : '';

    injectPromptIntoComposer(composer, prompt);
    await sleep(300);

    // Trigger Send button (or Enter fallback)
    let sent = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      const sendBtn = queryFirst(selectors.sendButton);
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

    const deadline = Date.now() + (timeoutMs || 110_000);
    let targetEl = null;
    let lastSnapshot = '';
    let stableSince = 0;

    // Wait for a new response container or updated final container
    while (Date.now() < deadline) {
      await sleep(350);
      const currentList = queryAllCombined(selectors.responseContainer);
      if (currentList.length > initialCount) {
        targetEl = currentList[currentList.length - 1];
      } else if (currentList.length > 0 && initialCount > 0) {
        const candidate = currentList[currentList.length - 1];
        const txt = (candidate.textContent || '').trim();
        if (txt && txt !== prevLastText) {
          targetEl = candidate;
        }
      }

      if (!targetEl) continue;

      const generating = isGenerating(selectors);
      const snapshot = (targetEl.innerHTML || '').trim();
      const plainLen = (targetEl.textContent || '').trim().length;

      if (snapshot !== lastSnapshot) {
        lastSnapshot = snapshot;
        stableSince = Date.now();
      }

      if (!generating && plainLen > 0 && stableSince > 0 && Date.now() - stableSince >= 1800) {
        const markdown = extractResponseMarkdown(targetEl);
        if (markdown) {
          return {
            ok: true,
            markdown,
            resolvedModel: readActiveModelLabel(selectors) || resolvedModel,
          };
        }
      }
    }

    // If timed out but we already captured partial text, return clean timeout error
    return {
      ok: false,
      error: 'Timed out waiting for Gemini Web to finish generating.',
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
        composerFound: Boolean(queryFirst(selectors.composer)),
      });
      return false;
    }

    if (msg.type === 'EXECUTE_GEMINI_JOB') {
      void executeGeminiJob(msg)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Content script error',
          })
        );
      return true;
    }

    return false;
  });
})();
