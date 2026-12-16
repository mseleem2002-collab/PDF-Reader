/* MarginMD PC Gemini Web Relay — Content Script (https://gemini.google.com/*)
 *
 * - Hardened Gemini Web model & thinking menu automation:
 *     * Matches menu items strictly by visible primary label (no fragile index positions
 *       and no description-text substring collisions such as Hydrogen -> Neon).
 *     * Waits for menu animations/DOM updates, verifies the active model/thinking pill
 *       actually changed before submitting, and retries selection once if it did not stick.
 *     * When `gemini_auto` (Auto) is requested, selects `Auto` and NEVER opens or touches
 *       the thinking dropdown so Gemini Web's native server-side Auto router runs untouched.
 *     * Detects locked/unavailable models (e.g. Carbon without Ultra), upgrade dialogs,
 *       DOM switch failures, and rate-limit banners, returning structured diagnostics
 *       (`errorCode`, `errorDetail`, `actualModel`, `actualThinking`).
 * - High-fidelity DOM-to-Markdown serializer (zero clipboard hijacking):
 *     * Headings (h1-h6), bold/italic/strikethrough, nested bullet/numbered lists,
 *       GFM Markdown tables (with alignment & escaped pipes), blockquotes, horizontal rules,
 *       inline code, fenced code blocks preserving language identifiers (including `mermaid`),
 *       hyperlinks, and KaTeX/MathJax/Gemini raw TeX math (`$...$` / `$$...$$`).
 * - Inline content image detection & in-page capture (for `blob:` / `data:` / same-origin
 *   images, downscaled to max 1024px WebP/JPEG ~0.8) with positional Markdown placeholders
 *   for background Supabase Storage upload.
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

  const OVERLAY_MENU_SELECTORS = [
    '.cdk-overlay-pane [role="menu"]',
    '.cdk-overlay-pane [role="listbox"]',
    '.cdk-overlay-pane .mat-mdc-menu-panel',
    '.cdk-overlay-pane',
    '[role="menu"]',
    '[role="listbox"]',
    '.mat-mdc-menu-panel',
  ];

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

  function queryFirst(selectorList, root = document) {
    for (const sel of splitSelectorList(selectorList)) {
      try {
        const el = root.querySelector(sel);
        if (el) return el;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return null;
  }

  function queryFirstVisible(selectorList, root = document) {
    for (const sel of splitSelectorList(selectorList)) {
      try {
        const els = Array.from(root.querySelectorAll(sel));
        const vis = els.find((el) => isElementVisible(el));
        if (vis) return vis;
      } catch {
        // Ignore invalid custom CSS selector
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
        // Ignore invalid custom CSS selector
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
        // Ignore invalid custom CSS selector
      }
    }
    return out;
  }

  async function waitForVisibleElement(selectorList, timeoutMs = 4000, intervalMs = 100) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const el = queryFirstVisible(selectorList);
      if (el) return el;
      await sleep(intervalMs);
    }
    return queryFirstVisible(selectorList);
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

  function readActiveModelLabel(selectors) {
    const el =
      queryFirstVisible(selectors && selectors.activeModelLabel) ||
      queryFirst(selectors && selectors.activeModelLabel);
    if (el) {
      const cleanText = cleanLabel(
        extractVisibleTextWithoutIcons(el) || el.getAttribute('aria-label') || '',
        ''
      );
      if (cleanText) return cleanText;
    }
    const fallbackBtn = queryFirstVisible(
      'button[data-test-id="bard-mode-menu-button"], bard-mode-switcher button, header button[aria-haspopup="menu"]'
    );
    if (fallbackBtn) {
      return cleanLabel(
        extractVisibleTextWithoutIcons(fallbackBtn) || fallbackBtn.getAttribute('aria-label') || '',
        'Gemini Web'
      );
    }
    return 'Gemini Web';
  }

  function readActiveThinkingLabel(selectors) {
    const el =
      queryFirstVisible(selectors && selectors.activeThinkingLabel) ||
      queryFirst(selectors && selectors.activeThinkingLabel);
    if (el) {
      const txt = cleanLabel(
        extractVisibleTextWithoutIcons(el) || el.getAttribute('aria-label') || '',
        ''
      );
      const m = txt.match(/\b(xhigh|high|medium|low)\b/i);
      if (m) return m[1];
      if (txt) return txt;
    }
    const fallback = queryFirstVisible(
      'button[aria-label*="Thinking"], button[data-test-id*="thinking"], button[aria-label*="Reasoning"]'
    );
    if (fallback) {
      const txt = cleanLabel(
        extractVisibleTextWithoutIcons(fallback) || fallback.getAttribute('aria-label') || '',
        ''
      );
      const m = txt.match(/\b(xhigh|high|medium|low)\b/i);
      if (m) return m[1];
      return txt;
    }
    return '';
  }

  function normalizeRequestedModelKey(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean || clean === 'tab_default' || clean === 'extension_default') return clean;
    if (clean === 'auto' || clean === 'gemini_auto' || clean === 'auto_smart') return 'gemini_auto';
    if (clean === 'hydrogen' || clean === 'fast') return 'hydrogen';
    if (clean === 'neon' || clean === 'thinking') return 'neon';
    if (clean === 'carbon' || clean === 'pro') return 'carbon';
    return clean;
  }

  function doesLabelMatchDesired(actualLabel, desiredLabel, { rejectXhigh = false } = {}) {
    const cleanActual = cleanLabel(actualLabel, '').toLowerCase();
    const cleanDesired = cleanLabel(desiredLabel, '').toLowerCase();
    if (!cleanActual || !cleanDesired) return false;
    if (rejectXhigh && /\b(xhigh|x-high|extra\s+high)\b/i.test(cleanActual)) {
      return false;
    }
    if (cleanActual === cleanDesired || cleanActual === `gemini ${cleanDesired}`) {
      return true;
    }
    const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');
    return wordRegex.test(cleanActual);
  }

  function extractMenuItemInfo(item) {
    const ariaLabel = cleanLabel(item.getAttribute('aria-label') || '', '');
    const titleSelectors = [
      '.mode-title',
      '.title',
      '.label',
      '.option-title',
      '[data-test-id*="title"]',
      '[data-test-id*="name"]',
      '[data-test-id*="label"]',
      'h3',
      'h4',
      'strong',
      '.mat-mdc-menu-item-text > span:first-child',
      '.mat-mdc-menu-item-text > div:first-child',
    ];

    let primaryLabel = '';
    for (const sel of titleSelectors) {
      try {
        const sub = item.querySelector(sel);
        if (sub && isElementVisible(sub)) {
          const candidate = cleanLabel(extractVisibleTextWithoutIcons(sub), '');
          if (candidate && candidate.length <= 36) {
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

    // Detect disabled or locked (e.g., Carbon without Ultra)
    const hasDisabledAttr =
      Boolean(item.disabled) ||
      item.getAttribute('aria-disabled') === 'true' ||
      item.classList.contains('mat-mdc-menu-item-disabled') ||
      item.classList.contains('disabled') ||
      Boolean(item.closest('[aria-disabled="true"]'));

    let hasLockIcon = false;
    try {
      const icons = Array.from(item.querySelectorAll('mat-icon, svg, [data-mat-icon-name]'));
      hasLockIcon = icons.some((ic) => {
        const iconName = (
          ic.getAttribute('data-mat-icon-name') ||
          ic.getAttribute('aria-label') ||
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

    const hasLockedText = LOCKED_TEXT_REGEX.test(fullText) || LOCKED_TEXT_REGEX.test(ariaLabel);
    const isLockedOrDisabled = hasDisabledAttr || hasLockIcon || hasLockedText;

    return {
      el: item,
      primaryLabel,
      ariaLabel,
      fullText,
      isLockedOrDisabled,
    };
  }

  function findOpenOverlayMenuItems(itemSelectorList) {
    // Prefer items inside an actively open CDK overlay / ARIA menu panel so hidden page chrome never interferes
    for (const overlaySel of OVERLAY_MENU_SELECTORS) {
      try {
        const containers = Array.from(document.querySelectorAll(overlaySel)).filter((c) =>
          isElementVisible(c)
        );
        for (let i = containers.length - 1; i >= 0; i--) {
          const items = queryAllVisible(itemSelectorList, containers[i]);
          if (items.length > 0) return items;
        }
      } catch {
        // Ignore
      }
    }
    return queryAllVisible(itemSelectorList, document);
  }

  async function waitForOpenMenuItems(itemSelectorList, timeoutMs = 2500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const items = findOpenOverlayMenuItems(itemSelectorList);
      if (items.length > 0) {
        // Wait briefly for Angular Material enter animation to settle
        await sleep(160);
        return findOpenOverlayMenuItems(itemSelectorList);
      }
      await sleep(80);
    }
    return [];
  }

  function findMatchingMenuItem(items, desiredLabel, { rejectXhigh = false } = {}) {
    const infos = items.map(extractMenuItemInfo);
    const cleanDesired = cleanLabel(desiredLabel, '').toLowerCase();
    const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');

    const isSafe = (text) => !(rejectXhigh && /\b(xhigh|x-high|extra\s+high)\b/i.test(text));

    // 1. Exact primary visible label match (strictest, zero ambiguity)
    const exactPrimary = infos.find((info) => {
      const p = info.primaryLabel.toLowerCase();
      return isSafe(p) && (p === cleanDesired || p === `gemini ${cleanDesired}`);
    });
    if (exactPrimary) return { match: exactPrimary, allInfos: infos };

    // 2. Word-boundary match on primary visible label ONLY (ignores subtitle/description text!)
    const wordPrimary = infos.find((info) => {
      const p = info.primaryLabel.toLowerCase();
      return isSafe(p) && wordRegex.test(p);
    });
    if (wordPrimary) return { match: wordPrimary, allInfos: infos };

    // 3. Exact or word-boundary match on aria-label (if primary title was icon-only)
    const ariaMatch = infos.find((info) => {
      const a = info.ariaLabel.toLowerCase();
      return Boolean(a) && isSafe(a) && (a === cleanDesired || wordRegex.test(a));
    });
    if (ariaMatch) return { match: ariaMatch, allInfos: infos };

    return { match: null, allInfos: infos };
  }

  function closeOpenOverlays() {
    try {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
      );
      const backdrop = document.querySelector('.cdk-overlay-backdrop');
      if (backdrop && isElementVisible(backdrop)) {
        backdrop.click();
      }
    } catch {
      // Ignore
    }
  }

  function detectUpgradeModal() {
    try {
      const dialogs = Array.from(
        document.querySelectorAll('[role="dialog"], mat-dialog-container, .cdk-overlay-pane dialog')
      ).filter((d) => isElementVisible(d));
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

  function triggerSafeClick(el) {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Ignore
    }
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    } catch {
      // Fallback to direct click
    }
    el.click();
  }

  async function waitForActiveLabelMatch(readFn, desiredLabel, opts = {}, timeoutMs = 2200) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const cur = readFn();
      if (doesLabelMatchDesired(cur, desiredLabel, opts)) {
        return { matched: true, label: cur };
      }
      await sleep(120);
    }
    const finalLabel = readFn();
    return {
      matched: doesLabelMatchDesired(finalLabel, desiredLabel, opts),
      label: finalLabel,
    };
  }

  /**
   * Hardened model switching on gemini.google.com:
   * - Waits for picker button visibility
   * - Matches menu items strictly by visible primary label
   * - Detects locked/unavailable models (e.g., Carbon without Ultra)
   * - Verifies active model pill actually changed and retries once if it did not stick
   */
  async function maybeSwitchModel(rawRequestedModel, selectors, modelLabels) {
    const requestedModel = normalizeRequestedModelKey(rawRequestedModel);
    const currentBefore = readActiveModelLabel(selectors);

    if (!requestedModel || requestedModel === 'tab_default' || requestedModel === 'extension_default') {
      return { ok: true, actualModel: currentBefore, switched: false };
    }

    const desiredLabel =
      (modelLabels && modelLabels[requestedModel]) ||
      (requestedModel === 'gemini_auto'
        ? 'Auto'
        : requestedModel.charAt(0).toUpperCase() + requestedModel.slice(1));

    if (!desiredLabel) {
      return { ok: true, actualModel: currentBefore, switched: false };
    }

    // Wait for picker button to exist & hydrate (prevents racing /app initial load)
    const pickerBtn = await waitForVisibleElement(selectors && selectors.modelPickerButton, 5000);
    const currentHydrated = readActiveModelLabel(selectors);

    if (doesLabelMatchDesired(currentHydrated, desiredLabel)) {
      return { ok: true, actualModel: currentHydrated, switched: false };
    }

    if (!pickerBtn) {
      return {
        ok: false,
        errorCode: 'DOM_SWITCH_FAILED',
        errorDetail: `Gemini Web model picker button was not found while trying to select "${desiredLabel}" (active: "${currentHydrated}").`,
        actualModel: currentHydrated,
      };
    }

    let lastAvailableLabels = [];
    let lastObservedModel = currentHydrated;

    // Initial attempt + 1 retry if selection did not stick
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const liveBtn = queryFirstVisible(selectors && selectors.modelPickerButton) || pickerBtn;
        triggerSafeClick(liveBtn);

        const items = await waitForOpenMenuItems(selectors && selectors.modelOptionItem, 2500);
        if (items.length === 0) {
          closeOpenOverlays();
          await sleep(250);
          continue;
        }

        const { match, allInfos } = findMatchingMenuItem(items, desiredLabel);
        lastAvailableLabels = allInfos.map((i) => i.primaryLabel).filter(Boolean);

        if (!match) {
          closeOpenOverlays();
          await sleep(200);
          if (attempt === 2) {
            return {
              ok: false,
              errorCode: 'MODEL_UNAVAILABLE',
              errorDetail: `Requested model "${desiredLabel}" was not found in Gemini Web menu (available: ${lastAvailableLabels.join(', ') || 'none'}).`,
              actualModel: readActiveModelLabel(selectors),
            };
          }
          continue;
        }

        if (match.isLockedOrDisabled) {
          closeOpenOverlays();
          await sleep(200);
          return {
            ok: false,
            errorCode: 'MODEL_UNAVAILABLE',
            errorDetail: `Requested model "${desiredLabel}" is locked or unavailable on this Gemini Web account.`,
            actualModel: readActiveModelLabel(selectors),
          };
        }

        triggerSafeClick(match.el);

        // Give DOM & Angular state a moment to apply or open an upgrade modal
        await sleep(300);
        const upgradePrompt = detectUpgradeModal();
        if (upgradePrompt) {
          closeOpenOverlays();
          await sleep(200);
          return {
            ok: false,
            errorCode: 'MODEL_UNAVAILABLE',
            errorDetail: `Requested model "${desiredLabel}" requires a higher Gemini plan (${upgradePrompt.slice(0, 100)}).`,
            actualModel: readActiveModelLabel(selectors),
          };
        }

        const verification = await waitForActiveLabelMatch(
          () => readActiveModelLabel(selectors),
          desiredLabel,
          {},
          2200
        );
        lastObservedModel = verification.label;

        if (verification.matched) {
          // Small settle buffer so Gemini updates composer / thinking controls for the new model
          await sleep(250);
          return {
            ok: true,
            actualModel: verification.label,
            switched: true,
            attempts: attempt,
          };
        }

        // Did not stick — close any lingering overlay and retry once
        closeOpenOverlays();
        await sleep(300);
      } catch {
        closeOpenOverlays();
        await sleep(250);
      }
    }

    return {
      ok: false,
      errorCode: 'DOM_SWITCH_FAILED',
      errorDetail: `Selected "${desiredLabel}" in Gemini Web menu (2 attempts), but active model pill remained "${lastObservedModel}".`,
      actualModel: lastObservedModel,
    };
  }

  /**
   * Hardened thinking level switching on gemini.google.com:
   * - STRICTLY skipped (never opens/touches dropdown) when requestedModel is `gemini_auto` (Auto).
   * - Matches visible primary label with word boundaries (never clicking xHigh when High is requested).
   * - Verifies active pill changed and retries once if needed.
   */
  async function maybeSwitchThinking(requestedThinking, requestedModel, selectors, thinkingLabels) {
    const normModel = normalizeRequestedModelKey(requestedModel);

    // STRICT REQUIREMENT: When Auto is requested, NEVER open or touch the thinking dropdown!
    if (normModel === 'gemini_auto') {
      return {
        ok: true,
        actualThinking: 'Managed by Gemini',
        skippedForAuto: true,
      };
    }

    const normThink = String(requestedThinking || '').trim().toLowerCase();
    const currentBefore = readActiveThinkingLabel(selectors);

    if (
      !normThink ||
      normThink === 'tab_default' ||
      normThink === 'extension_default' ||
      normThink === 'auto' ||
      normThink === 'managed_by_gemini'
    ) {
      return { ok: true, actualThinking: currentBefore, switched: false };
    }

    const desiredLabel =
      (thinkingLabels && thinkingLabels[normThink]) ||
      (normThink === 'low' ? 'Low' : normThink === 'medium' ? 'Medium' : normThink === 'high' ? 'High' : normThink);

    const rejectXhigh = normThink === 'high';

    // Wait briefly for Gemini Web to render thinking picker after a model switch
    const pickerBtn = await waitForVisibleElement(selectors && selectors.thinkingPickerButton, 1800);
    const currentHydrated = readActiveThinkingLabel(selectors);

    if (doesLabelMatchDesired(currentHydrated, desiredLabel, { rejectXhigh })) {
      return { ok: true, actualThinking: currentHydrated, switched: false };
    }

    // If this Gemini account/model does not expose a thinking selector button, do not fail the job;
    // record the exact active state transparently.
    if (!pickerBtn) {
      return {
        ok: true,
        actualThinking: currentHydrated || '',
        switched: false,
      };
    }

    let lastObservedThinking = currentHydrated;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const liveBtn = queryFirstVisible(selectors && selectors.thinkingPickerButton) || pickerBtn;
        triggerSafeClick(liveBtn);

        const items = await waitForOpenMenuItems(selectors && selectors.thinkingOptionItem, 2200);
        if (items.length === 0) {
          closeOpenOverlays();
          await sleep(200);
          continue;
        }

        const { match, allInfos } = findMatchingMenuItem(items, desiredLabel, { rejectXhigh });

        if (!match) {
          closeOpenOverlays();
          await sleep(200);
          if (attempt === 2) {
            const avail = allInfos.map((i) => i.primaryLabel).filter(Boolean).join(', ');
            return {
              ok: false,
              errorCode: 'MODEL_UNAVAILABLE',
              errorDetail: `Requested thinking level "${desiredLabel}" is unavailable in Gemini Web menu (available: ${avail || 'none'}).`,
              actualThinking: readActiveThinkingLabel(selectors),
            };
          }
          continue;
        }

        if (match.isLockedOrDisabled) {
          closeOpenOverlays();
          await sleep(200);
          return {
            ok: false,
            errorCode: 'MODEL_UNAVAILABLE',
            errorDetail: `Requested thinking level "${desiredLabel}" is locked on this Gemini Web account.`,
            actualThinking: readActiveThinkingLabel(selectors),
          };
        }

        triggerSafeClick(match.el);
        await sleep(250);

        const verification = await waitForActiveLabelMatch(
          () => readActiveThinkingLabel(selectors),
          desiredLabel,
          { rejectXhigh },
          1800
        );
        lastObservedThinking = verification.label;

        if (verification.matched) {
          await sleep(150);
          return {
            ok: true,
            actualThinking: verification.label || desiredLabel,
            switched: true,
            attempts: attempt,
          };
        }

        closeOpenOverlays();
        await sleep(250);
      } catch {
        closeOpenOverlays();
        await sleep(200);
      }
    }

    return {
      ok: false,
      errorCode: 'DOM_SWITCH_FAILED',
      errorDetail: `Selected thinking "${desiredLabel}" (2 attempts), but active pill remained "${lastObservedThinking || 'unknown'}".`,
      actualThinking: lastObservedThinking,
    };
  }

  async function ensureTemporaryChat(selectors) {
    const alreadyTemp = Boolean(
      document.querySelector(
        '[data-test-id="temporary-chat-banner"], [aria-label*="Temporary chat"][aria-pressed="true"], .temporary-chat-indicator'
      ) || /temporary/i.test(window.location.pathname + window.location.search)
    );
    if (alreadyTemp) return true;

    const btn = queryFirstVisible(selectors && selectors.tempChatButton);
    if (btn) {
      try {
        triggerSafeClick(btn);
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
    const stopBtn = queryFirstVisible(selectors && selectors.stopButton);
    if (stopBtn) return true;
    const streamingEl = document.querySelector(
      '[data-is-streaming="true"], .response-streaming, mat-progress-bar[mode="indeterminate"], .stop-icon'
    );
    if (streamingEl && isElementVisible(streamingEl)) return true;
    return false;
  }

  function detectGeminiRuntimeError(responseText = '') {
    // 1. Check visible toast/alert/error banners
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

    // 2. Check short error-only response bodies
    const trimmed = String(responseText || '').trim();
    if (trimmed.length > 0 && trimmed.length < 320 && RATE_LIMIT_TEXT_REGEX.test(trimmed)) {
      return { errorCode: 'RATE_LIMIT', errorDetail: trimmed };
    }
    return null;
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

  // ---- High-Fidelity DOM-to-Markdown Serializer (Math + GFM + Nested Lists + Code + Images) ----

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

    // Exclude Google UI chrome icons, sparkles, branding, favicons, and profile avatars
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

    // Filter out icons, badges, avatars, and 1x1 tracking pixels
    if (w < 48 || h < 48) {
      // Allow wide strip charts/banners if max edge >= 120 and min edge >= 36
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

    let content = parts
      .join('')
      .replace(/^\n+|\n+$/g, '')
      .replace(/\n{3,}/g, '\n\n');

    if (!content) return '';

    const lines = content.split('\n');
    const formatted = lines.map((line, i) => {
      if (i === 0) return `${indent}${prefix}${line}`;
      if (!line.trim()) return '';
      // Nested list items already include their own indentation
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

    // 1. Check Math BEFORE shouldSkipNode so KaTeX/MathJax/Gemini math nodes are extracted verbatim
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
      const alt = (el.getAttribute('alt') || 'Gemini image')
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

  // ---- In-Page Image Compression (for blob:/data:/CORS-clean images) ----

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : '');
      };
      reader.onerror = () => reject(new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
  }

  async function compressBitmapViaCanvas(sourceElOrBitmap, maxEdge = 1024, quality = 0.8) {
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

    // Prefer WebP (~0.8), fallback to JPEG (~0.8)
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

    const base64 = await blobToBase64(blob);
    if (!base64) return null;
    return { base64, mimeType, width: targetW, height: targetH, byteLength: blob.size };
  }

  async function captureInlineImages(imageEntries) {
    const out = [];
    for (const entry of imageEntries) {
      const item = {
        index: entry.index,
        src: entry.src,
        alt: entry.alt,
        base64: null,
        mimeType: null,
        width: 0,
        height: 0,
      };

      // Handle blob:, data:, or same-origin images directly inside the page context
      // (blob: URLs are origin-scoped and cannot be fetched from the MV3 service worker)
      const isOriginScoped =
        entry.src.startsWith('blob:') ||
        entry.src.startsWith('data:') ||
        entry.src.startsWith(window.location.origin);

      if (isOriginScoped) {
        try {
          const res = await fetch(entry.src, { credentials: 'include' });
          if (res.ok) {
            const rawBlob = await res.blob();
            const bitmap = await createImageBitmap(rawBlob);
            try {
              const compressed = await compressBitmapViaCanvas(bitmap, 1024, 0.8);
              if (compressed) {
                item.base64 = compressed.base64;
                item.mimeType = compressed.mimeType;
                item.width = compressed.width;
                item.height = compressed.height;
              }
            } finally {
              bitmap.close();
            }
          }
        } catch {
          // Fall back to direct DOM <img> canvas draw or background fetch
        }
      }

      // If still not captured and DOM <img> is already loaded, attempt CORS-clean canvas draw
      if (!item.base64 && entry.el && entry.el.complete && entry.el.naturalWidth > 0) {
        try {
          const compressed = await compressBitmapViaCanvas(entry.el, 1024, 0.8);
          if (compressed) {
            item.base64 = compressed.base64;
            item.mimeType = compressed.mimeType;
            item.width = compressed.width;
            item.height = compressed.height;
          }
        } catch {
          // Tainted cross-origin canvas (e.g., lh3.googleusercontent.com) — background.js will fetch with host_permissions
        }
      }

      out.push(item);
    }
    return out;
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
      const activeModel = readActiveModelLabel(selectors);
      const activeThinking = readActiveThinkingLabel(selectors);
      return {
        ok: true,
        duplicateSkipped: true,
        resolvedModel: activeModel,
        actualModel: activeModel,
        resolvedThinking: activeThinking,
        actualThinking: activeThinking,
      };
    }

    if (useTemporaryChat) {
      await ensureTemporaryChat(selectors);
    }

    const composer = await waitForVisibleElement(selectors && selectors.composer, 5000);
    if (!composer) {
      return {
        ok: false,
        errorCode: 'DOM_SWITCH_FAILED',
        errorDetail:
          'Gemini prompt composer not found in the bound Relay tab. Open a Gemini chat or update CSS selectors in Advanced.',
        error:
          'Gemini prompt composer not found in the bound Relay tab. Open a Gemini chat or update CSS selectors in Advanced.',
        actualModel: readActiveModelLabel(selectors),
        actualThinking: readActiveThinkingLabel(selectors),
      };
    }

    // 1. Switch & verify model before touching anything else
    const modelRes = await maybeSwitchModel(requestedModel, selectors, modelLabels);
    if (!modelRes.ok) {
      return {
        ok: false,
        errorCode: modelRes.errorCode || 'DOM_SWITCH_FAILED',
        errorDetail: modelRes.errorDetail || 'Failed switching Gemini Web model.',
        error: modelRes.errorDetail || 'Failed switching Gemini Web model.',
        actualModel: modelRes.actualModel || readActiveModelLabel(selectors),
        actualThinking: readActiveThinkingLabel(selectors),
      };
    }

    // 2. Switch & verify thinking (strictly skipped when Auto is requested)
    const thinkingRes = await maybeSwitchThinking(
      requestedThinking,
      requestedModel,
      selectors,
      thinkingLabels
    );
    if (!thinkingRes.ok) {
      return {
        ok: false,
        errorCode: thinkingRes.errorCode || 'DOM_SWITCH_FAILED',
        errorDetail: thinkingRes.errorDetail || 'Failed switching Gemini Web thinking level.',
        error: thinkingRes.errorDetail || 'Failed switching Gemini Web thinking level.',
        actualModel: modelRes.actualModel || readActiveModelLabel(selectors),
        actualThinking: thinkingRes.actualThinking || readActiveThinkingLabel(selectors),
      };
    }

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
    const prevLastText = prevLastBody ? extractResponseMarkdown(prevLastBody).markdown : '';

    if (jobId) submittedJobIds.add(jobId);

    const activeComposer = queryFirstVisible(selectors && selectors.composer) || composer;
    injectPromptIntoComposer(activeComposer, prompt);
    await sleep(300);

    let sent = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      const sendBtn = queryFirstVisible(selectors && selectors.sendButton);
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        sendBtn.click();
        sent = true;
        break;
      }
      await sleep(150);
    }

    if (!sent) {
      activeComposer.dispatchEvent(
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
      resolvedModel: modelRes.actualModel,
      actualModel: modelRes.actualModel,
      resolvedThinking: thinkingRes.actualThinking,
      actualThinking: thinkingRes.actualThinking,
      initialCount,
      prevLastTextHash: quickHash(prevLastText),
      submittedAt: Date.now(),
    };
  }

  async function pollGeminiResponse({
    selectors,
    initialCount,
    prevLastTextHash,
    includeMarkdown,
    includeImages,
  }) {
    const wrappers = getResponseWrappers(selectors);
    let targetWrapper = wrappers.findLast((el) => el.getAttribute('data-mmd-seen') !== '1') || null;
    if (!targetWrapper && wrappers.length > (initialCount || 0)) {
      targetWrapper = wrappers[wrappers.length - 1];
    }
    if (!targetWrapper && wrappers.length > 0 && prevLastTextHash) {
      const last = wrappers[wrappers.length - 1];
      const body = resolveAnswerBodyElement(last, selectors);
      const { markdown: md } = extractResponseMarkdown(body);
      if (md && quickHash(md) !== prevLastTextHash) {
        targetWrapper = last;
      }
    }

    const generating = isGenerating(selectors);
    const activeModel = readActiveModelLabel(selectors);
    const activeThinking = readActiveThinkingLabel(selectors);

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

    const bodyEl = resolveAnswerBodyElement(targetWrapper, selectors);
    const { markdown: md, images: rawImages } = extractResponseMarkdown(bodyEl, {
      collectImages: Boolean(includeMarkdown && includeImages),
    });
    const textLength = md.length;
    const hasActions = hasPostResponseActions(targetWrapper);
    const runtimeErr = !generating ? detectGeminiRuntimeError(md) : null;

    let capturedImages;
    if (includeMarkdown && includeImages && rawImages.length > 0) {
      capturedImages = await captureInlineImages(rawImages);
    }

    return {
      ok: true,
      hasNewResponse: true,
      textLength,
      snapshotHash: quickHash(md),
      isGenerating: generating,
      hasActionButtons: hasActions,
      resolvedModel: activeModel,
      actualModel: activeModel,
      resolvedThinking: activeThinking,
      actualThinking: activeThinking,
      markdown: includeMarkdown ? md : undefined,
      images: capturedImages,
      ...(runtimeErr || {}),
    };
  }

  async function scrapeLastReply(selectors) {
    const wrappers = getResponseWrappers(selectors);
    if (wrappers.length === 0) {
      return {
        ok: false,
        error: 'No Gemini replies found on this page yet.',
      };
    }
    const lastWrapper = wrappers[wrappers.length - 1];
    const bodyEl = resolveAnswerBodyElement(lastWrapper, selectors);
    const { markdown, images } = extractResponseMarkdown(bodyEl, { collectImages: true });
    if (!markdown) {
      return {
        ok: false,
        error: 'Found response element, but extracted Markdown was empty.',
      };
    }
    const activeModel = readActiveModelLabel(selectors);
    const activeThinking = readActiveThinkingLabel(selectors);
    return {
      ok: true,
      markdown,
      imageCount: images.length,
      charCount: markdown.length,
      responseCount: wrappers.length,
      hasActionButtons: hasPostResponseActions(lastWrapper),
      isGenerating: isGenerating(selectors),
      resolvedModel: activeModel,
      actualModel: activeModel,
      resolvedThinking: activeThinking,
      actualThinking: activeThinking,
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
        composerFound: Boolean(queryFirstVisible(selectors.composer) || queryFirst(selectors.composer)),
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
            errorCode: 'DOM_SWITCH_FAILED',
            errorDetail: err instanceof Error ? err.message : 'Prompt submission error',
            error: err instanceof Error ? err.message : 'Prompt submission error',
          })
        );
      return true;
    }

    if (msg.type === 'POLL_GEMINI_RESPONSE') {
      void pollGeminiResponse(msg)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Poll error',
          })
        );
      return true;
    }

    if (msg.type === 'SCRAPE_LAST_REPLY') {
      void scrapeLastReply(msg.selectors || {})
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Scrape error',
          })
        );
      return true;
    }

    return false;
  });
})();
