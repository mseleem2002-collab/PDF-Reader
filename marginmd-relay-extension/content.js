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
  const lockedSendMetaByJobId = new Map();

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
    '.cdk-overlay-container [role="menu"]',
    '.cdk-overlay-container .mat-mdc-menu-panel',
    '.cdk-overlay-container',
    '[role="menu"]',
    '[role="listbox"]',
    '.mat-mdc-menu-panel',
  ];

  const MODEL_PICKER_FALLBACK_SELECTORS = [
    'button[data-test-id="bard-mode-menu-button"]',
    'bard-mode-switcher button',
    'input-area-v2 bard-mode-switcher button',
    '.input-area-container bard-mode-switcher button',
    '.input-area bard-mode-switcher button',
    'button[aria-label*="Switch model"]',
    'button[aria-label*="Choose your model"]',
    'button[aria-label*="Select model"]',
    '[data-test-id*="model-selector"] button',
    '[data-test-id*="mode-switcher"] button',
    'input-area-v2 button[aria-haspopup="menu"]',
    'input-area-v2 button[aria-haspopup="listbox"]',
    '.input-area-container button[aria-haspopup="menu"]',
    '.input-area-container button[aria-haspopup="listbox"]',
    '.input-area button[aria-haspopup="menu"]',
    '.input-area button[aria-haspopup="listbox"]',
    'header button[aria-haspopup="menu"]',
  ].join(', ');

  const THINKING_PICKER_FALLBACK_SELECTORS = [
    'button[aria-label*="Thinking level"]',
    'button[aria-label*="Thinking budget"]',
    'button[data-test-id*="thinking-level"]',
    'button[data-test-id*="thinking-picker"]',
    'button[aria-label*="Reasoning"]',
    'input-area-v2 button[aria-label*="Thinking"]',
    '.input-area-container button[aria-label*="Thinking"]',
    '.input-area button[aria-label*="Thinking"]',
  ].join(', ');

  const OVERLAY_OPTION_FALLBACK_SELECTORS = [
    '[data-test-id*="bard-mode-option"]',
    '[role="menuitem"]',
    '[role="menuitemradio"]',
    '[role="option"]',
    '[role="radio"]',
    'button.mat-mdc-menu-item',
    '.mat-mdc-menu-item',
    '.mat-mdc-option',
  ].join(', ');

  const MODEL_SELECTION_HARD_TIMEOUT_MS = 7500;
  const THINKING_STEP_MAX_WAIT_MS = 3500;

  const MODEL_ALIAS_MAP = {
    gemini_auto: ['Auto', 'Adapts to your needs', 'Gemini Auto', 'Gemini 4 Auto', 'Auto Smart'],
    hydrogen: ['Hydrogen', 'Everyday help', 'Gemini 4 Hydrogen', 'Fast', 'Flash'],
    neon: ['Neon', 'Deeper analysis', 'Gemini 4 Neon', 'Thinking'],
    carbon: ['Carbon', 'Code & complex work', 'Gemini 4 Carbon', 'Pro'],
  };

  const CANONICAL_MODEL_DISPLAY = {
    gemini_auto: 'Auto',
    hydrogen: 'Hydrogen',
    neon: 'Neon',
    carbon: 'Carbon',
  };

  const THINKING_ALIAS_MAP = {
    low: ['Low'],
    medium: ['Medium'],
    high: ['High'],
    xhigh: ['XHigh', 'X-High', 'Extra High'],
  };

  const CANONICAL_THINKING_DISPLAY = {
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
  };

  const THINKING_SUBMENU_TRIGGER_REGEX =
    /\b(thinking\s+level|thinking\s+budget|reasoning\s+level)\b/i;

  const KNOWN_MODEL_BUTTON_REGEX =
    /\b(auto|hydrogen|neon|carbon|gemini\s*4|gemini\s*3|gemini\s*2|fast|thinking|pro|flash)\b/i;

  const ICON_LIGATURE_REGEX =
    /\b(arrow_drop_down|expand_more|keyboard_arrow_down|keyboard_arrow_up|check|check_circle|done|chevron_right|chevron_left|arrow_right|navigate_next|lock|lock_outline|workspace_premium|auto_awesome|bolt|spark|sparkles|star|verified|info|help_outline|close)\b/gi;

  const EXPLICIT_UPGRADE_BADGE_REGEX =
    /^(upgrade|get\s+ultra|get\s+pro|ultra\s+only|pro\s+only|locked|unavailable)$/i;

  const RATE_LIMIT_TEXT_REGEX =
    /(you(?:'|’)ve reached (?:your|the) (?:usage |message |model )?limit|reached your limit|usage limit|too many requests|quota exceeded|limit resets|temporarily unavailable due to high demand|try again (?:later|in \d+))/i;

  const TRANSIENT_STATUS_REGEX =
    /^(?:searching(?:\s+the\s+web)?|thinking|show\s+thinking|hide\s+thinking|analyzing|generating\s+image|creating\s+image|just\s+a\s+sec|loading|working\s+on\s+it|checking(?:\s+sources)?|looking\s+up|reading(?:\s+sources)?)(?:[\s.…·•:-]*(?:searching(?:\s+the\s+web)?|thinking|show\s+thinking|analyzing|generating\s+image|creating\s+image|just\s+a\s+sec|loading))?[\s.…]*$/i;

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

  function findModelPickerButton(selectors) {
    const combined = mergeSelectorLists(
      selectors && selectors.modelPickerButton,
      MODEL_PICKER_FALLBACK_SELECTORS
    );
    const direct = queryFirstVisible(combined);
    if (direct) return direct;

    // Heuristic fallback for bottom-composer model pills on gemini.google.com
    const composerRoot =
      queryFirstVisible('input-area-v2, .input-area-container, .input-area, form') || document;
    const buttons = queryAllVisible('button', composerRoot);
    for (const btn of buttons) {
      const text = cleanLabel(
        extractVisibleTextWithoutIcons(btn) || btn.getAttribute('aria-label') || '',
        ''
      );
      if (!text || text.length > 36) continue;
      if (/\b(send|stop|upload|add files|microphone|voice|tools|canvas|deep research)\b/i.test(text)) {
        continue;
      }
      if (KNOWN_MODEL_BUTTON_REGEX.test(text)) {
        return btn;
      }
    }
    return null;
  }

  function normalizeThinkingDisplay(raw) {
    const clean = cleanLabel(raw, '');
    if (!clean) return '';
    if (/\b(show|hide)\s+thinking\b/i.test(clean)) return '';
    if (/\b(xhigh|x-high|extra\s+high)\b/i.test(clean)) return 'XHigh';
    if (/\bhigh\b/i.test(clean)) return 'High';
    if (/\bmedium\b/i.test(clean)) return 'Medium';
    if (/\blow\b/i.test(clean)) return 'Low';
    return '';
  }

  function findThinkingPickerButton(selectors) {
    const modelBtn = findModelPickerButton(selectors);
    const isGenuineThinkingBtn = (btn) => {
      if (!btn || !isElementVisible(btn)) return false;
      if (modelBtn && (modelBtn === btn || modelBtn.contains(btn) || btn.contains(modelBtn))) {
        return false;
      }
      if (btn.closest('model-thoughts, .thoughts-container, model-response')) return false;
      const txt = cleanLabel(
        extractVisibleTextWithoutIcons(btn) || btn.getAttribute('aria-label') || '',
        ''
      );
      if (/\b(show|hide)\s+thinking\b/i.test(txt)) return false;
      return true;
    };

    const combined = mergeSelectorLists(
      selectors && selectors.thinkingPickerButton,
      THINKING_PICKER_FALLBACK_SELECTORS
    );
    const directCandidates = queryAllVisible(combined);
    for (const btn of directCandidates) {
      if (isGenuineThinkingBtn(btn)) return btn;
    }

    const composerRoot =
      queryFirstVisible('input-area-v2, .input-area-container, .input-area, form') || document;
    const buttons = queryAllVisible('button', composerRoot);
    for (const btn of buttons) {
      if (!isGenuineThinkingBtn(btn)) continue;
      const txt = cleanLabel(
        extractVisibleTextWithoutIcons(btn) || btn.getAttribute('aria-label') || '',
        ''
      );
      if (!txt || txt.length > 32) continue;
      if (
        /\b(thinking\s+level|thinking\s+budget|reasoning)\b/i.test(txt) ||
        /^(low|medium|high|xhigh|x-high)$/i.test(txt)
      ) {
        return btn;
      }
    }
    return null;
  }

  function readActiveModelLabel(selectors) {
    const pickerBtn = findModelPickerButton(selectors);
    if (pickerBtn) {
      const btnText = cleanLabel(
        extractVisibleTextWithoutIcons(pickerBtn) || pickerBtn.getAttribute('aria-label') || '',
        ''
      );
      if (btnText) return btnText;
    }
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
    // Never fabricate a guessed label like 'Auto' or 'Gemini Web'
    return '';
  }

  function readActiveThinkingLabel(selectors) {
    const btn = findThinkingPickerButton(selectors);
    if (btn) {
      const fromVis = normalizeThinkingDisplay(extractVisibleTextWithoutIcons(btn));
      if (fromVis) return fromVis;
      const fromAria = normalizeThinkingDisplay(btn.getAttribute('aria-label') || '');
      if (fromAria) return fromAria;
    }
    const candidates = queryAllVisible(selectors && selectors.activeThinkingLabel);
    for (const el of candidates) {
      if (el.closest('model-thoughts, .thoughts-container, model-response')) continue;
      const vis = normalizeThinkingDisplay(extractVisibleTextWithoutIcons(el));
      if (vis) return vis;
      const aria = normalizeThinkingDisplay(el.getAttribute('aria-label') || '');
      if (aria) return aria;
    }
    return '';
  }

  function isPcDefaultKey(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    return !clean || clean === 'pc_default' || clean === 'extension_default' || clean === 'tab_default';
  }

  function normalizeRequestedModelKey(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (isPcDefaultKey(clean)) return 'pc_default';
    if (
      clean === 'auto' ||
      clean === 'gemini_auto' ||
      clean === 'gemini-auto' ||
      clean === 'gemini 4 auto' ||
      clean === 'auto_smart'
    ) {
      return 'gemini_auto';
    }
    if (
      clean === 'hydrogen' ||
      clean === 'gemini 4 hydrogen' ||
      clean === 'gemini-4-hydrogen' ||
      clean === 'gemini-hydrogen' ||
      clean === 'fast' ||
      clean === 'flash'
    ) {
      return 'hydrogen';
    }
    if (
      clean === 'neon' ||
      clean === 'gemini 4 neon' ||
      clean === 'gemini-4-neon' ||
      clean === 'gemini-neon' ||
      clean === 'thinking'
    ) {
      return 'neon';
    }
    if (
      clean === 'carbon' ||
      clean === 'gemini 4 carbon' ||
      clean === 'gemini-4-carbon' ||
      clean === 'gemini-carbon' ||
      clean === 'pro'
    ) {
      return 'carbon';
    }
    return clean;
  }

  function normalizeRequestedThinkingKey(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (
      !clean ||
      clean === 'pc_default' ||
      clean === 'tab_default' ||
      clean === 'extension_default' ||
      clean === 'auto' ||
      clean === 'managed_by_gemini'
    ) {
      return '';
    }
    if (clean === 'low' || clean === 'minimal') return 'low';
    if (clean === 'medium') return 'medium';
    if (clean === 'high') return 'high';
    if (clean === 'xhigh' || clean === 'x-high' || clean === 'extra high') return 'xhigh';
    return clean;
  }

  function getCanonicalRequestedModelLabel(modelKey) {
    if (CANONICAL_MODEL_DISPLAY[modelKey]) return CANONICAL_MODEL_DISPLAY[modelKey];
    const clean = cleanLabel(modelKey, '');
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Unknown';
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
    if (modelLabels && modelLabels[requestedModel]) {
      pushUnique(modelLabels[requestedModel]);
    }
    const aliases = MODEL_ALIAS_MAP[requestedModel];
    if (Array.isArray(aliases)) {
      for (const a of aliases) pushUnique(a);
    } else if (requestedModel) {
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
    if (!Array.isArray(candidateLabels) || candidateLabels.length === 0) return false;
    return candidateLabels.some((cand) => doesLabelMatchDesired(actualLabel, cand, opts));
  }

  function hasExplicitUpgradeOrLockBadge(item) {
    if (!item) return false;
    try {
      const badgeEl = item.querySelector(
        '[data-test-id*="upgrade"], [data-test-id*="locked"], .upgrade-badge, .pro-badge, .ultra-badge, .locked-badge, mat-icon[data-mat-icon-name="lock"], mat-icon[fonticon="lock"], mat-icon[data-mat-icon-name="lock_outline"], mat-icon[fonticon="lock_outline"]'
      );
      if (badgeEl && isElementVisible(badgeEl)) return true;

      const smallTags = item.querySelectorAll('.badge, .chip, .pill, [class*="badge"], [class*="upgrade"]');
      for (const el of smallTags) {
        if (!isElementVisible(el)) continue;
        const txt = cleanLabel(extractVisibleTextWithoutIcons(el), '');
        if (txt && EXPLICIT_UPGRADE_BADGE_REGEX.test(txt)) {
          return true;
        }
      }
    } catch {
      // Ignore
    }
    return false;
  }

  function hasVisibleCheckmarkIcon(item) {
    if (!item) return false;
    try {
      const icons = item.querySelectorAll('mat-icon, [data-mat-icon-name], [fonticon], .check-icon, .checkmark');
      for (const icon of icons) {
        if (!isElementVisible(icon)) continue;
        const name = (
          icon.getAttribute('data-mat-icon-name') ||
          icon.getAttribute('fonticon') ||
          icon.textContent ||
          ''
        )
          .trim()
          .toLowerCase();
        if (
          name === 'check' ||
          name === 'check_circle' ||
          name === 'done' ||
          name === 'radio_button_checked' ||
          icon.classList.contains('check-icon') ||
          icon.classList.contains('checkmark')
        ) {
          return true;
        }
      }
    } catch {
      // Ignore
    }
    return false;
  }

  function extractMenuItemInfo(item) {
    const ariaLabel = cleanLabel(item.getAttribute('aria-label') || '', '');
    const dataTestId = String(
      item.getAttribute('data-test-id') ||
        item.closest('[data-test-id*="bard-mode-option"]')?.getAttribute('data-test-id') ||
        ''
    ).trim();

    const rawInnerText = (item.innerText || extractVisibleTextWithoutIcons(item) || '').trim();
    const lines = rawInnerText
      .split(/\r?\n/)
      .map((l) => cleanLabel(l, ''))
      .filter(Boolean);

    // If innerText collapsed multiple text nodes into a single line, also inspect direct text-bearing children
    if (lines.length <= 1) {
      try {
        const subBlocks = Array.from(
          item.querySelectorAll('span, div, p, h1, h2, h3, h4, strong')
        ).filter((el) => {
          if (!isElementVisible(el)) return false;
          if (el.closest('mat-icon, svg, [aria-hidden="true"]')) return false;
          return el.children.length === 0;
        });
        const extraLines = [];
        for (const el of subBlocks) {
          const txt = cleanLabel(el.textContent || '', '');
          if (txt && !extraLines.some((x) => x.toLowerCase() === txt.toLowerCase())) {
            extraLines.push(txt);
          }
        }
        if (extraLines.length > lines.length) {
          lines.length = 0;
          lines.push(...extraLines);
        }
      } catch {
        // Ignore
      }
    }

    const primaryLabel = lines[0] || ariaLabel;
    const fullText = lines.join(' ') || cleanLabel(extractVisibleTextWithoutIcons(item), '') || ariaLabel;

    // Judge locked/disabled status ONLY via disabled / aria-disabled="true" / explicit upgrade badge
    // (NEVER from subtitle prose).
    const hasDisabledAttr =
      Boolean(item.disabled) ||
      item.getAttribute('aria-disabled') === 'true' ||
      item.classList.contains('mat-mdc-menu-item-disabled') ||
      item.classList.contains('disabled') ||
      Boolean(item.closest('[aria-disabled="true"]'));

    const isLockedOrDisabled = hasDisabledAttr || hasExplicitUpgradeOrLockBadge(item);

    const isSelected =
      item.getAttribute('aria-checked') === 'true' ||
      item.getAttribute('aria-selected') === 'true' ||
      item.getAttribute('aria-pressed') === 'true' ||
      item.classList.contains('mat-mdc-option-active') ||
      item.classList.contains('selected') ||
      item.classList.contains('is-selected') ||
      hasVisibleCheckmarkIcon(item);

    const isThinkingSubmenuItem =
      THINKING_SUBMENU_TRIGGER_REGEX.test(fullText) ||
      THINKING_SUBMENU_TRIGGER_REGEX.test(ariaLabel);

    return {
      el: item,
      primaryLabel,
      lines,
      ariaLabel,
      dataTestId,
      fullText,
      isLockedOrDisabled,
      isSelected,
      isThinkingSubmenuItem,
    };
  }

  function findVisibleOverlayContainers() {
    const out = [];
    const seen = new Set();
    for (const overlaySel of OVERLAY_MENU_SELECTORS) {
      try {
        const containers = Array.from(document.querySelectorAll(overlaySel)).filter((c) =>
          isElementVisible(c)
        );
        for (let i = containers.length - 1; i >= 0; i--) {
          if (!seen.has(containers[i])) {
            seen.add(containers[i]);
            out.push(containers[i]);
          }
        }
      } catch {
        // Ignore
      }
    }
    return out;
  }

  function findVisibleOverlayPanels() {
    const panelSelectors = [
      '.cdk-overlay-pane [role="menu"]',
      '.cdk-overlay-pane [role="listbox"]',
      '.cdk-overlay-pane .mat-mdc-menu-panel',
      '[role="menu"]',
      '[role="listbox"]',
      '.mat-mdc-menu-panel',
    ];
    const out = [];
    const seen = new Set();
    for (const sel of panelSelectors) {
      try {
        const panels = Array.from(document.querySelectorAll(sel)).filter((c) =>
          isElementVisible(c)
        );
        for (let i = panels.length - 1; i >= 0; i--) {
          if (!seen.has(panels[i])) {
            seen.add(panels[i]);
            out.push(panels[i]);
          }
        }
      } catch {
        // Ignore
      }
    }
    return out;
  }

  function findOpenOverlayMenuItems(itemSelectorList, { includeButtons = true } = {}) {
    const roleSelectors = mergeSelectorLists(itemSelectorList, OVERLAY_OPTION_FALLBACK_SELECTORS);
    const fullSelectors = includeButtons ? mergeSelectorLists(roleSelectors, 'button') : roleSelectors;

    // Prefer items inside an actively open CDK overlay / ARIA menu panel so page chrome never interferes
    const containers = findVisibleOverlayContainers();
    for (const container of containers) {
      const items = queryAllVisible(fullSelectors, container);
      if (items.length > 0) return items;
    }
    return [];
  }

  function findThinkingSubmenuItems(itemSelectorList, excludeContainer = null) {
    const roleSelectors = mergeSelectorLists(itemSelectorList, OVERLAY_OPTION_FALLBACK_SELECTORS);
    const fullSelectors = mergeSelectorLists(roleSelectors, 'button');
    const panels = findVisibleOverlayPanels();

    // Check newest/topmost visible menu panels first for thinking-level options
    for (const panel of panels) {
      if (excludeContainer && (panel === excludeContainer || excludeContainer.contains(panel))) {
        continue;
      }
      const items = queryAllVisible(fullSelectors, panel);
      if (items.length === 0) continue;
      let thinkingHits = 0;
      for (const el of items) {
        const info = extractMenuItemInfo(el);
        if (info.isThinkingSubmenuItem) continue;
        if (normalizeThinkingDisplay(info.fullText) || normalizeThinkingDisplay(info.ariaLabel)) {
          thinkingHits += 1;
        }
      }
      if (thinkingHits >= 2) {
        return items;
      }
    }

    // Fallback: inspect all visible overlay containers in case the submenu replaced the panel inline
    const containers = findVisibleOverlayContainers();
    for (const container of containers) {
      const items = queryAllVisible(fullSelectors, container);
      if (items.length === 0) continue;
      let thinkingHits = 0;
      for (const el of items) {
        const info = extractMenuItemInfo(el);
        if (info.isThinkingSubmenuItem) continue;
        if (normalizeThinkingDisplay(info.fullText) || normalizeThinkingDisplay(info.ariaLabel)) {
          thinkingHits += 1;
        }
      }
      if (thinkingHits >= 2) {
        return items;
      }
    }

    return [];
  }

  function detectSelectedThinkingInItems(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const infos = items.map(extractMenuItemInfo).filter((info) => {
      if (info.isThinkingSubmenuItem) return false;
      return Boolean(
        normalizeThinkingDisplay(info.fullText) || normalizeThinkingDisplay(info.ariaLabel)
      );
    });
    if (infos.length === 0) return null;

    // 1. Direct aria-checked / aria-selected / checkmark icon detection
    const explicitlySelected = infos.find((info) => info.isSelected);
    if (explicitlySelected) {
      const display =
        normalizeThinkingDisplay(explicitlySelected.fullText) ||
        normalizeThinkingDisplay(explicitlySelected.ariaLabel);
      if (display) return { info: explicitlySelected, display };
    }

    // 2. Sibling icon/svg presence diff: if exactly one thinking option renders a visible icon/svg
    if (infos.length >= 2) {
      const withVisibleIcon = infos.filter((info) => {
        try {
          const icons = Array.from(info.el.querySelectorAll('mat-icon, svg'));
          return icons.some((icon) => isElementVisible(icon));
        } catch {
          return false;
        }
      });
      if (withVisibleIcon.length === 1) {
        const display =
          normalizeThinkingDisplay(withVisibleIcon[0].fullText) ||
          normalizeThinkingDisplay(withVisibleIcon[0].ariaLabel);
        if (display) return { info: withVisibleIcon[0], display };
      }
    }

    return null;
  }

  async function waitForOpenMenuItems(itemSelectorList, deadlineMs, maxWaitMs = 1500) {
    const end = Math.min(deadlineMs, Date.now() + maxWaitMs);
    while (Date.now() < end) {
      const items = findOpenOverlayMenuItems(itemSelectorList);
      if (items.length > 0) {
        // Brief settle for Angular Material enter animation (bounded by deadline)
        const settle = Math.min(120, Math.max(0, end - Date.now()));
        if (settle > 0) await sleep(settle);
        return findOpenOverlayMenuItems(itemSelectorList);
      }
      await sleep(70);
    }
    return findOpenOverlayMenuItems(itemSelectorList);
  }

  async function waitForThinkingSubmenuItems(
    itemSelectorList,
    excludeContainer,
    deadlineMs,
    maxWaitMs = 900
  ) {
    const end = Math.min(deadlineMs, Date.now() + maxWaitMs);
    while (Date.now() < end) {
      const items = findThinkingSubmenuItems(itemSelectorList, excludeContainer);
      if (items.length > 0) {
        const settle = Math.min(100, Math.max(0, end - Date.now()));
        if (settle > 0) await sleep(settle);
        return findThinkingSubmenuItems(itemSelectorList, excludeContainer);
      }
      await sleep(60);
    }
    return findThinkingSubmenuItems(itemSelectorList, excludeContainer);
  }

  function findMatchingMenuItem(
    items,
    candidateLabels,
    { rejectXhigh = false, excludeThinkingSubmenu = false } = {}
  ) {
    const rawInfos = items.map(extractMenuItemInfo);
    const infos = excludeThinkingSubmenu
      ? rawInfos.filter((info) => !info.isThinkingSubmenuItem)
      : rawInfos;
    const unlocked = infos.filter((info) => !info.isLockedOrDisabled);
    const isSafe = (text) => !(rejectXhigh && /\b(xhigh|x-high|extra\s+high)\b/i.test(text));

    const searchList = (list) => {
      // 1. Exact match on ANY line (handles line 1 description + line 2 model name, e.g. "Everyday help" / "Hydrogen")
      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const exact = list.find((info) =>
          info.lines.some((line) => {
            const l = line.toLowerCase();
            return (
              isSafe(l) &&
              (l === cleanDesired || l === `gemini ${cleanDesired}` || l === `gemini 4 ${cleanDesired}`)
            );
          })
        );
        if (exact) return exact;
      }

      // 2. Word-boundary match on ANY line
      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');
        const wordMatch = list.find((info) =>
          info.lines.some((line) => {
            const l = line.toLowerCase();
            return isSafe(l) && wordRegex.test(l);
          })
        );
        if (wordMatch) return wordMatch;
      }

      // 3. Word-boundary match against full item text across all lines
      for (const cand of candidateLabels) {
        const cleanDesired = cleanLabel(cand, '').toLowerCase();
        if (!cleanDesired) continue;
        const wordRegex = new RegExp(`\\b${escapeRegex(cleanDesired)}\\b`, 'i');
        const fullMatch = list.find((info) => {
          const f = info.fullText.toLowerCase();
          return Boolean(f) && isSafe(f) && wordRegex.test(f);
        });
        if (fullMatch) return fullMatch;
      }

      // 4. Exact or word-boundary match on aria-label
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

      // 5. Match on data-test-id (e.g. bard-mode-option-hydrogen, bard-mode-option-pro)
      for (const cand of candidateLabels) {
        const token = cleanLabel(cand, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const lastWord = token.split(/\s+/).pop() || '';
        if (!lastWord || lastWord.length < 3) continue;
        const testIdRegex = new RegExp(`(?:^|[-_])${escapeRegex(lastWord)}(?:$|[-_])`, 'i');
        const testIdMatch = list.find((info) => {
          const tid = info.dataTestId.toLowerCase();
          return Boolean(tid) && isSafe(tid) && testIdRegex.test(tid);
        });
        if (testIdMatch) return testIdMatch;
      }

      return null;
    };

    const match = searchList(unlocked);
    const lockedMatch = match ? null : searchList(infos.filter((i) => i.isLockedOrDisabled));

    return { match, lockedMatch, allInfos: rawInfos };
  }

  function triggerHover(el) {
    if (!el || !el.isConnected) return;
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
      clientX,
      clientY,
    };
    try {
      el.dispatchEvent(new PointerEvent('pointerenter', { ...pointerOpts, bubbles: false }));
      el.dispatchEvent(new PointerEvent('pointerover', pointerOpts));
      el.dispatchEvent(new MouseEvent('mouseenter', { ...mouseOpts, bubbles: false }));
      el.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
      el.dispatchEvent(new MouseEvent('mousemove', mouseOpts));
    } catch {
      // Ignore
    }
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
      const hasBackdrop = Array.from(document.querySelectorAll('.cdk-overlay-backdrop')).some((b) =>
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
        cancelable: true,
      });
      const escUp = new KeyboardEvent('keyup', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        cancelable: true,
      });
      const target = document.activeElement || document.body || document;
      target.dispatchEvent(escDown);
      target.dispatchEvent(escUp);
      document.dispatchEvent(escDown);
      document.dispatchEvent(escUp);

      const backdrops = Array.from(document.querySelectorAll('.cdk-overlay-backdrop')).filter((b) =>
        isElementVisible(b)
      );
      for (const backdrop of backdrops) {
        triggerSafeClick(backdrop);
      }

      // If an overlay panel is still open, click a safe neutral background outside overlays & composer
      const remainingOverlays = findVisibleOverlayContainers();
      if (remainingOverlays.length > 0) {
        const safeBg =
          document.querySelector('main') ||
          document.querySelector('header') ||
          document.body;
        if (safeBg && !safeBg.closest('.cdk-overlay-pane')) {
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

  async function waitForActiveLabelMatch(readFn, candidateLabels, opts = {}, deadlineMs = 0, maxWaitMs = 1200) {
    const end = deadlineMs ? Math.min(deadlineMs, Date.now() + maxWaitMs) : Date.now() + maxWaitMs;
    while (Date.now() < end) {
      const cur = readFn();
      if (doesLabelMatchAny(cur, candidateLabels, opts)) {
        return { matched: true, label: cur };
      }
      await sleep(90);
    }
    const finalLabel = readFn();
    return {
      matched: doesLabelMatchAny(finalLabel, candidateLabels, opts),
      label: finalLabel,
    };
  }

  function describeTriggerElement(btn) {
    if (!btn) return 'none';
    const tag = (btn.tagName || 'el').toLowerCase();
    const tid = btn.getAttribute('data-test-id');
    const lbl = cleanLabel(
      extractVisibleTextWithoutIcons(btn) || btn.getAttribute('aria-label') || '',
      ''
    );
    return `${tag}${tid ? `[${tid}]` : ''}(${lbl || '?'})`;
  }

  function formatSwitchDiag(diagState, reason = '') {
    const items =
      Array.isArray(diagState.visibleMenuOptions) && diagState.visibleMenuOptions.length > 0
        ? diagState.visibleMenuOptions.join(', ')
        : 'none';
    const trigger = diagState.triggerDesc || 'none';
    const prefix = reason ? `${reason} | ` : '';
    return `${prefix}trigger=${trigger} items=[${items}]`;
  }

  function logModelSelectionWarning(reason, details, diagState) {
    const diag = formatSwitchDiag(
      diagState || { triggerDesc: details.triggerDesc, visibleMenuOptions: details.visibleMenuOptions },
      reason
    );
    if (diagState) diagState.summary = diag;
    console.warn(
      `[MarginMD Relay] Model/thinking switch note (${diag}) — requestedModel="${details.requestedModel || 'pc_default'}", requestedThinking="${details.requestedThinking || 'none'}", activeModel="${details.activeModel || 'unknown'}", activeThinking="${details.activeThinking || 'none'}". Continuing with active model.`
    );
  }

  function summarizeVisibleMenuOptions(infos) {
    if (!Array.isArray(infos)) return [];
    const out = [];
    const seen = new Set();
    for (const info of infos) {
      const lbl =
        Array.isArray(info.lines) && info.lines.length > 0
          ? info.lines.join(' / ')
          : info.primaryLabel || info.ariaLabel || info.fullText;
      if (!lbl) continue;
      const tag = info.isLockedOrDisabled ? `${lbl} [locked]` : lbl;
      if (!seen.has(tag)) {
        seen.add(tag);
        out.push(tag);
      }
    }
    return out;
  }

  function isAutoModelLabel(rawLabel) {
    const clean = cleanLabel(rawLabel, '');
    if (!clean) return false;
    return doesLabelMatchAny(clean, MODEL_ALIAS_MAP.gemini_auto);
  }

  function buildHonestModelReport(requestedModel, rawActualModel, rawActualThinking, modelLabels) {
    const normReq = normalizeRequestedModelKey(requestedModel);
    const cleanActual = cleanLabel(rawActualModel, '');
    const actualIsAuto = isAutoModelLabel(cleanActual);
    // Strict rule: When Auto ran, NEVER report a thinking level (never "Auto (Low)")
    const verifiedThinking = actualIsAuto ? null : normalizeThinkingDisplay(rawActualThinking) || null;

    let reportedModel;
    if (normReq === 'pc_default') {
      reportedModel = `${cleanActual || 'Unknown'} (PC default)`;
    } else if (!cleanActual) {
      reportedModel = `Unknown (requested ${getCanonicalRequestedModelLabel(normReq)})`;
    } else {
      const candidates = getModelCandidateLabels(normReq, modelLabels);
      if (doesLabelMatchAny(cleanActual, candidates)) {
        reportedModel = cleanActual;
      } else {
        reportedModel = `${cleanActual} (fallback from ${getCanonicalRequestedModelLabel(normReq)})`;
      }
    }

    return {
      reportedModel,
      reportedThinking: verifiedThinking,
      rawActualModel: cleanActual,
    };
  }

  /**
   * Waits for the composer AND model-picker button to stabilize after chat-partition switching
   * (3 consecutive identical reads, up to ~1.8s), because opening a new/temporary chat
   * asynchronously resets Gemini Web back to Auto.
   */
  async function waitForComposerAndPickerStable(selectors, timeoutMs = 1800) {
    const deadline = Date.now() + timeoutMs;
    let consecutive = 0;
    let lastKey = '';
    while (Date.now() < deadline) {
      const comp = queryFirstVisible(selectors && selectors.composer);
      const pickerBtn = findModelPickerButton(selectors);
      const activeLbl = readActiveModelLabel(selectors);
      if (comp && pickerBtn && activeLbl) {
        const key = `${activeLbl}|${pickerBtn.getAttribute('data-test-id') || ''}`;
        if (key === lastKey) {
          consecutive += 1;
          if (consecutive >= 3) {
            return { composer: comp, activeModel: activeLbl };
          }
        } else {
          lastKey = key;
          consecutive = 1;
        }
      } else {
        consecutive = 0;
        lastKey = '';
      }
      await sleep(120);
    }
    return {
      composer: queryFirstVisible(selectors && selectors.composer),
      activeModel: readActiveModelLabel(selectors),
    };
  }

  /**
   * Ensures the model dropdown is open and returns its `Thinking level >` submenu item if present.
   */
  async function ensureModelMenuOpenAndFindThinkingItem(selectors, deadlineMs) {
    const findInCurrentOverlay = () => {
      const items = findOpenOverlayMenuItems(selectors && selectors.modelOptionItem);
      const infos = items.map(extractMenuItemInfo);
      const thinkingItem = infos.find((info) => info.isThinkingSubmenuItem && !info.isLockedOrDisabled);
      const lockedThinkingItem = thinkingItem
        ? null
        : infos.find((info) => info.isThinkingSubmenuItem && info.isLockedOrDisabled);
      return { items, infos, thinkingItem, lockedThinkingItem };
    };

    let current = findInCurrentOverlay();
    if (current.thinkingItem || current.lockedThinkingItem) {
      return current;
    }

    // Re-open the model menu via the composer trigger
    closeOpenOverlays();
    await sleep(Math.min(80, Math.max(0, deadlineMs - Date.now())));

    const pickerBtn = findModelPickerButton(selectors);
    if (!pickerBtn) {
      return { items: [], infos: [], thinkingItem: null, lockedThinkingItem: null, noTrigger: true };
    }

    triggerSafeClick(pickerBtn);
    const items = await waitForOpenMenuItems(
      selectors && selectors.modelOptionItem,
      deadlineMs,
      Math.min(1100, Math.max(250, deadlineMs - Date.now()))
    );
    const infos = items.map(extractMenuItemInfo);
    const thinkingItem = infos.find((info) => info.isThinkingSubmenuItem && !info.isLockedOrDisabled);
    const lockedThinkingItem = thinkingItem
      ? null
      : infos.find((info) => info.isThinkingSubmenuItem && info.isLockedOrDisabled);
    return { items, infos, thinkingItem, lockedThinkingItem };
  }

  /**
   * Opens the nested `Thinking level >` submenu via hover then click fallback and returns its items.
   */
  async function openNestedThinkingSubmenu(thinkingItemInfo, selectors, deadlineMs) {
    if (!thinkingItemInfo || !thinkingItemInfo.el) return [];
    const parentPanel =
      thinkingItemInfo.el.closest('[role="menu"], [role="listbox"], .mat-mdc-menu-panel') || null;

    // 1. Hover first (Angular Material nested mat-menu triggers open on mouseenter/pointerover)
    triggerHover(thinkingItemInfo.el);
    let subItems = await waitForThinkingSubmenuItems(
      selectors && selectors.thinkingOptionItem,
      parentPanel,
      deadlineMs,
      Math.min(300, Math.max(120, deadlineMs - Date.now()))
    );
    if (subItems.length > 0) return subItems;

    // 2. Click fallback (required when submenu trigger opens on click or touch)
    if (thinkingItemInfo.el.isConnected) {
      triggerSafeClick(thinkingItemInfo.el);
      subItems = await waitForThinkingSubmenuItems(
        selectors && selectors.thinkingOptionItem,
        parentPanel,
        deadlineMs,
        Math.min(900, Math.max(200, deadlineMs - Date.now()))
      );
    }
    return subItems;
  }

  /**
   * Thinking selection supporting BOTH:
   *  (A) Live Gemini Web nested `Thinking level >` submenu inside the model dropdown
   *  (B) Legacy/standalone thinking picker button on the composer (if present)
   *
   * Strictly skips thinking selection and returns `actualThinking: null` whenever Auto is active.
   * Never echoes the requested thinking level if switching failed or could not be verified.
   */
  async function selectThinkingBounded(
    requestedThinking,
    requestedModel,
    selectors,
    thinkingLabels,
    deadlineMs,
    diagState
  ) {
    const normModel = normalizeRequestedModelKey(requestedModel);
    const activeModelNow = readActiveModelLabel(selectors);
    if (normModel === 'gemini_auto' || isAutoModelLabel(activeModelNow)) {
      return { actualThinking: null, skipped: true };
    }

    const normThink = normalizeRequestedThinkingKey(requestedThinking);
    const currentStandalone = readActiveThinkingLabel(selectors);
    if (!normThink) {
      return { actualThinking: currentStandalone || null, skipped: true };
    }

    const candidates = getThinkingCandidateLabels(normThink, thinkingLabels);
    const canonicalDisplay = CANONICAL_THINKING_DISPLAY[normThink] || candidates[0] || '';
    const rejectXhigh = normThink === 'high';

    if (doesLabelMatchAny(currentStandalone, candidates, { rejectXhigh })) {
      return { actualThinking: currentStandalone, switched: false, verified: true };
    }

    const thinkingDeadline = Math.min(deadlineMs, Date.now() + THINKING_STEP_MAX_WAIT_MS);

    // Path A: Standalone thinking button (only if genuinely present on the composer)
    const thinkingBtn = findThinkingPickerButton(selectors);
    if (thinkingBtn) {
      const btnText = normalizeThinkingDisplay(
        extractVisibleTextWithoutIcons(thinkingBtn) || thinkingBtn.getAttribute('aria-label') || ''
      );
      if (doesLabelMatchAny(btnText, candidates, { rejectXhigh })) {
        return { actualThinking: btnText, switched: false, verified: true };
      }

      triggerSafeClick(thinkingBtn);
      const menuItems = await waitForOpenMenuItems(
        selectors && selectors.thinkingOptionItem,
        thinkingDeadline,
        Math.max(250, thinkingDeadline - Date.now())
      );

      if (menuItems.length > 0) {
        const { match, lockedMatch, allInfos } = findMatchingMenuItem(menuItems, candidates, {
          rejectXhigh,
        });
        const optsList = summarizeVisibleMenuOptions(allInfos);
        if (optsList.length > 0) diagState.visibleMenuOptions = optsList;

        if (match) {
          if (!match.isSelected) {
            triggerSafeClick(match.el);
            await sleep(Math.min(200, Math.max(0, thinkingDeadline - Date.now())));
          }
          const verification = await waitForActiveLabelMatch(
            () => readActiveThinkingLabel(selectors),
            candidates,
            { rejectXhigh },
            thinkingDeadline,
            700
          );
          closeOpenOverlays();
          return {
            actualThinking: verification.matched
              ? verification.label
              : readActiveThinkingLabel(selectors) || null,
            switched: verification.matched && !match.isSelected,
            verified: verification.matched,
            fallback: !verification.matched,
          };
        }

        const detected = detectSelectedThinkingInItems(menuItems);
        logModelSelectionWarning(
          lockedMatch ? 'thinking option locked/disabled' : 'thinking option not found',
          {
            requestedModel: normModel,
            requestedThinking: normThink,
            activeModel: readActiveModelLabel(selectors),
            activeThinking: detected?.display || currentStandalone || 'none',
            visibleMenuOptions: optsList,
          },
          diagState
        );
        closeOpenOverlays();
        return {
          actualThinking: detected?.display || readActiveThinkingLabel(selectors) || null,
          fallback: true,
        };
      }

      const afterClick = readActiveThinkingLabel(selectors);
      closeOpenOverlays();
      if (doesLabelMatchAny(afterClick, candidates, { rejectXhigh })) {
        return { actualThinking: afterClick, switched: true, verified: true };
      }
      return { actualThinking: afterClick || null, fallback: true };
    }

    // Path B: Nested `Thinking level >` submenu inside the model dropdown
    const menuState = await ensureModelMenuOpenAndFindThinkingItem(selectors, thinkingDeadline);
    if (!menuState.thinkingItem) {
      const optsList = summarizeVisibleMenuOptions(menuState.infos);
      if (optsList.length > 0) diagState.visibleMenuOptions = optsList;
      logModelSelectionWarning(
        menuState.lockedThinkingItem
          ? 'Thinking level submenu item locked/disabled'
          : menuState.noTrigger
            ? 'model picker trigger missing for Thinking level submenu'
            : 'Thinking level submenu item not found in model menu',
        {
          requestedModel: normModel,
          requestedThinking: normThink,
          activeModel: readActiveModelLabel(selectors),
          activeThinking: 'none',
          visibleMenuOptions: optsList,
        },
        diagState
      );
      closeOpenOverlays();
      return { actualThinking: null, fallback: true };
    }

    // Check if the `Thinking level` parent item already displays the currently active level
    const parentDisplayedThinking = normalizeThinkingDisplay(menuState.thinkingItem.fullText);

    const submenuItems = await openNestedThinkingSubmenu(
      menuState.thinkingItem,
      selectors,
      thinkingDeadline
    );

    if (submenuItems.length === 0) {
      logModelSelectionWarning(
        'Thinking level submenu did not open',
        {
          requestedModel: normModel,
          requestedThinking: normThink,
          activeModel: readActiveModelLabel(selectors),
          activeThinking: parentDisplayedThinking || 'none',
          visibleMenuOptions: summarizeVisibleMenuOptions(menuState.infos),
        },
        diagState
      );
      closeOpenOverlays();
      return { actualThinking: parentDisplayedThinking || null, fallback: true };
    }

    const { match, lockedMatch, allInfos } = findMatchingMenuItem(submenuItems, candidates, {
      rejectXhigh,
    });
    const subOptsList = summarizeVisibleMenuOptions(allInfos);
    if (subOptsList.length > 0) diagState.visibleMenuOptions = subOptsList;

    const selectedBeforeClick = detectSelectedThinkingInItems(submenuItems);

    if (!match) {
      logModelSelectionWarning(
        lockedMatch ? 'thinking submenu option locked/disabled' : 'thinking submenu option not found',
        {
          requestedModel: normModel,
          requestedThinking: normThink,
          activeModel: readActiveModelLabel(selectors),
          activeThinking: selectedBeforeClick?.display || parentDisplayedThinking || 'none',
          visibleMenuOptions: subOptsList,
        },
        diagState
      );
      closeOpenOverlays();
      return {
        actualThinking: selectedBeforeClick?.display || parentDisplayedThinking || null,
        fallback: true,
      };
    }

    const matchedDisplay =
      normalizeThinkingDisplay(match.fullText) ||
      normalizeThinkingDisplay(match.ariaLabel) ||
      canonicalDisplay;

    // Already selected & verified via aria-checked / checkmark icon
    if (
      match.isSelected ||
      (selectedBeforeClick &&
        doesLabelMatchAny(selectedBeforeClick.display, candidates, { rejectXhigh }))
    ) {
      closeOpenOverlays();
      return {
        actualThinking: selectedBeforeClick?.display || matchedDisplay,
        switched: false,
        verified: true,
      };
    }

    // Click the requested thinking level option
    triggerSafeClick(match.el);
    await sleep(Math.min(250, Math.max(0, thinkingDeadline - Date.now())));

    const upgradePrompt = detectUpgradeModal();
    if (upgradePrompt) {
      logModelSelectionWarning(
        `thinking level upgrade modal (${upgradePrompt.slice(0, 60)})`,
        {
          requestedModel: normModel,
          requestedThinking: normThink,
          activeModel: readActiveModelLabel(selectors),
          activeThinking: selectedBeforeClick?.display || 'none',
          visibleMenuOptions: subOptsList,
        },
        diagState
      );
      closeOpenOverlays();
      return { actualThinking: selectedBeforeClick?.display || null, fallback: true };
    }

    // Verification 1: Check standalone label (in case picking thinking surfaced a composer pill)
    const afterPill = readActiveThinkingLabel(selectors);
    if (doesLabelMatchAny(afterPill, candidates, { rejectXhigh })) {
      closeOpenOverlays();
      return { actualThinking: afterPill, switched: true, verified: true };
    }

    // Verification 2: If submenu is still open, inspect aria-checked / checkmark icon directly
    const stillOpenSubItems = findThinkingSubmenuItems(selectors && selectors.thinkingOptionItem);
    if (stillOpenSubItems.length > 0) {
      const stillSelected = detectSelectedThinkingInItems(stillOpenSubItems);
      closeOpenOverlays();
      if (stillSelected && doesLabelMatchAny(stillSelected.display, candidates, { rejectXhigh })) {
        return { actualThinking: stillSelected.display, switched: true, verified: true };
      }
      if (stillSelected) {
        logModelSelectionWarning(
          `thinking submenu stayed on ${stillSelected.display}`,
          {
            requestedModel: normModel,
            requestedThinking: normThink,
            activeModel: readActiveModelLabel(selectors),
            activeThinking: stillSelected.display,
            visibleMenuOptions: subOptsList,
          },
          diagState
        );
        return { actualThinking: stillSelected.display, fallback: true };
      }
      return { actualThinking: null, fallback: true };
    }

    // Verification 3: Menu closed on click (standard Angular Material behavior) — quick re-open check
    if (Date.now() + 350 < thinkingDeadline) {
      const verifyMenu = await ensureModelMenuOpenAndFindThinkingItem(selectors, thinkingDeadline);
      if (verifyMenu.thinkingItem) {
        const verifiedParent = normalizeThinkingDisplay(verifyMenu.thinkingItem.fullText);
        if (verifiedParent && doesLabelMatchAny(verifiedParent, candidates, { rejectXhigh })) {
          closeOpenOverlays();
          return { actualThinking: verifiedParent, switched: true, verified: true };
        }
        const verifySubItems = await openNestedThinkingSubmenu(
          verifyMenu.thinkingItem,
          selectors,
          thinkingDeadline
        );
        const verifiedSelected = detectSelectedThinkingInItems(verifySubItems);
        closeOpenOverlays();
        if (verifiedSelected) {
          if (doesLabelMatchAny(verifiedSelected.display, candidates, { rejectXhigh })) {
            return { actualThinking: verifiedSelected.display, switched: true, verified: true };
          }
          logModelSelectionWarning(
            `thinking verification found ${verifiedSelected.display} instead of ${canonicalDisplay}`,
            {
              requestedModel: normModel,
              requestedThinking: normThink,
              activeModel: readActiveModelLabel(selectors),
              activeThinking: verifiedSelected.display,
              visibleMenuOptions: subOptsList,
            },
            diagState
          );
          return { actualThinking: verifiedSelected.display, fallback: true };
        }
      }
    }

    closeOpenOverlays();
    // If re-open verification could not detect any checked indicator at all, report null rather than echoing unverified level
    return { actualThinking: null, fallback: true };
  }

  /**
   * Inner model + thinking selection routine bounded by a shared deadline.
   */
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

    const activeModelBefore = readActiveModelLabel(selectors);
    const activeThinkingBefore = readActiveThinkingLabel(selectors);

    const wantsModelSwitch = Boolean(requestedModel) && requestedModel !== 'pc_default';

    const modelCandidates = wantsModelSwitch
      ? getModelCandidateLabels(requestedModel, modelLabels)
      : [];
    const modelAlreadyActive =
      !wantsModelSwitch || doesLabelMatchAny(activeModelBefore, modelCandidates);

    const thinkingCandidates = requestedThinking
      ? getThinkingCandidateLabels(requestedThinking, thinkingLabels)
      : [];
    const rejectXhigh = requestedThinking === 'high';
    const thinkingAlreadyActive =
      !requestedThinking ||
      doesLabelMatchAny(activeThinkingBefore, thinkingCandidates, { rejectXhigh });

    // Already-selected or pc_default short-circuit: skip opening picker entirely
    if (modelAlreadyActive && thinkingAlreadyActive) {
      return {
        actualModel: activeModelBefore,
        actualThinking: isAutoModelLabel(activeModelBefore) ? null : activeThinkingBefore || null,
        switched: false,
      };
    }

    let resolvedModel = activeModelBefore;

    if (!modelAlreadyActive) {
      const pickerWaitEnd = Math.min(deadlineMs, Date.now() + 1200);
      let pickerBtn = findModelPickerButton(selectors);
      while (!pickerBtn && Date.now() < pickerWaitEnd) {
        await sleep(80);
        pickerBtn = findModelPickerButton(selectors);
      }
      diagState.triggerDesc = describeTriggerElement(pickerBtn);

      const hydratedModel = readActiveModelLabel(selectors);
      if (doesLabelMatchAny(hydratedModel, modelCandidates)) {
        resolvedModel = hydratedModel;
      } else if (!pickerBtn) {
        logModelSelectionWarning(
          'model picker button not found',
          {
            requestedModel,
            requestedThinking,
            activeModel: hydratedModel,
            activeThinking: activeThinkingBefore,
            visibleMenuOptions: diagState.visibleMenuOptions,
          },
          diagState
        );
        closeOpenOverlays();
        return {
          actualModel: hydratedModel,
          actualThinking: isAutoModelLabel(hydratedModel) ? null : activeThinkingBefore || null,
          fallback: true,
        };
      } else {
        triggerSafeClick(pickerBtn);

        const items = await waitForOpenMenuItems(
          selectors && selectors.modelOptionItem,
          deadlineMs,
          1600
        );

        if (items.length === 0) {
          logModelSelectionWarning(
            'model menu did not open',
            {
              requestedModel,
              requestedThinking,
              activeModel: readActiveModelLabel(selectors),
              activeThinking: activeThinkingBefore,
              visibleMenuOptions: [],
            },
            diagState
          );
          closeOpenOverlays();
          const fallbackModel = readActiveModelLabel(selectors);
          return {
            actualModel: fallbackModel,
            actualThinking: isAutoModelLabel(fallbackModel) ? null : activeThinkingBefore || null,
            fallback: true,
          };
        }

        const { match, lockedMatch, allInfos } = findMatchingMenuItem(items, modelCandidates, {
          excludeThinkingSubmenu: true,
        });
        const optsList = summarizeVisibleMenuOptions(allInfos);
        diagState.visibleMenuOptions = optsList;

        if (!match) {
          logModelSelectionWarning(
            lockedMatch ? 'requested model locked/disabled' : 'requested model not found in menu',
            {
              requestedModel,
              requestedThinking,
              activeModel: readActiveModelLabel(selectors),
              activeThinking: activeThinkingBefore,
              visibleMenuOptions: optsList,
            },
            diagState
          );
          closeOpenOverlays();
          const fallbackModel = readActiveModelLabel(selectors);
          return {
            actualModel: fallbackModel,
            actualThinking: isAutoModelLabel(fallbackModel) ? null : activeThinkingBefore || null,
            fallback: true,
          };
        }

        triggerSafeClick(match.el);
        // Wait ~300ms for Gemini's composer trigger label to reflect the newly clicked model
        await sleep(Math.min(300, Math.max(0, deadlineMs - Date.now())));

        const upgradePrompt = detectUpgradeModal();
        if (upgradePrompt) {
          logModelSelectionWarning(
            `upgrade modal (${upgradePrompt.slice(0, 60)})`,
            {
              requestedModel,
              requestedThinking,
              activeModel: readActiveModelLabel(selectors),
              activeThinking: activeThinkingBefore,
              visibleMenuOptions: optsList,
            },
            diagState
          );
          closeOpenOverlays();
          const fallbackModel = readActiveModelLabel(selectors);
          return {
            actualModel: fallbackModel,
            actualThinking: isAutoModelLabel(fallbackModel) ? null : activeThinkingBefore || null,
            fallback: true,
          };
        }

        const verification = await waitForActiveLabelMatch(
          () => readActiveModelLabel(selectors),
          modelCandidates,
          {},
          deadlineMs,
          1100
        );
        resolvedModel = verification.label || readActiveModelLabel(selectors);

        if (!verification.matched) {
          logModelSelectionWarning(
            'model click did not update active pill',
            {
              requestedModel,
              requestedThinking,
              activeModel: resolvedModel,
              activeThinking: activeThinkingBefore,
              visibleMenuOptions: optsList,
            },
            diagState
          );
        }
      }
    }

    const activeModelAfterPick = readActiveModelLabel(selectors) || resolvedModel;

    // Step 2: Optional thinking selection (NEVER run when Auto is active or no explicit thinking requested)
    if (
      requestedModel === 'gemini_auto' ||
      isAutoModelLabel(activeModelAfterPick) ||
      !requestedThinking
    ) {
      closeOpenOverlays();
      return {
        actualModel: activeModelAfterPick,
        actualThinking: isAutoModelLabel(activeModelAfterPick)
          ? null
          : readActiveThinkingLabel(selectors) || null,
        switched: !modelAlreadyActive,
      };
    }

    const thinkingRes = await selectThinkingBounded(
      requestedThinking,
      requestedModel,
      selectors,
      thinkingLabels,
      deadlineMs,
      diagState
    );

    closeOpenOverlays();
    const finalModel = readActiveModelLabel(selectors) || activeModelAfterPick;
    return {
      actualModel: finalModel,
      actualThinking: isAutoModelLabel(finalModel) ? null : thinkingRes.actualThinking || null,
      switched: !modelAlreadyActive || Boolean(thinkingRes.switched),
      fallback: Boolean(thinkingRes.fallback),
    };
  }

  /**
   * Hard-timeout (5s max) wrapper around model + thinking selection.
   * GUARANTEED to never hang and never abort prompt submission.
   */
  async function selectModelAndThinkingSafe(
    rawRequestedModel,
    rawRequestedThinking,
    selectors,
    modelLabels,
    thinkingLabels
  ) {
    const deadlineMs = Date.now() + MODEL_SELECTION_HARD_TIMEOUT_MS;
    const diagState = { triggerDesc: 'none', visibleMenuOptions: [], summary: '' };
    let timeoutId = null;

    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        if (diagState.visibleMenuOptions.length === 0) {
          const openItems = findOpenOverlayMenuItems(selectors && selectors.modelOptionItem);
          diagState.visibleMenuOptions = summarizeVisibleMenuOptions(
            openItems.map(extractMenuItemInfo)
          );
        }
        logModelSelectionWarning(
          `hard timeout (${MODEL_SELECTION_HARD_TIMEOUT_MS}ms)`,
          {
            requestedModel: rawRequestedModel,
            requestedThinking: rawRequestedThinking,
            activeModel: readActiveModelLabel(selectors),
            activeThinking: readActiveThinkingLabel(selectors),
            visibleMenuOptions: diagState.visibleMenuOptions,
          },
          diagState
        );
        closeOpenOverlays({ force: true });
        resolve({
          actualModel: readActiveModelLabel(selectors),
          actualThinking: readActiveThinkingLabel(selectors),
          fallback: true,
          timedOut: true,
          switchDiag: diagState.summary,
        });
      }, MODEL_SELECTION_HARD_TIMEOUT_MS);
    });

    try {
      const result = await Promise.race([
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
      return {
        ...result,
        switchDiag: result.switchDiag || diagState.summary || '',
      };
    } catch (err) {
      logModelSelectionWarning(
        err instanceof Error ? err.message : 'unexpected error',
        {
          requestedModel: rawRequestedModel,
          requestedThinking: rawRequestedThinking,
          activeModel: readActiveModelLabel(selectors),
          activeThinking: readActiveThinkingLabel(selectors),
          visibleMenuOptions: diagState.visibleMenuOptions,
        },
        diagState
      );
      closeOpenOverlays({ force: true });
      return {
        actualModel: readActiveModelLabel(selectors),
        actualThinking: readActiveThinkingLabel(selectors),
        fallback: true,
        switchDiag: diagState.summary,
      };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      closeOpenOverlays();
    }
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
        await sleep(450);
        return true;
      } catch {
        // Non-fatal: proceed with current chat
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

  function isTransientStatusText(text) {
    const clean = String(text || '')
      .replace(/[*_`~#>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return false;
    if (clean.length > 90) return false;
    return TRANSIENT_STATUS_REGEX.test(clean);
  }

  function isGenerating(selectors) {
    const stopBtn = queryFirstVisible(selectors && selectors.stopButton);
    if (stopBtn) return true;
    const streamingIndicators = queryAllVisible(
      '[data-is-streaming="true"], .response-streaming, mat-progress-bar, mat-spinner, mat-progress-spinner, [role="progressbar"], .stop-icon, .loading-spinner, .thinking-indicator, .avatar-spinner, bard-avatar.thinking'
    );
    if (streamingIndicators.length > 0) return true;
    return false;
  }

  function inspectTurnImages(wrapper) {
    if (!wrapper) return { hasPendingImages: false, hasLoadedImages: false };
    let hasPendingImages = false;
    let hasLoadedImages = false;
    try {
      const searchRoot = wrapper.parentElement && wrapper.tagName.toLowerCase() === 'message-content'
        ? wrapper.parentElement
        : wrapper;
      const holders = Array.from(
        searchRoot.querySelectorAll('generated-image, single-image, .generated-image-container')
      ).filter((el) => !el.closest('model-thoughts, .thoughts-container'));

      const imgs = Array.from(
        searchRoot.querySelectorAll('generated-image img, single-image img, .image-container img, img')
      ).filter(
        (img) =>
          !img.closest(
            'button, message-actions, model-thoughts, .thoughts-container, .response-footer, .avatar, .user-avatar, .model-avatar, bard-avatar, mat-icon, .source-favicon, .citation-favicon, .favicon, [role="tooltip"]'
          )
      );

      if (holders.length > 0 && imgs.length === 0) {
        hasPendingImages = true;
      }
      for (const img of imgs) {
        const src = (img.currentSrc || img.getAttribute('src') || '').trim();
        if (!src || src.toLowerCase().startsWith('data:image/svg+xml')) continue;
        if (!img.complete || img.naturalWidth === 0) {
          hasPendingImages = true;
        } else if (isMeaningfulContentImage(img)) {
          hasLoadedImages = true;
        }
      }
    } catch {
      // Ignore
    }
    return { hasPendingImages, hasLoadedImages };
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

  // ---- Verified 2-Stage Multi-Line Prompt Injection (Trusted Types Safe, Zero innerHTML) ----

  function normalizeForPromptVerify(str) {
    return String(str || '')
      .replace(/\r\n/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function readComposerText(composer) {
    if (!composer) return '';
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      return composer.value || '';
    }
    return composer.innerText || composer.textContent || '';
  }

  function verifyInjectedPrompt(composer, promptText) {
    const expectedNorm = normalizeForPromptVerify(promptText);
    const gotNorm = normalizeForPromptVerify(readComposerText(composer));
    const expectedLen = expectedNorm.length;
    const gotLen = gotNorm.length;

    if (expectedLen === 0) {
      return { ok: true, gotLen, expectedLen };
    }
    if (gotLen === 0 || gotLen < Math.floor(expectedLen * 0.85)) {
      return { ok: false, gotLen, expectedLen };
    }
    if (expectedLen > 40) {
      const expNoWs = expectedNorm.replace(/\s+/g, '');
      const gotNoWs = gotNorm.replace(/\s+/g, '');
      const tail = expNoWs.slice(-16);
      if (tail && !gotNoWs.includes(tail)) {
        return { ok: false, gotLen, expectedLen };
      }
    }
    return { ok: true, gotLen, expectedLen };
  }

  async function injectAndVerifyPrompt(composer, promptText) {
    const cleanPrompt = String(promptText || '').replace(/\r\n/g, '\n');
    composer.focus();

    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const proto = Object.getPrototypeOf(composer);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(composer, cleanPrompt);
      else composer.value = cleanPrompt;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(80);
      const v = verifyInjectedPrompt(composer, cleanPrompt);
      return { ...v, stage: 'textarea' };
    }

    // Stage 1: Synthetic ClipboardEvent('paste') with DataTransfer ('text/plain')
    try {
      composer.replaceChildren();
      composer.focus();
      const dt = new DataTransfer();
      dt.setData('text/plain', cleanPrompt);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      composer.dispatchEvent(pasteEvent);
      await sleep(140);
      const v1 = verifyInjectedPrompt(composer, cleanPrompt);
      if (v1.ok) {
        return { ...v1, stage: 'paste' };
      }
    } catch {
      // Fall through to Stage 2
    }

    // Stage 2 fallback: Build native <p> paragraphs, replaceChildren(...paragraphs), dispatch InputEvent + change
    try {
      const lines = cleanPrompt.split('\n');
      const paragraphs = lines.map((line) => {
        const p = document.createElement('p');
        if (line.length === 0) {
          p.appendChild(document.createElement('br'));
        } else {
          p.textContent = line;
        }
        return p;
      });
      composer.replaceChildren(...paragraphs);
      composer.focus();
      composer.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          composed: true,
          cancelable: true,
          inputType: 'insertFromPaste',
          data: null,
        })
      );
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(140);
      const v2 = verifyInjectedPrompt(composer, cleanPrompt);
      return { ...v2, stage: 'paragraphs' };
    } catch {
      const vErr = verifyInjectedPrompt(composer, cleanPrompt);
      return { ...vErr, stage: 'paragraphs_error' };
    }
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

    // Require genuine content/generated image dimensions (naturalWidth >= 100 && naturalHeight >= 100)
    const natW = imgEl.naturalWidth || 0;
    const natH = imgEl.naturalHeight || 0;
    if (natW < 100 || natH < 100) {
      return false;
    }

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
        'search-chip',
        'search-entry-point',
        'tool-use',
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
      el.classList.contains('search-chip') ||
      el.classList.contains('search-status') ||
      el.classList.contains('tool-status') ||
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

  async function compressBitmapViaCanvas(sourceElOrBitmap, maxWidth = 1400, quality = 0.85) {
    const srcW = sourceElOrBitmap.naturalWidth || sourceElOrBitmap.width || 0;
    const srcH = sourceElOrBitmap.naturalHeight || sourceElOrBitmap.height || 0;
    if (!srcW || !srcH) return null;

    const scale = srcW > maxWidth ? maxWidth / srcW : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;

    ctx2d.drawImage(sourceElOrBitmap, 0, 0, targetW, targetH);

    // Prefer WebP (~0.85), fallback to JPEG (~0.85)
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

  function collectTurnSiblingImages(wrapper, existingImages) {
    if (!wrapper) return { appendedMarkdown: '', extraImages: [] };
    const seenEls = new Set(existingImages.map((e) => e.el).filter(Boolean));
    const seenSrcs = new Set(existingImages.map((e) => e.src).filter(Boolean));
    const extraImages = [];
    const tokens = [];

    try {
      const searchRoot =
        wrapper.parentElement && wrapper.tagName.toLowerCase() === 'message-content'
          ? wrapper.parentElement
          : wrapper;
      const candidates = Array.from(
        searchRoot.querySelectorAll('generated-image img, single-image img, .image-container img, img')
      );
      for (const imgEl of candidates) {
        if (seenEls.has(imgEl)) continue;
        if (!isMeaningfulContentImage(imgEl)) continue;
        const src = (imgEl.currentSrc || imgEl.getAttribute('src') || '').trim();
        if (!src || seenSrcs.has(src)) continue;
        seenEls.add(imgEl);
        seenSrcs.add(src);
        const alt =
          (imgEl.getAttribute('alt') || 'Gemini image')
            .replace(/[\r\n[\]]+/g, ' ')
            .trim()
            .slice(0, 140) || 'Gemini image';
        const idx = existingImages.length + extraImages.length;
        extraImages.push({ index: idx, src, alt, el: imgEl });
        tokens.push(`![${alt}](__MARGINMD_IMG_${idx}__)`);
      }
    } catch {
      // Ignore
    }

    return {
      appendedMarkdown: tokens.join('\n\n'),
      extraImages,
    };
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
              const compressed = await compressBitmapViaCanvas(bitmap, 1400, 0.85);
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
          const compressed = await compressBitmapViaCanvas(entry.el, 1400, 0.85);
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
      const locked = lockedSendMetaByJobId.get(jobId);
      if (locked) {
        return {
          ok: true,
          duplicateSkipped: true,
          sendTimeModel: locked.sendTimeModel,
          sendTimeThinking: locked.sendTimeThinking,
          reportedModel: locked.sendTimeModel,
          reportedThinking: locked.sendTimeThinking,
          rawActualModel: locked.rawActualModel,
          actualModel: locked.sendTimeModel,
          actualThinking: locked.sendTimeThinking,
        };
      }
      const report = buildHonestModelReport(
        requestedModel,
        readActiveModelLabel(selectors),
        readActiveThinkingLabel(selectors),
        modelLabels
      );
      return {
        ok: true,
        duplicateSkipped: true,
        sendTimeModel: report.reportedModel,
        sendTimeThinking: report.reportedThinking,
        reportedModel: report.reportedModel,
        reportedThinking: report.reportedThinking,
        rawActualModel: report.rawActualModel,
        actualModel: report.reportedModel,
        actualThinking: report.reportedThinking,
      };
    }

    // 1. Strict order of operations: ALWAYS switch chat partition (Temporary Chat) FIRST
    if (useTemporaryChat) {
      await ensureTemporaryChat(selectors);
    }

    // 2. Wait for composer to be visible
    const initialComposer = await waitForVisibleElement(selectors && selectors.composer, 5000);
    if (!initialComposer) {
      const report = buildHonestModelReport(
        requestedModel,
        readActiveModelLabel(selectors),
        readActiveThinkingLabel(selectors),
        modelLabels
      );
      return {
        ok: false,
        errorCode: 'COMPOSER_NOT_FOUND',
        errorDetail:
          'Gemini prompt composer not found in the bound Relay tab. Open a Gemini chat or check selectors in Advanced.',
        error:
          'Gemini prompt composer not found in the bound Relay tab. Open a Gemini chat or check selectors in Advanced.',
        sendTimeModel: report.reportedModel,
        sendTimeThinking: report.reportedThinking,
        reportedModel: report.reportedModel,
        reportedThinking: report.reportedThinking,
        actualModel: report.reportedModel,
        actualThinking: report.reportedThinking,
      };
    }

    // 3. Wait until the new chat's composer AND model-picker button stabilize (3 consecutive reads, up to ~1.8s)
    //    because opening a new/temporary chat asynchronously resets Gemini back to Auto.
    await waitForComposerAndPickerStable(selectors, 1800);

    // 4. Select model & optional thinking (non-fatal, bounded by hard timeout)
    let selectionRes = await selectModelAndThinkingSafe(
      requestedModel,
      requestedThinking,
      selectors,
      modelLabels,
      thinkingLabels
    );
    let switchDiag = selectionRes.switchDiag || '';

    // 5. Strictly snapshot & tag all pre-existing model response nodes before sending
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

    // 6. Verified 2-stage multi-line prompt injection (zero innerHTML, zero execCommand)
    const activeComposer = queryFirstVisible(selectors && selectors.composer) || initialComposer;
    const injectRes = await injectAndVerifyPrompt(activeComposer, prompt);
    if (!injectRes.ok) {
      const preErrModel = readActiveModelLabel(selectors) || selectionRes.actualModel || '';
      const preErrThinking = isAutoModelLabel(preErrModel)
        ? null
        : readActiveThinkingLabel(selectors) || selectionRes.actualThinking || null;
      const report = buildHonestModelReport(
        requestedModel,
        preErrModel,
        preErrThinking,
        modelLabels
      );
      return {
        ok: false,
        errorCode: 'INJECT_TRUNCATED',
        errorDetail: `Prompt verification failed after injection (${injectRes.gotLen}/${injectRes.expectedLen} chars, stage=${injectRes.stage}); aborted before send.`,
        error: `Prompt verification failed after injection (${injectRes.gotLen}/${injectRes.expectedLen} chars, stage=${injectRes.stage}); aborted before send.`,
        sendTimeModel: report.reportedModel,
        sendTimeThinking: report.reportedThinking,
        reportedModel: report.reportedModel,
        reportedThinking: report.reportedThinking,
        actualModel: report.reportedModel,
        actualThinking: report.reportedThinking,
      };
    }

    // 7. Pre-send re-read: if a late Angular re-render flipped the model back (e.g. to Auto), retry switch once
    const normReq = normalizeRequestedModelKey(requestedModel);
    if (normReq !== 'pc_default') {
      const modelCandidates = getModelCandidateLabels(normReq, modelLabels);
      const labelBeforeSend = readActiveModelLabel(selectors);
      if (labelBeforeSend && !doesLabelMatchAny(labelBeforeSend, modelCandidates)) {
        const retryRes = await selectModelAndThinkingSafe(
          requestedModel,
          requestedThinking,
          selectors,
          modelLabels,
          thinkingLabels
        );
        selectionRes = retryRes;
        if (retryRes.switchDiag) switchDiag = retryRes.switchDiag;
      }
    }

    // 8. LOCK sendTimeModel & sendTimeThinking immediately before clicking Send.
    //    On Temporary Chats, Gemini resets the composer pill back to Auto the instant generation
    //    finishes — so these send-time values are authoritative for the entire job lifecycle.
    const sendTimeRawModel = readActiveModelLabel(selectors) || selectionRes.actualModel || '';
    const sendTimeIsAuto = isAutoModelLabel(sendTimeRawModel);
    const sendTimeRawThinking = sendTimeIsAuto
      ? null
      : normalizeThinkingDisplay(readActiveThinkingLabel(selectors)) ||
        normalizeThinkingDisplay(selectionRes.actualThinking) ||
        null;
    const report = buildHonestModelReport(
      requestedModel,
      sendTimeRawModel,
      sendTimeRawThinking,
      modelLabels
    );
    const sendTimeModel = report.reportedModel;
    const sendTimeThinking = report.reportedThinking;

    if (jobId) {
      submittedJobIds.add(jobId);
      lockedSendMetaByJobId.set(jobId, {
        sendTimeModel,
        sendTimeThinking,
        rawActualModel: report.rawActualModel,
      });
      if (lockedSendMetaByJobId.size > 100) {
        const oldestKey = lockedSendMetaByJobId.keys().next().value;
        if (oldestKey) lockedSendMetaByJobId.delete(oldestKey);
      }
    }

    // 9. Click Send button (with Enter key fallback)
    let sent = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      const sendBtn = queryFirstVisible(selectors && selectors.sendButton);
      if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
        triggerSafeClick(sendBtn);
        sent = true;
        break;
      }
      await sleep(140);
    }

    if (!sent) {
      try {
        activeComposer.focus();
        activeComposer.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          })
        );
        activeComposer.dispatchEvent(
          new KeyboardEvent('keyup', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
          })
        );
        sent = true;
      } catch {
        sent = false;
      }
    }

    if (!sent) {
      return {
        ok: false,
        errorCode: 'SEND_FAILED',
        errorDetail: 'Could not click Send or submit via Enter in Gemini Web composer.',
        error: 'Could not click Send or submit via Enter in Gemini Web composer.',
        sendTimeModel,
        sendTimeThinking,
        reportedModel: sendTimeModel,
        reportedThinking: sendTimeThinking,
        actualModel: sendTimeModel,
        actualThinking: sendTimeThinking,
      };
    }

    return {
      ok: true,
      sendTimeModel,
      sendTimeThinking,
      reportedModel: sendTimeModel,
      reportedThinking: sendTimeThinking,
      rawActualModel: report.rawActualModel,
      resolvedModel: sendTimeModel,
      actualModel: sendTimeModel,
      resolvedThinking: sendTimeThinking,
      actualThinking: sendTimeThinking,
      switchDiag,
      initialCount,
      prevLastTextHash: quickHash(prevLastText),
      submittedAt: Date.now(),
    };
  }

  async function pollGeminiResponse({
    jobId,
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
    const locked = jobId ? lockedSendMetaByJobId.get(jobId) : null;
    const lockedModel = locked ? locked.sendTimeModel : readActiveModelLabel(selectors);
    const lockedThinking = locked
      ? locked.sendTimeThinking
      : isAutoModelLabel(lockedModel)
        ? null
        : readActiveThinkingLabel(selectors) || null;

    if (!targetWrapper) {
      const runtimeErr = detectGeminiRuntimeError('');
      return {
        ok: true,
        hasNewResponse: false,
        textLength: 0,
        snapshotHash: '0:0',
        isGenerating: generating,
        isTransientStatus: false,
        hasPendingImages: false,
        hasImages: false,
        hasActionButtons: false,
        resolvedModel: lockedModel,
        actualModel: lockedModel,
        resolvedThinking: lockedThinking,
        actualThinking: lockedThinking,
        ...(runtimeErr || {}),
      };
    }

    const bodyEl = resolveAnswerBodyElement(targetWrapper, selectors);
    const shouldCollect = Boolean(includeMarkdown && includeImages);
    const { markdown: bodyMd, images: inlineImages } = extractResponseMarkdown(bodyEl, {
      collectImages: shouldCollect,
    });
    const imgState = inspectTurnImages(targetWrapper);

    let fullMd = bodyMd;
    let allImages = inlineImages;
    if (shouldCollect) {
      const sibling = collectTurnSiblingImages(targetWrapper, inlineImages);
      if (sibling.extraImages.length > 0) {
        allImages = [...inlineImages, ...sibling.extraImages];
        fullMd = fullMd ? `${fullMd}\n\n${sibling.appendedMarkdown}` : sibling.appendedMarkdown;
      }
    }

    const isTransient = !imgState.hasLoadedImages && isTransientStatusText(bodyMd);
    const textLength = fullMd.length;
    const hasActions = hasPostResponseActions(targetWrapper);
    const runtimeErr = !generating ? detectGeminiRuntimeError(fullMd) : null;

    let capturedImages;
    if (shouldCollect && allImages.length > 0) {
      capturedImages = await captureInlineImages(allImages);
    }

    const snapshotBasis = `${fullMd}|imgs:${imgState.hasLoadedImages ? 1 : 0}|pend:${imgState.hasPendingImages ? 1 : 0}`;

    return {
      ok: true,
      hasNewResponse: true,
      textLength,
      snapshotHash: quickHash(snapshotBasis),
      isGenerating: generating,
      isTransientStatus: isTransient,
      hasPendingImages: imgState.hasPendingImages,
      hasImages: imgState.hasLoadedImages || imgState.hasPendingImages,
      hasActionButtons: hasActions,
      resolvedModel: lockedModel,
      actualModel: lockedModel,
      resolvedThinking: lockedThinking,
      actualThinking: lockedThinking,
      markdown: includeMarkdown ? fullMd : undefined,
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
    const { markdown: bodyMd, images: inlineImages } = extractResponseMarkdown(bodyEl, {
      collectImages: true,
    });
    const sibling = collectTurnSiblingImages(lastWrapper, inlineImages);
    const allImages = [...inlineImages, ...sibling.extraImages];
    const markdown =
      sibling.appendedMarkdown
        ? bodyMd
          ? `${bodyMd}\n\n${sibling.appendedMarkdown}`
          : sibling.appendedMarkdown
        : bodyMd;

    if (!markdown) {
      return {
        ok: false,
        error: 'Found response element, but extracted Markdown was empty.',
      };
    }
    const activeModel = readActiveModelLabel(selectors) || 'Unknown';
    const activeThinking = readActiveThinkingLabel(selectors);
    return {
      ok: true,
      markdown,
      imageCount: allImages.length,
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
            errorCode: 'SEND_FAILED',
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
