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
 *   images, downscaled to max 1400px WebP/JPEG ~0.82) with positional Markdown placeholders
 *   for background embedding.
 */

(() => {
  if (window.__MARGINMD_RELAY_CONTENT_LOADED__) return;
  window.__MARGINMD_RELAY_CONTENT_LOADED__ = true;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const submittedJobIds = new Set();
  const lockedSendMetaByJobId = new Map();

  // Google serves two versions of the page. The newer one has no <model-response> element.
  const MODEL_TURN = 'model-response, [data-test-id="model-response"]';

  const RESPONSE_WRAPPER_FALLBACKS = [
    MODEL_TURN,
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
    /\b(auto|hydrogen|neon|carbon|gemini\s*4|gemini\s*3|gemini\s*2|fast|thinking|pro|flash)(?:low|medium|high|x-?high|extra\s*high)?\b/i;

  const ICON_LIGATURE_REGEX =
    /\b(arrow_drop_down|expand_more|keyboard_arrow_down|keyboard_arrow_up|check|check_circle|done|chevron_right|chevron_left|arrow_right|navigate_next|lock|lock_outline|workspace_premium|auto_awesome|bolt|spark|sparkles|star|verified|info|help_outline|close)\b/gi;

  const EXPLICIT_UPGRADE_BADGE_REGEX =
    /^(upgrade|get\s+ultra|get\s+pro|ultra\s+only|pro\s+only|locked|unavailable)$/i;

  const RATE_LIMIT_TEXT_REGEX =
    /(you(?:'|’)ve reached (?:your|the) (?:usage |message |model )?limit|reached your limit|usage limit|too many requests|quota exceeded|limit resets|temporarily unavailable due to high demand|try again (?:later|in \d+))/i;

  // Gemini's own failure messages. Only tested on very short replies and on banners.
  const GEMINI_ERROR_TEXT_REGEX =
    /something went wrong|\bI(?:'|’)?(?:ve| have)? encountered an error|an error (?:has )?occurred|(?:couldn(?:'|’)t|could not|can(?:'|’)t) (?:complete|finish|process) (?:your|this|that) request|you stopped this response|hard time fulfilling your request|there was (?:an error|a problem) (?:with|processing|generating)/i;

  const TRANSIENT_STATUS_REGEX =
    /^(?:searching(?:\s+the\s+web)?|thinking|show\s+thinking|hide\s+thinking|analyzing|generating\s+image|creating\s+image|just\s+a\s+sec|loading|working\s+on\s+it|checking(?:\s+sources)?|looking\s+up|reading(?:\s+sources)?)(?:[\s.…·•:-]*(?:searching(?:\s+the\s+web)?|thinking|show\s+thinking|analyzing|generating\s+image|creating\s+image|just\s+a\s+sec|loading))?[\s.…]*$/i;

  const IMAGE_READY_TEXT_REGEX =
    /your image is ready|here(?:'|’)?s (?:your|the) (?:image|illustration|diagram|figure|visual)|here is (?:your|the) (?:image|illustration|diagram|figure|visual)|generating|creating your image|i(?:'|’)?ve (?:created|generated) (?:an?|the|your) (?:image|illustration|diagram|figure|visual)/i;

  const IMAGE_PLACEHOLDER_SELECTOR = [
    'generated-image',
    'single-image',
    'image-generation-card',
    'generated-image-card',
    '.generated-image-container',
    '[class*="generated-image"]',
    '[class*="image-generation"]',
    '[class*="image-loader"]',
    '[class*="image-placeholder"]',
    '[data-test-id*="generated-image"]',
    '[data-test-id*="image-gen"]',
    '[data-test-id*="image-loader"]',
    '[data-testid="image-generation-shimmer"]',
    '.shimmer',
    '[class*="shimmer"]',
    '[class*="skeleton"]',
  ].join(', ');

  const IMAGE_LOADER_SELECTOR =
    '[class*="shimmer"], [class*="skeleton"], [class*="image-loader"], [class*="image-placeholder"]';

  const MIN_GENERATED_IMAGE_WIDTH = 120;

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
    // Also support concatenated model+thinking strings such as "HydrogenMedium", "NeonHigh", "CarbonLow", "HydrogenXHigh"
    const concatMatch = clean.match(
      /(?:hydrogen|neon|carbon|fast|flash|thinking|pro)(?:[\s·•:(\-|]+)?(x-?high|extra\s*high|medium|high|low)\)?$/i
    );
    if (concatMatch && concatMatch[1]) {
      const token = concatMatch[1].toLowerCase().replace(/[\s-]+/g, '');
      if (token === 'xhigh' || token === 'extrahigh') return 'XHigh';
      if (token === 'high') return 'High';
      if (token === 'medium') return 'Medium';
      if (token === 'low') return 'Low';
    }
    return '';
  }

  function parseModelAndThinkingFromPill(raw) {
    const clean = cleanLabel(raw, '');
    if (!clean) return { model: '', thinking: '' };

    let thinking = '';
    let base = clean;

    // Strip any trailing thinking suffix even when concatenated directly (e.g. "HydrogenMedium", "NeonHigh", "CarbonLow", "Hydrogen XHigh")
    const suffixMatch = base.match(
      /^(.*?)(?:[\s·•:(\-|]+)?(x-?high|extra\s*high|medium|high|low)\)?$/i
    );
    if (suffixMatch && suffixMatch[1] && suffixMatch[1].trim()) {
      const candidateBase = suffixMatch[1].replace(/[\s·•:(\-|]+$/, '').trim();
      if (candidateBase) {
        base = candidateBase;
        const t = suffixMatch[2].toLowerCase().replace(/[\s-]+/g, '');
        if (t === 'xhigh' || t === 'extrahigh') thinking = 'XHigh';
        else if (t === 'high') thinking = 'High';
        else if (t === 'medium') thinking = 'Medium';
        else if (t === 'low') thinking = 'Low';
      }
    }

    // Extract canonical base model token (Auto, Hydrogen, Neon, Carbon)
    const canonicalMatch = base.match(/\b(hydrogen|neon|carbon|auto)\b/i);
    if (canonicalMatch && canonicalMatch[1]) {
      const lower = canonicalMatch[1].toLowerCase();
      const canonical =
        lower === 'hydrogen'
          ? 'Hydrogen'
          : lower === 'neon'
            ? 'Neon'
            : lower === 'carbon'
              ? 'Carbon'
              : 'Auto';
      return {
        model: canonical,
        thinking: canonical === 'Auto' ? '' : thinking,
      };
    }

    return { model: base, thinking };
  }

  function findThinkingPickerButton(selectors) {
    const modelBtn = findModelPickerButton(selectors);
    const isGenuineThinkingBtn = (btn) => {
      if (!btn || !isElementVisible(btn)) return false;
      if (modelBtn && (modelBtn === btn || modelBtn.contains(btn) || btn.contains(modelBtn))) {
        return false;
      }
      if (btn.closest(`model-thoughts, .thoughts-container, ${MODEL_TURN}`)) return false;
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

  function readRawModelPillText(selectors) {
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
    return '';
  }

  function readActiveModelLabel(selectors) {
    const rawText = readRawModelPillText(selectors);
    if (!rawText) return '';
    return parseModelAndThinkingFromPill(rawText).model;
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
      if (el.closest(`model-thoughts, .thoughts-container, ${MODEL_TURN}`)) continue;
      const vis = normalizeThinkingDisplay(extractVisibleTextWithoutIcons(el));
      if (vis) return vis;
      const aria = normalizeThinkingDisplay(el.getAttribute('aria-label') || '');
      if (aria) return aria;
    }
    // Also parse any thinking level concatenated or rendered inside the composer model pill (e.g. "HydrogenMedium" -> "Medium")
    const rawPill = readRawModelPillText(selectors);
    if (rawPill) {
      const parsed = parseModelAndThinkingFromPill(rawPill);
      if (parsed.thinking) return parsed.thinking;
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
          (el) => !inThoughts(el) && !el.closest('user-query, [data-message-author-role="user"]')
        );
        if (els.length > 0) return els;
      } catch {
        // Ignore selector error
      }
    }
    if (selectors && selectors.responseContainer) {
      return queryAllCombined(selectors.responseContainer).filter(
        (el) => !inThoughts(el) && !el.closest('user-query, [data-message-author-role="user"]')
      );
    }
    return [];
  }

  function resolveAnswerBodyElement(wrapper, selectors) {
    if (!wrapper) return null;
    if (selectors && selectors.responseContainer) {
      const innerCustom = queryAllCombined(selectors.responseContainer, wrapper).filter(
        (el) => !inThoughts(el) && !el.closest('user-query, [data-message-author-role="user"]')
      );
      if (innerCustom.length > 0) return innerCustom[innerCustom.length - 1];
    }
    for (const sel of ANSWER_BODY_SELECTORS) {
      try {
        const matches = Array.from(wrapper.querySelectorAll(sel)).filter(
          (el) => !inThoughts(el) && !el.closest('user-query, [data-message-author-role="user"]')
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

  /** Every written part of the answer. Gemini can split one answer around a card or a picture. */
  function resolveAnswerBodies(wrapper, selectors) {
    const main = resolveAnswerBodyElement(wrapper, selectors);
    if (!main || main === wrapper || selectors?.responseContainer) return main ? [main] : [];
    const parts = Array.from(wrapper.querySelectorAll('.markdown-main-panel, .markdown')).filter((el) =>
      !main.contains(el) && !el.contains(main) && !inThoughts(el) && isElementVisible(el) &&
      !el.closest('user-query, [data-message-author-role="user"]'));
    return [main, ...parts.filter((el) => !parts.some((other) => other !== el && other.contains(el)))]
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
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

  // A Temporary Chat has no rating buttons, only redo, copy and "more" under the answer.
  const FINISHED_LABEL = /^(?:good response|bad response|redo|regenerate|retry|try again|copy(?: response)?|(?:show )?more(?: options)?)\b/i;
  // Copy buttons inside the answer (code, tables, pictures) can appear while it is being written.
  const INSIDE_ANSWER = 'user-query, message-content, .markdown, .model-response-text, code-block, table-block, generated-image, single-image, [data-stream-block], [data-testid$="-code-block"]';

  /** Gemini adds its button row only once a turn has completely finished. */
  function isTurnFinished(wrapper) {
    const root = resolveTurnRoot(wrapper);
    const status = root.getAttribute('data-turn-status');
    if (status) return status === 'settled';
    const parent = root.parentElement;
    const scope = parent && parent.querySelectorAll(MODEL_TURN).length === 1 ? parent : root;
    return Array.from(scope.querySelectorAll('button')).some((button) =>
      !button.closest(INSIDE_ANSWER) && FINISHED_LABEL.test(controlLabel(button)) && isElementVisible(button));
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
      '[data-is-streaming="true"], [data-turn-status="pending"], [data-turn-status="streaming"], .response-streaming, mat-progress-bar, mat-spinner, mat-progress-spinner, [role="progressbar"], .stop-icon, .loading-spinner, .thinking-indicator, .avatar-spinner, bard-avatar.thinking'
    );
    if (streamingIndicators.length > 0) return true;
    return false;
  }

  const VISUAL_EXCLUDE_ANCESTORS =
    'user-query, [data-message-author-role="user"], message-actions, model-thoughts, .thoughts-container, .response-footer, .avatar, .user-avatar, .model-avatar, bard-avatar, mat-icon, .source-favicon, .citation-favicon, .favicon, [role="tooltip"], .katex, mjx-container';

  const FRAME = 'iframe, object, embed, video, model-viewer';
  const VISUAL_CARD_SELECTOR = [
    FRAME,
    '[class*="visual"]',
    '[class*="diagram"]',
    '[class*="immersive"]',
    '[class*="chart-container"]',
    '[data-test-id*="diagram"]',
    '[data-test-id*="visual"]',
    'immersive-entry-chip',
    'diagram-card',
    'visual-card',
  ].join(', ');

  /** Also opens closed shadow roots, which only an extension may look into. */
  function shadowOf(el) {
    if (el.shadowRoot) return el.shadowRoot;
    try {
      return (el instanceof HTMLElement && chrome.dom?.openOrClosedShadowRoot?.(el)) || null;
    } catch {
      return null;
    }
  }

  // Walk the composed tree in reading order. The exact same traversal locates
  // placeholders while serializing, including slots and accessible iframe bodies.
  function composedChildren(node) {
    if (node.localName === 'iframe') {
      try {
        const body = node.contentDocument?.body;
        return body ? [body] : [];
      } catch {
        return []; // Cross-origin or sandboxed without allow-same-origin.
      }
    }
    if (node.localName === 'slot' && node.assignedNodes) {
      const assigned = node.assignedNodes({ flatten: true });
      if (assigned.length) return assigned;
    }
    const shadow = shadowOf(node);
    if (shadow) {
      if (shadow.querySelector('slot')) return shadow.childNodes;
      return [...shadow.childNodes, ...node.childNodes];
    }
    return node.childNodes;
  }

  const THOUGHTS = [
    'model-thoughts', 'thinking-accordion', '.thoughts', '.thoughts-container', '.thought-content',
    '.thinking', '.thinking-container', '.thinking-accordion', '.thinking-panel', '.thinking-content',
    '[data-test-id*="model-thought"]', '[data-test-id*="thoughts"]',
    '[data-test-id*="thinking-accordion"]', '[aria-label^="Show thinking" i]',
    '[aria-label^="Hide thinking" i]',
  ].join(',');
  const SOURCES = [
    'source-footnote', 'sources-carousel', 'citation-chip', 'source-chip', 'sources-drawer',
    'source-list', 'sources-list', 'source-drawer', 'sources', 'inline-citation', 'citation', 'grounding-source',
    '.sources', '[class*="citation"]', '[class*="source-chip"]', '[class*="sources-"]',
    '[class*="source-list"]', '[class*="source-link"]', '[class*="source-card"]',
    '[data-test-id*="citation"]', '[data-test-id^="source"]', '[aria-label^="source" i]',
    '[aria-label*="citation" i]', '[role="doc-noteref"]',
  ].join(',');
  const CONTROL = 'button, [role="button"], [role="tab"], summary, mat-button-toggle';

  // Gemini wraps each cited sentence in <span class="citation-12"> and puts the source
  // button inside or after it. Only the button is a source. The sentence is the answer.
  function isSourceChip(el) {
    if (/^(?:inline-)?(?:sources?|citations?)-/.test(el.localName)) return true;
    if (!el.matches(SOURCES)) return false;
    if (el.matches(CONTROL) || el.matches('a, sup') || !/citation/i.test(el.getAttribute('class') || '')) return true;
    if (Array.prototype.some.call(el.classList, (name) => /^citation-(?:[a-z]+-)?\d+$/i.test(name))) return false;
    // Unknown citation wrapper: keep it when it holds a phrase of its own, outside links and buttons.
    const own = turnElements(el).filter((node) => node === el ||
      !node.closest('a, sup, button, [role="button"], source-footnote, source-inline-chip, source-inline-chips')).flatMap((node) => Array.from(node.childNodes))
      .filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join(' ').trim();
    return own.split(/\s+/).length < 3;
  }

  function controlLabel(el) {
    return (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '')
      .replace(/\s+/g, ' ').trim();
  }

  function isThought(el) {
    if (el.matches(THOUGHTS)) return true;
    if (el.matches(CONTROL) && /^(?:show|hide) thinking\b/i.test(controlLabel(el))) return true;
    const preceding = el.previousElementSibling;
    if (el.id && preceding?.getAttribute('aria-controls') === el.id &&
        /^(?:show|hide) thinking\b/i.test(controlLabel(preceding))) return true;
    const labelId = el.getAttribute('aria-labelledby');
    if (labelId) {
      const toggle = el.getRootNode().getElementById?.(labelId);
      if (toggle && /^(?:show|hide) thinking\b/i.test(controlLabel(toggle))) return true;
    }
    if (el.matches('details, mat-expansion-panel, [class*="accordion"], [class*="expansion-panel"]')) {
      const toggle = el.querySelector('summary, mat-expansion-panel-header, button, [role="button"]');
      return Boolean(toggle && /^(?:show|hide) thinking\b/i.test(controlLabel(toggle)));
    }
    return false;
  }

  function inThoughts(el) {
    for (let current = el; current; current = current.parentElement) {
      if (isThought(current)) return true;
    }
    return false;
  }

  // Respect slots and open shadow roots. Never inspect the contents of a
  // thinking panel, even when it contains an otherwise valid code block.
  function turnElements(root) {
    const elements = [];
    function visit(el) {
      if (el.nodeType !== Node.ELEMENT_NODE || isThought(el) ||
          el.matches('script, style, noscript, user-query, [data-message-author-role="user"]')) return;
      elements.push(el);
      if (el.matches('svg, canvas, iframe')) return;
      for (const child of composedChildren(el)) visit(child);
    }
    visit(root);
    return elements;
  }

  function mermaidHeader(el) {
    return /mermaid/i.test(el.localName) || el.matches('[data-test-id*="mermaid" i], [data-testid="mermaid-code-block"], .mermaid-card') ||
      /^mermaid(?: diagram)?$/i.test(el.getAttribute('aria-label') || '') ||
      Array.prototype.some.call(el.childNodes, (child) =>
        child.nodeType === Node.TEXT_NODE && /^mermaid$/i.test(child.textContent.trim()));
  }

  function mermaidSource(elements) {
    const blocks = elements.filter((el) => el.matches('pre, code, .cm-content, textarea'));
    for (const block of blocks) {
      const code = block.querySelector('code') || block;
      const lines = code.querySelectorAll('.cm-line, .view-line');
      const raw = lines.length
        ? Array.from(lines, (line) => line.textContent).join('\n')
        : code.value || code.textContent || '';
      const source = raw.trim().replace(/^```mermaid\s*\n/i, '').replace(/\n```$/, '');
      if (source && !/^(?:Code|Mermaid|Copy code)$/i.test(source)) return source;
    }
    return '';
  }

  /** The title of the card Gemini puts around an SVG it wrote, not the word SVG in a sentence. */
  function svgHeader(el) {
    if (el.matches('[data-testid="svg-code-block"]')) return true;
    if (el.localName === 'svg' || el.closest(CONTROL) ||
        el.matches('strong, b, em, i, a, code, pre, li, td, th, h1, h2, h3, h4, h5, h6')) return false;
    return /^svg(?: (?:diagram|image|preview|code))?$/i.test(el.getAttribute('aria-label') || '') ||
      Array.prototype.some.call(el.childNodes, (child) =>
        child.nodeType === Node.TEXT_NODE && /^svg$/i.test(child.textContent.trim()));
  }

  /** A real drawing. Gemini's preview also holds program code that only builds one, such as `<svg xmlns=\"…\"";`. */
  const isDrawing = (svg) => /^<svg(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*>/i.test(svg);

  /** Every complete SVG written as code in these elements, in reading order. */
  function svgSources(elements) {
    const found = new Set();
    for (const el of elements) {
      let raw = '';
      if (el.localName === 'iframe') raw = el.getAttribute('srcdoc') || '';
      else if (el.matches('pre, code, .cm-content, .view-lines, textarea')) {
        const lines = el.querySelectorAll('.cm-line, .view-line');
        raw = lines.length ? Array.from(lines, (line) => line.textContent).join('\n') : el.value || el.textContent || '';
      }
      const source = raw.replace(/<script\b[\s\S]*?<\/script>/gi, '').match(/<svg[\s>][\s\S]*?<\/svg>/gi)?.find(isDrawing);
      if (source) found.add(source.replace(/\u00a0/g, ' '));
    }
    return [...found];
  }

  // Gemini can show the code while it writes and then swap it for a preview that cannot be read.
  const svgSeenByJobId = new Map();
  function rememberSvg(jobId, elements) {
    if (!jobId) return;
    const sources = svgSources(elements);
    if (!sources.length) return;
    svgSeenByJobId.set(jobId, [...new Set([...(svgSeenByJobId.get(jobId) || []), ...sources])]);
    if (svgSeenByJobId.size > 10) svgSeenByJobId.delete(svgSeenByJobId.keys().next().value);
  }

  const CARD_KINDS = [
    { lang: 'mermaid', isHeader: mermaidHeader, read: mermaidSource },
    { lang: 'svg', isHeader: svgHeader, read: (elements) => svgSources(elements)[0] || '' },
    // Gemini shows JSON, YAML and folder lists as a tree that can be folded.
    {
      lang: 'tree',
      isHeader: (el) => el.matches('[data-testid="json-yaml-tree-view"], [data-testid="directory-tree-view"], [data-testid="directory-tree-code-block"]'),
      read: (elements) => elements.filter((el) => el.matches('pre')).map((el) => (el.textContent || '').trim()).find(Boolean) || '',
    },
  ];
  const CODE_TAB = /^(?:view |show )?(?:svg |source )?code$/i;
  const PICTURE_TAB = /^(?:view |show )?(?:diagram|preview|image|svg|visual)$/i;

  /** A button's name, with and without the icon names that Google's icon font adds as text. */
  function isControl(el, name) {
    if (!el.matches(CONTROL)) return false;
    if (name.test(controlLabel(el))) return true;
    const copy = el.cloneNode(true);
    copy.querySelectorAll('mat-icon, .google-symbols, .material-icons').forEach((icon) => icon.remove());
    return name.test((copy.textContent || '').replace(/\s+/g, ' ').trim());
  }

  const plainOf = (text) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  /** Asks pageSource.js, which answers at once. Null when it is not there. */
  function askPage(question) {
    let answer = null;
    const listen = (event) => {
      try { answer = JSON.parse(event.detail); } catch { /* Not ours. */ }
    };
    document.addEventListener('marginmd-source-answer', listen, { once: true });
    document.dispatchEvent(new CustomEvent('marginmd-source-ask', { detail: question }));
    document.removeEventListener('marginmd-source-answer', listen);
    return Array.isArray(answer) ? answer : null;
  }

  /** Presses a Copy button and takes its text, without touching the PC's clipboard. */
  async function pressCopy(button) {
    // Without pageSource.js this would overwrite what the owner has copied.
    if (!button || !askPage('copy-start')) return '';
    try {
      button.click();
      for (let i = 0; i < 20; i++) {
        await sleep(50);
        const texts = askPage('copy-read') || [];
        if (texts.length) return texts.sort((a, b) => b.length - a.length)[0];
      }
      return '';
    } finally {
      askPage('copy-end');
    }
  }

  const MERMAID_START = /^\s*(?:%%\{[^\n]*\n\s*)?(?:flowchart|graph (?:TB|TD|BT|RL|LR)|mindmap|timeline|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|gantt|pie|quadrantChart|journey|gitGraph|xychart-beta|sankey-beta|block-beta)\b/;
  const languageOf = (code, given = '') => (MERMAID_START.test(code) ? 'mermaid'
    : /^\s*<svg[\s>][\s\S]*<\/svg>\s*$/i.test(code) ? 'svg' : given.toLowerCase());

  /** Splits Markdown into blocks: code with its language, or the lines between two empty lines. */
  function markdownBlocks(markdown) {
    const blocks = [];
    let text = [];
    let fence = null;
    const flush = () => {
      if (text.some((line) => line.trim())) blocks.push({ raw: text.join('\n') });
      text = [];
    };
    for (const line of markdown.split('\n')) {
      if (fence) {
        fence.lines.push(line);
        if (new RegExp(`^\\s*${fence.mark[0]}{${fence.mark.length},}\\s*$`).test(line)) {
          const code = fence.lines.slice(1, -1).map((row) =>
            row.slice(0, fence.indent).trim() ? row : row.slice(fence.indent)).join('\n');
          blocks.push({ raw: fence.lines.join('\n'), code, lang: languageOf(code, fence.lang) });
          fence = null;
        }
        continue;
      }
      const open = line.match(/^(\s*(?:[-*+]\s+|\d+[.)]\s+)?)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/);
      if (open) {
        flush();
        fence = { indent: open[1].length, mark: open[2], lang: open[3], lines: [line] };
      } else if (line.trim()) text.push(line);
      else flush();
    }
    if (fence) text = fence.lines;
    flush();
    return blocks;
  }

  /** Gemini's private marks for citations and pictures are not part of the answer. */
  function cleanSource(raw) {
    let text = raw.replace(/\r\n/g, '\n')
      .replace(/\[cite_start\]|\[cite_end\]|\[cite:[^\]]*\]/g, '')
      .replace(/^.*https?:\/\/googleusercontent\.com\/\S*.*$/gm, '');
    if (!/^\s*(?:`{3}|~{3})/m.test(text)) {
      // The Copy button can leave out the marks around code.
      text = text.replace(/<svg[\s>][\s\S]*?<\/svg>/gi, (svg) => `\n\n\`\`\`svg\n${svg}\n\`\`\`\n\n`);
      if (!text.includes('```svg')) {
        text = text.split(/\n{2,}/).map((part) =>
          (MERMAID_START.test(part) ? `\`\`\`mermaid\n${part}\n\`\`\`` : part)).join('\n\n');
      }
    }
    return text.trim();
  }

  /** The original text that belongs to the answer on the page, or nothing if none matches. */
  function matchingSource(texts, shown) {
    const lines = shown.split('\n').map(plainOf).filter((line) => line.length > 3 && !/^(?:mermaid|svg)$/.test(line));
    const total = lines.reduce((sum, line) => sum + line.length, 0);
    let best = { score: 0, text: '' };
    for (const raw of texts) {
      const text = cleanSource(raw);
      const all = plainOf(text);
      const score = total
        ? lines.reduce((sum, line) => sum + (all.includes(line.replace(/^\d{1,2}(?=\p{L})/u, '')) ? line.length : 0), 0) / total
        : 0;
      if (score > best.score + 0.001 || (score >= best.score - 0.001 && score > 0 && text.length > best.text.length)) {
        best = { score, text };
      }
    }
    return best.score >= 0.6 ? best.text : '';
  }

  function copyAnswerButton(turnRoot) {
    const marked = turnRoot.querySelector('[data-testid="response-copy-button"]');
    if (marked) return marked.getAttribute('aria-haspopup') ? null : marked;
    const parent = turnRoot.parentElement;
    const scope = parent && parent.querySelectorAll(MODEL_TURN).length === 1 ? parent : turnRoot;
    return Array.from(scope.querySelectorAll('button')).find((button) => !button.closest(INSIDE_ANSWER) &&
      isElementVisible(button) && isControl(button, /^copy(?: response| answer)?$/i));
  }

  async function originalAnswer(turnRoot, shown) {
    const cards = turnElements(turnRoot).some((el) => CARD_KINDS.some((kind) => kind.isHeader(el)));
    const fromPage = matchingSource(askPage('requests') || [], shown);
    if (fromPage && (!cards || /^\s*(?:`{3}|~{3})/m.test(fromPage))) return fromPage;
    // Only a card is all there is on the page: there are no words to compare, but this button belongs to this answer.
    const copied = cleanSource(await pressCopy(copyAnswerButton(turnRoot)));
    if (!copied) return fromPage;
    const onlyCard = !shown.split('\n').map(plainOf).some((line) => line.length > 3 && !/^(?:mermaid|svg)$/.test(line));
    return onlyCard ? copied : matchingSource([copied], shown) || fromPage;
  }

  /** Puts everything the original has and the page did not show in its place: code, tables, lines. */
  function fillFromSource(markdown, source) {
    if (!source) return markdown;
    const blocks = markdownBlocks(markdown);
    const texts = blocks.map((block) => plainOf((block.code ?? block.raw).replace(/\]\(https?:[^)\s]*\)/g, ' ')));
    const words = (text) => text.replace(/<[^>\n]{1,40}>/g, ' ').replace(/\]\([^)\n]*\)/g, ' ').normalize('NFKD').toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || [];
    const trios = (list) => list.slice(0, -2).map((_, i) => list.slice(i, i + 3).join(''));
    const added = blocks.map(() => []);
    const first = [];
    const everything = texts.join('');
    let at = -1;
    const find = (plain) => {
      for (let i = Math.max(0, at); i < texts.length; i++) if (texts[i].includes(plain)) return i;
      return texts.findIndex((text) => text.includes(plain));
    };
    const add = (text) => (at < 0 ? first : added[at]).push(text);
    for (const block of markdownBlocks(source)) {
      if (block.code !== undefined) {
        const plain = plainOf(block.code);
        if (!plain) continue;
        const found = find(plain);
        if (found >= 0) { at = Math.max(at, found); continue; }
        // Part of the code may be shown, because long code is only drawn where it is visible.
        const part = texts.findIndex((text, i) => blocks[i].code !== undefined && text.length > 20 && plain.includes(text));
        const mark = block.code.includes('```') ? '````' : '```';
        const whole = `${mark}${block.lang}\n${block.code}\n${mark}`;
        if (part >= 0) {
          blocks[part].raw = whole;
          texts[part] = plain;
          at = Math.max(at, part);
        } else add(whole);
        continue;
      }
      const missing = [];
      const lines = block.raw.split('\n');
      for (const line of lines) {
        const list = words(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''));
        const plain = list.join('');
        if (!plain) continue;
        const found = find(plain);
        if (found >= 0) { at = Math.max(at, found); continue; }
        // The same line can differ a little, such as in a formula. Only a line that is really absent is added.
        const parts = list.length > 3 ? trios(list) : list;
        const known = parts.filter((part) => everything.includes(part)).length / parts.length;
        if (known < 0.6) missing.push(line);
      }
      if (!missing.length) continue;
      // A table is only a table with its heading and the line below it.
      const isTable = lines.length > 1 && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[1]) && lines[0].includes('|');
      add(isTable ? block.raw : missing.join('\n'));
    }
    if (!first.length && added.every((list) => !list.length) &&
        blocks.every((block, i) => texts[i] === plainOf((block.code ?? block.raw).replace(/\]\(https?:[^)\s]*\)/g, ' '))) &&
        blocks.every((block) => markdown.includes(block.raw))) return markdown;
    return [...first, ...blocks.flatMap((block, i) => [block.raw, ...added[i]])].join('\n\n');
  }

  /** True while an element holds nothing to read but the title of a card. */
  function onlyTitle(card) {
    const words = turnElements(card).filter((el) => !el.closest(CONTROL) && !el.closest('[aria-hidden="true"], svg, mat-icon'))
      .flatMap((el) => Array.from(el.childNodes)).filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => plainOf(node.textContent || '')).join('');
    return /^(?:mermaid|svg)?$/.test(words);
  }

  /**
   * Finds Gemini's Mermaid and SVG cards and their code: on the page, in the original answer, behind the
   * Code tab, or behind the card's own Copy button. A card without code is listed in `unread`.
   */
  async function readDiagramCards(wrapper, elements, original, seenSvg = []) {
    const cards = new Map();
    const unread = [];
    const parentOf = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host;
    const boundary = (el) => !el || el === wrapper || el.matches('.markdown, .markdown-main-panel, message-content');
    const originals = markdownBlocks(original).filter((block) => block.code !== undefined);
    for (const { lang, isHeader, read } of CARD_KINDS) {
      const waiting = [...originals.filter((block) => (lang === 'tree'
        ? !/^(?:mermaid|svg)$/.test(block.lang) : block.lang === lang)).map((block) => block.code),
        ...(lang === 'svg' ? seenSvg : [])];
      // Code that can be read elsewhere on the page belongs to that place, not to a card without code.
      const label = (card, code) => (lang !== 'tree' ? lang
        : originals.find((block) => block.code === code)?.lang ??
          (card.querySelector('[data-testid="code-block-header-label"]')?.textContent || '').trim().toLowerCase());
      const readable = elements.filter((el) => el.matches('pre, code, .cm-content, .view-lines, textarea'))
        .map((el) => plainOf(el.value || el.textContent || '')).filter((text) => text.length > 20);
      const hidden = () => waiting.findIndex((code) => {
        const plain = plainOf(code);
        return !readable.some((text) => plain.includes(text) || text.includes(plain));
      });
      const known = (code) => {
        const plain = plainOf(code);
        const i = waiting.findIndex((other) => plainOf(other).includes(plain));
        // The original is complete. The page may hold only the lines that are in view.
        return i < 0 ? code : waiting.splice(i, 1)[0];
      };
      for (const header of elements.filter(isHeader)) {
        const chain = [];
        for (let card = header; !boundary(card); card = parentOf(card)) chain.push(card);
        if (chain.some((card) => cards.has(card)) || [...cards.keys()].some((card) => card.contains(header))) continue;
        // Use the smallest ancestor containing the widget, never a surrounding
        // prose container that happens to mention Mermaid or SVG.
        const shown = chain.find((card) => read(turnElements(card)));
        if (shown) {
          const source = known(read(turnElements(shown)));
          cards.set(shown, { lang: label(shown, source), source });
          continue;
        }
        if (header.matches('strong, b, em, i, a, code, li, td, th, h1, h2, h3, h4, h5, h6')) continue;
        const next = hidden();
        if (next >= 0) {
          const source = waiting.splice(next, 1)[0];
          // The card's own picture or frame belongs to it, so it must not arrive a second time.
          const whole = chain.filter((card) => card === header || onlyTitle(card)).at(-1);
          cards.set(whole, { lang: label(whole, source), source });
          continue;
        }
        const outer = chain.at(-1) || header;
        const parts = turnElements(outer);
        let source = '';
        const code = parts.find((el) => isControl(el, CODE_TAB));
        const diagram = parts.find((el) => isControl(el, PICTURE_TAB));
        if (code && (diagram || lang !== 'mermaid')) {
          try {
            code.click();
            for (let i = 0; i < 12 && !source; i++) {
              await sleep(50);
              source = read(turnElements(outer));
            }
          } catch {
            // The widget may have been replaced while switching tabs.
          } finally {
            const back = turnElements(outer).find((el) => isControl(el, PICTURE_TAB)) || diagram;
            if (back?.isConnected) back.click();
          }
        }
        if (!source) {
          const text = await pressCopy(parts.find((el) => isControl(el, /^copy(?: code| diagram| svg)?$/i)));
          const block = markdownBlocks(cleanSource(text)).find((part) => part.lang === lang);
          source = block?.code || (lang === 'tree' ? text.trim() : '');
        }
        if (source) {
          const whole = chain.filter((card) => card === header || onlyTitle(card)).at(-1);
          cards.set(whole, { lang: label(whole, source), source });
          continue;
        }
        if (lang === 'tree') continue;
        const names = parts.filter((el) => el.matches(CONTROL)).map(controlLabel).filter(Boolean);
        if (names.length || outer.localName.includes('-') || lang === 'mermaid') {
          unread.push(`${lang}, ${outer.localName}: ${[...new Set(names)].slice(0, 6).join(', ').slice(0, 120) || 'no buttons'}`);
        }
      }
    }
    return { cards, unread };
  }

  function sourceLinks(elements) {
    const links = new Map();
    for (const el of elements) {
      if (!el.matches('a[href]')) continue;
      try {
        const url = new URL(el.getAttribute('href'), el.baseURI);
        if (!/^https?:$/.test(url.protocol) || el.getAttribute('href').startsWith('#')) continue;
        const label = (el.getAttribute('title') || el.textContent || el.getAttribute('aria-label') || '')
          .replace(/[[\]\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
        const title = !label || /^\d+$/.test(label) ? url.hostname : label;
        if (!links.has(url.href) || links.get(url.href) === url.hostname) links.set(url.href, title);
      } catch { /* Malformed citation. */ }
    }
    return links;
  }

  async function collectSources(elements) {
    const anchors = new Set();
    // Links in the answer's own sentences stay there, even if they are also listed as sources.
    const chipLinks = new Set();
    const add = (root) => {
      for (const el of turnElements(root)) if (el.matches('a[href]')) anchors.add(el);
    };
    for (const el of elements) {
      if (isSourceChip(el)) {
        const link = el.closest('a[href]');
        if (link) {
          anchors.add(link);
          chipLinks.add(link);
        } else add(el);
      }
      if (!el.matches(CONTROL) || !/^(?:show |view |all )?(?:\d+ )?sources\b/i.test(controlLabel(el))) continue;
      const id = el.getAttribute('aria-controls');
      const controlled = () => id && (el.getRootNode().getElementById(id) || document.getElementById(id));
      const panel = () => controlled() || el.closest('details') || el.parentElement;
      const implicitToggle = !el.hasAttribute('aria-expanded') && el.matches('button, [role="button"]') &&
        !el.closest('a[href]') && (!controlled() || controlled().hidden);
      const collapsed = el.getAttribute('aria-expanded') === 'false' ||
        (el.localName === 'summary' && !el.parentElement.open);
      const read = () => {
        const root = panel();
        if (root && !root.matches('model-response, message-content, .markdown')) add(root);
      };
      const before = anchors.size;
      read();
      if (el.matches('a') || (!collapsed && (!implicitToggle || anchors.size > before))) continue;
      try {
        el.click();
        for (let i = 0; i < 6; i++) {
          await sleep(60);
          const count = anchors.size;
          read();
          if (anchors.size > count) break;
        }
      } finally {
        if (el.getAttribute('aria-expanded') === 'true' || el.closest('details[open]') ||
            (implicitToggle && el.isConnected && anchors.size > before)) el.click();
      }
    }
    const dropped = new Set([...anchors].filter((link) => chipLinks.has(link) ||
      !link.closest('p, li, td, th, h1, h2, h3, h4, h5, h6')));
    return { sources: sourceLinks(anchors), anchors: dropped };
  }

  function resolveTurnRoot(wrapper) {
    if (!wrapper || wrapper.nodeType !== Node.ELEMENT_NODE) return wrapper;
    const turnContainer = wrapper.closest(
      'response-container, .response-container, article[data-turn="model"], [data-message-author-role="model"], .model-response-container'
    );
    if (turnContainer && turnContainer !== wrapper) {
      // Never expand into an ancestor that wraps multiple turns on reused sessions.
      const modelResponses = turnContainer.querySelectorAll(MODEL_TURN);
      if (modelResponses.length <= 1) {
        return turnContainer;
      }
    }
    return wrapper;
  }

  function hasFencedVisualCode(markdown) {
    return /```(?:mermaid|svg)\b/i.test(String(markdown || ''));
  }

  function isImageExpectedText(markdown) {
    const raw = String(markdown || '');
    if (!raw || raw.includes('__MARGINMD_IMG_') || hasFencedVisualCode(raw)) return false;
    const clean = raw
      .replace(/[*_`~#>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean || clean.length > 480) return false;
    return IMAGE_READY_TEXT_REGEX.test(clean);
  }

  const CODE_CARD = 'code-block, .code-block, [data-testid$="-code-block"], [data-testid="code-block-header-shell"], [data-testid="json-yaml-tree-view"]';
  const CANVAS_CHIP = 'immersive-entry-chip, artifact-entry-chip, deep-research-entry-chip-content, [data-test-id="immersive-entry-chip"], [data-testid="artifact-entry-chip"]';
  const CANVAS_PANEL = 'immersive-panel, deep-research-immersive-panel, code-immersive-panel, [data-test-id="immersive-panel"], [data-testid="immersive-panel"]';

  async function until(find, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
      const found = find();
      if (found) return found;
    }
    return find();
  }

  /** Opens "Show more" and folded sections, because their words may not be on the page until then. */
  async function openFolded(turnRoot, folded) {
    const usable = (el) => !inThoughts(el) && !isSourceChip(el) && !el.closest(`${SOURCES}, ${CODE_CARD}, message-actions, [role="toolbar"], [role="menu"], [role="tree"], [role="treegrid"], a`);
    for (const details of turnRoot.querySelectorAll('details:not([open])')) {
      if (!inThoughts(details)) details.open = true;
    }
    const opened = [];
    for (const button of turnElements(turnRoot).filter((el) => el.matches(CONTROL))) {
      if (!button.isConnected || !usable(button) || /^(?:true|menu|listbox|dialog)$/.test(button.getAttribute('aria-haspopup') || '')) continue;
      const label = controlLabel(button);
      if (/\b(?:thinking|sources?|menu|options|settings|feedback|share|export|full ?screen)\b/i.test(label) && label.length < 40) continue;
      const more = /^(?:show|see|view|read) (?:more|all|full)\b/i.test(label) && !button.closest('a');
      if (button.getAttribute('aria-expanded') !== 'false' && !more) continue;
      if (opened.length >= 40) break;
      try { button.click(); } catch { continue; }
      await sleep(120);
      const panel = document.getElementById(button.getAttribute('aria-controls') || '');
      opened.push({ button, more, text: panel && !inThoughts(panel) ? extractResponseMarkdown(panel).markdown : '' });
    }
    if (opened.length) await sleep(250);
    // The title of a section is a button, and buttons are otherwise left out.
    for (const button of turnElements(turnRoot).filter((el) => el.matches('button, [role="button"]') && el.hasAttribute('aria-expanded'))) {
      if (!usable(button) || button.closest('p, li, td, th, h1, h2, h3, h4, h5, h6') || /^(?:true|menu|listbox|dialog)$/.test(button.getAttribute('aria-haspopup') || '')) continue;
      const title = extractVisibleTextWithoutIcons(button).replace(/\s+/g, ' ').trim();
      if (/\p{L}{2}/u.test(title) && !/^(?:copy|share|export|show|hide|view|see|more|less|sources?|expand|collapse|open|close)\b/i.test(title)) {
        folded.set(button, `**${escapeText(title)}**`);
      }
    }
    // In some lists, opening one section closes the one before it.
    for (const { button, more, text } of opened) {
      const panel = document.getElementById(button.getAttribute('aria-controls') || '');
      if (!more && text && button.isConnected && button.getAttribute('aria-expanded') === 'false' && !panel?.textContent.trim()) {
        folded.set(panel || button, panel ? text : `${escapeText(controlLabel(button))}\n\n${text}`);
      }
    }
  }

  /** Reads every tab of a set of tabs, since only the chosen one is on the page. */
  async function readTabs(turnRoot, folded) {
    for (const list of turnElements(turnRoot).filter((el) => el.matches('[role="tablist"]'))) {
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      if (list.closest(CODE_CARD) || tabs.length < 2 || tabs.length > 12 ||
          tabs.some((tab) => isControl(tab, CODE_TAB) || isControl(tab, PICTURE_TAB))) continue;
      const chosen = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
      const panelOf = (tab) => {
        const named = document.getElementById(tab.getAttribute('aria-controls') || '');
        if (named) return named;
        for (let box = list.parentElement; box && turnRoot.contains(box); box = box.parentElement) {
          const panel = Array.from(box.querySelectorAll('[role="tabpanel"]')).find(isElementVisible);
          if (panel) return panel;
        }
        return null;
      };
      const parts = [];
      const panels = new Set();
      for (const tab of tabs) {
        tab.click();
        await until(() => tab.getAttribute('aria-selected') === 'true', 500);
        await sleep(100);
        const panel = panelOf(tab);
        if (!panel) continue;
        panels.add(panel);
        const body = extractResponseMarkdown(panel, { visuals: undefined }).markdown;
        const pictures = Array.from(panel.querySelectorAll('img')).filter((img) => tab !== chosen && isMeaningfulContentImage(img, rasterSources(img)[0]))
          .map((img) => rasterSources(img).find((src) => src.startsWith('https:'))).filter(Boolean)
          .map((src) => `![Picture](${src.replace(/\(/g, '%28').replace(/\)/g, '%29')})`);
        parts.push({ tab, panel, text: [`**${escapeText(extractVisibleTextWithoutIcons(tab) || controlLabel(tab))}**`, body, ...pictures].filter(Boolean).join('\n\n') });
      }
      if (chosen) {
        chosen.click();
        await sleep(120);
      }
      if (!parts.length) continue;
      // The chosen tab is read from the page itself, so that its pictures and diagrams come along.
      const at = parts.findIndex((part) => part.tab === chosen);
      const title = (part) => part.text.split('\n\n')[0];
      folded.set(list, at < 0 ? parts.map((part) => part.text).join('\n\n')
        : [...parts.slice(0, at).map((part) => part.text), title(parts[at])].join('\n\n'));
      const shown = at < 0 ? null : panelOf(chosen);
      for (const panel of panels) if (panel !== shown) folded.set(panel, '');
      if (shown && at < parts.length - 1) folded.after.set(shown, parts.slice(at + 1).map((part) => part.text).join('\n\n'));
    }
  }

  /** A Canvas document lies beside the chat, which shows only its title. */
  async function readCanvases(turnRoot, folded) {
    const chips = turnElements(turnRoot).filter((el) => el.matches(CANVAS_CHIP) && !el.parentElement?.closest(CANVAS_CHIP));
    for (const chip of chips.slice(0, 6)) {
      const title = extractVisibleTextWithoutIcons(chip).replace(/\s+/g, ' ').trim().slice(0, 160);
      const before = Array.from(document.querySelectorAll(CANVAS_PANEL)).filter(isElementVisible).map((el) => plainOf(el.textContent)).join('');
      const alone = chips.length === 1 && before.length > 80;
      if (!alone) (chip.querySelector('button, [role="button"], [tabindex="0"]') || chip.firstElementChild || chip).click();
      const bodyOf = (panel) => {
        const parts = Array.from(panel.querySelectorAll('.markdown, .ProseMirror, [contenteditable="true"], #extended-response-markdown-content, .view-lines, .cm-content, pre'))
          .filter((el) => !inThoughts(el) && el.textContent.trim());
        return parts.filter((el) => !parts.some((other) => other !== el && other.contains(el)))
          .sort((a, b) => b.textContent.length - a.textContent.length)[0];
      };
      const find = () => {
        const panel = Array.from(document.querySelectorAll(CANVAS_PANEL)).filter(isElementVisible).at(-1);
        const body = panel && bodyOf(panel);
        return body && (alone || plainOf(panel.textContent) !== before) ? body : null;
      };
      const body = await until(find, 4000);
      let text = '';
      if (body) {
        await sleep(300);
        const isCode = body.matches('.view-lines, .cm-content, pre');
        const shown = isCode ? Array.from(body.children).map((line) => line.textContent.replace(/\u00a0/g, ' ')).join('\n') || body.textContent
          : extractResponseMarkdown(body).markdown;
        // An editor holds only the lines in view. The page's own data has the whole document.
        const whole = matchingSource(askPage('requests') || [], shown);
        text = isCode ? `\`\`\`\`\n${(whole || shown).trim()}\n\`\`\`\`` : fillFromSource(shown, whole);
      }
      folded.set(chip, text ? `### ${escapeText(title)}\n\n${text}`
        : `**${escapeText(title)}**\n\n[Relay: Gemini wrote this part in its Canvas, and it could not be read there. It is still in the Gemini tab.]`);
    }
  }

  /** Interactive pages lie in frames of Google's own, which only the background script can look into. */
  async function readFrames(turnRoot, folded) {
    const frames = turnElements(turnRoot).filter((el) => el.localName === 'iframe' && isMeaningfulVisualCard(el) &&
      !el.closest(CODE_CARD) && !mediaNote(el));
    if (!frames.length) return;
    const reply = await chrome.runtime.sendMessage({ type: 'READ_FRAMES' });
    const parts = (reply?.frames || []).filter((part) => part.text || part.pictures.length);
    for (const frame of frames) {
      const own = parts.filter((part) => frames.length === 1 ||
        (Math.abs(part.width - frame.clientWidth) <= 20 && Math.abs(part.height - frame.clientHeight) <= 20));
      if (!own.length) continue;
      own.forEach((part) => parts.splice(parts.indexOf(part), 1));
      folded.frames.set(frame, {
        pictures: own.flatMap((part) => part.pictures),
        text: own.map((part) => part.text).filter(Boolean).join('\n'),
      });
    }
  }

  async function extractFinalTurn(wrapper, selectors, jobId) {
    const turnRoot = resolveTurnRoot(wrapper);
    const folded = new Map();
    folded.frames = new Map();
    folded.after = new Map();
    for (const step of [openFolded, readTabs, readCanvases, readFrames]) {
      try {
        await step(turnRoot, folded);
      } catch (err) {
        console.warn('[MarginMD Relay] A folded part could not be opened:', err);
      }
    }
    const elements = turnElements(turnRoot);
    rememberSvg(jobId, elements);
    const shown = resolveAnswerBodies(wrapper, selectors)
      .map((body) => extractResponseMarkdown(body).markdown).join('\n\n');
    const original = await originalAnswer(turnRoot, shown);
    const { cards: diagrams, unread } = await readDiagramCards(turnRoot, elements, original, svgSeenByJobId.get(jobId));
    const { sources, anchors } = await collectSources(elements);
    const { visuals } = inspectTurnImages(turnRoot, diagrams);
    const result = extractResponseMarkdown(turnRoot, {
      visuals, diagrams, anchors, folded, answerBodies: resolveAnswerBodies(wrapper, selectors),
    });
    result.markdown = fillFromSource(result.markdown, original);
    const bodies = resolveAnswerBodies(wrapper, selectors);
    const missing = missingText(bodies, result.markdown, { diagrams, anchors, visuals, folded });
    if (missing.length) {
      console.warn('[MarginMD Relay] Text missing from the transferred answer:', missing);
      result.markdown += `\n\n[Relay check: Gemini's page also shows this text, which could not be put in its place: “${escapeText(missing.join(' … '))}”]`;
    }
    result.unreadCards = result.images.length ? [] : unread.map((card) => `${card}; ${
      original ? 'original found' : askPage('requests') ? 'original not matched' : 'page script missing, refresh the Gemini tab'}`);
    if (sources.size) {
      const lines = Array.from(sources, ([url, title]) =>
        `- [${title}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`);
      result.markdown = [result.markdown, '### Sources', lines.join('\n')].filter(Boolean).join('\n\n');
    }
    return result;
  }

  function rasterSources(img) {
    const candidates = [];
    for (const value of [img.getAttribute('srcset'), img.getAttribute('data-srcset')]) {
      if (!value) continue;
      for (const match of value.matchAll(/(?:^|,\s*)([^\s,]+)\s+([\d.]+)([wx])/gi)) {
        candidates.push({ url: match[1], width: Number(match[2]) * (match[3] === 'x' ? img.width || 1 : 1) });
      }
    }
    const urls = candidates.sort((a, b) => b.width - a.width).map((c) => c.url);
    urls.push(img.getAttribute('data-src'));
    if (!urls.some(Boolean) || !img.complete || !img.naturalWidth || img.naturalWidth >= 64 || img.naturalHeight >= 64) {
      urls.push(img.currentSrc, img.getAttribute('src'));
    }
    const result = new Set();
    for (const raw of urls) {
      if (!raw?.trim()) continue;
      try {
        const url = new URL(raw, img.baseURI);
        if (!/^(https:|blob:|data:)$/.test(url.protocol)) continue;
        if (url.protocol === 'data:' && !/^data:image\//i.test(raw)) continue;
        if (url.protocol === 'https:') {
          if (url.username || url.password) continue;
          url.hash = '';
        }
        result.add(url.href);
      } catch { /* Try the next source. */ }
    }
    return [...result];
  }

  function isResponseElementImagePlaceholder(el) {
    if (el.localName !== 'response-element') return false;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (el.querySelector('generated-image, single-image, img, canvas, mat-spinner, mat-progress-spinner, mat-progress-bar, [role="progressbar"], [class*="shimmer"], [class*="skeleton"]')) {
      return true;
    }
    return text.length === 0 && el.getBoundingClientRect().height >= 80;
  }

  /** A picture that the page paints as the background of an empty box. */
  function backgroundPicture(el) {
    if (el.childElementCount > 3 || el.textContent.trim() || el.matches('button, [role="button"]') || isBranding(el)) return '';
    const rect = el.getBoundingClientRect();
    if (rect.width < MIN_GENERATED_IMAGE_WIDTH || rect.height < 80 || !isElementVisible(el)) return '';
    const url = /url\("?((?:https|blob|data:image)[^")]+)"?\)/.exec(getComputedStyle(el).backgroundImage)?.[1] || '';
    return /gstatic\.com\/(?:lamda|images\/branding)/.test(url) ? '' : url;
  }

  function inspectTurnImages(wrapper, diagrams) {
    const turnRoot = resolveTurnRoot(wrapper);
    const visuals = new Map();
    let hasPendingImages = false;
    let hasLoadedImages = false;
    let hasReadyImages = false;
    let hasImagePlaceholder = false;
    let hasEmptyPlaceholder = false;
    let hasVisibleLoader = false;
    let diagramCount = 0;

    function visit(el) {
      if (el.nodeType !== Node.ELEMENT_NODE || el.matches(VISUAL_EXCLUDE_ANCESTORS) || isThought(el)) return;
      if (diagrams?.has(el)) {
        diagramCount++;
        hasReadyImages = true;
        return;
      }
      if (mermaidHeader(el) || svgHeader(el)) {
        hasLoadedImages = true;
        hasReadyImages = true;
      }
      const tag = el.localName;
      if (tag === 'script' || tag === 'style' || tag === 'noscript') return;
      if ((el.shadowRoot || tag === 'iframe') && getComputedStyle(el).display === 'none') return;
      const before = visuals.size + diagramCount;
      let kind;
      let sources;
      if (tag === 'img') {
        sources = rasterSources(el);
        if (!isMeaningfulContentImage(el, sources[0])) return;
        if (!el.complete) {
          hasPendingImages = true;
          hasImagePlaceholder = true;
          if (el.loading === 'lazy') el.loading = 'eager';
        } else if (el.naturalWidth >= MIN_GENERATED_IMAGE_WIDTH) {
          hasLoadedImages = true;
          hasReadyImages = true;
        } else if (el.naturalWidth > 0) {
          // Small loaded image (64..119px): keep as visual if meaningful, but do not treat as full generated image yet
          hasLoadedImages = true;
        } else {
          hasPendingImages = true;
          hasImagePlaceholder = true;
        }
        kind = 'img';
      } else if (tag === 'svg' || tag === 'canvas') {
        const rect = el.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 80 || !isElementVisible(el) ||
            el.closest('button, [role="button"]') || isBranding(el)) return;
        kind = tag;
        if (tag === 'svg' || (rect.width >= MIN_GENERATED_IMAGE_WIDTH && rect.height >= 80)) {
          hasReadyImages = true;
        }
      } else {
        if (el.matches(IMAGE_PLACEHOLDER_SELECTOR) || isResponseElementImagePlaceholder(el)) {
          hasImagePlaceholder = true;
        }
        for (const child of composedChildren(el)) visit(child);
        if (before !== visuals.size + diagramCount) return;
        if (el.matches(IMAGE_PLACEHOLDER_SELECTOR) || isResponseElementImagePlaceholder(el)) {
          hasEmptyPlaceholder = true;
          hasVisibleLoader ||= el.matches(IMAGE_LOADER_SELECTOR) && isElementVisible(el);
        }
        const background = backgroundPicture(el);
        if (background) {
          kind = 'img';
          sources = [background];
          hasReadyImages = true;
        } else {
          if (!el.matches(VISUAL_CARD_SELECTOR) || !isMeaningfulVisualCard(el)) return;
          // Words can be transferred as words. Only what has none needs a picture.
          if (!el.matches(FRAME) && el.textContent.trim()) return;
          kind = el.localName === 'video' ? 'video' : 'card';
        }
      }
      if (kind !== 'img') hasLoadedImages = true;
      const label = el.getAttribute('alt') || el.getAttribute('aria-label') ||
        el.getAttribute('title') || el.closest('figure')?.querySelector('figcaption')?.textContent;
      const alt = (label || '').replace(/[\r\n[\]\\|]+/g, ' ').trim().slice(0, 160) || 'Gemini visual';
      visuals.set(el, { el, kind, sources, src: sources?.[0] || '', alt });
    }
    visit(turnRoot);
    // Beside a finished picture, an empty box is usually its toolbar, not a second picture.
    if (hasVisibleLoader || ((hasEmptyPlaceholder || hasImagePlaceholder) && !hasReadyImages)) {
      hasPendingImages = true;
    }
    return {
      visuals,
      hasPendingImages,
      hasLoadedImages,
      hasReadyImages,
      hasImagePlaceholder,
      hasVisuals: hasPendingImages || hasLoadedImages || hasReadyImages || visuals.size > 0,
    };
  }

  async function waitForTurnImageReady(wrapper, maxWaitMs = 20_000) {
    const turnRoot = resolveTurnRoot(wrapper);
    const startedAt = Date.now();
    const budget = Math.max(0, Math.min(20_000, Number(maxWaitMs) || 20_000));
    const initial = inspectTurnImages(turnRoot);
    if (initial.hasReadyImages || budget === 0) {
      return { found: initial.hasReadyImages, waitedMs: 0, reason: initial.hasReadyImages ? 'already_ready' : 'no_budget' };
    }

    return new Promise((resolve) => {
      let settled = false;
      const observers = new Set();
      const observedRoots = new WeakSet();
      let intervalId = null;
      let timeoutId = null;

      const finish = async (found, reason) => {
        if (settled) return;
        settled = true;
        if (intervalId) clearInterval(intervalId);
        if (timeoutId) clearTimeout(timeoutId);
        for (const obs of observers) {
          try { obs.disconnect(); } catch { /* ignore */ }
        }
        observers.clear();

        if (found) {
          // Ensure decoded pixels are ready on any newly mounted <img>
          const latest = inspectTurnImages(turnRoot);
          const decodePromises = [];
          for (const entry of latest.visuals.values()) {
            if (entry.kind === 'img' && entry.el && typeof entry.el.decode === 'function') {
              decodePromises.push(entry.el.decode().catch(() => {}));
            }
          }
          if (decodePromises.length > 0) {
            await Promise.race([Promise.all(decodePromises), sleep(1200)]);
          }
        }
        resolve({ found, waitedMs: Date.now() - startedAt, reason });
      };

      const attachObservers = (root) => {
        if (!root || observedRoots.has(root)) return;
        observedRoots.add(root);
        try {
          const obs = new MutationObserver(() => {
            checkNow();
          });
          obs.observe(root, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['src', 'srcset', 'data-src', 'class', 'style'],
          });
          observers.add(obs);
        } catch {
          // Ignore observer error on detached roots
        }
        try {
          for (const el of turnElements(root)) {
            if (el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
              attachObservers(el.shadowRoot);
            }
          }
        } catch {
          // Ignore traversal error
        }
      };

      const checkNow = () => {
        if (settled) return;
        if (!turnRoot.isConnected) {
          void finish(false, 'Turn DOM node disconnected while waiting for image');
          return;
        }
        attachObservers(turnRoot);
        const state = inspectTurnImages(turnRoot);
        if (state.hasReadyImages) {
          void finish(true, 'rendered_and_decoded');
        }
      };

      attachObservers(turnRoot);
      intervalId = setInterval(checkNow, 300);
      timeoutId = setTimeout(() => {
        void finish(false, `No rendered image (>=${MIN_GENERATED_IMAGE_WIDTH}px) appeared within ${Math.round(budget / 1000)}s`);
      }, budget);
      checkNow();
    });
  }

  function detectGeminiRuntimeError(responseText = '') {
    const reply = String(responseText || '').replace(/\s+/g, ' ').trim();
    const isFailure = (txt) => GEMINI_ERROR_TEXT_REGEX.test(txt) && !/limit|quota/i.test(txt);
    if (reply.length < 200 && isFailure(reply)) {
      return { errorCode: 'GEMINI_ERROR', errorDetail: reply };
    }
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
        // An old banner must not discard a real answer.
        if (!reply && isFailure(txt)) {
          return { errorCode: 'GEMINI_ERROR', errorDetail: txt.slice(0, 220) };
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

    // Gemini's newer box keeps its own copy of the text, so its content may only be changed through events.
    if (composer.dataset.lexicalEditor) {
      const selectAll = () => {
        composer.focus();
        document.getSelection()?.selectAllChildren(composer);
      };
      selectAll();
      await sleep(60);
      const dt = new DataTransfer();
      dt.setData('text/plain', cleanPrompt);
      composer.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      await sleep(180);
      const pasted = verifyInjectedPrompt(composer, cleanPrompt);
      if (pasted.ok) return { ...pasted, stage: 'editor_paste' };
      selectAll();
      await sleep(60);
      document.execCommand('insertText', false, cleanPrompt);
      await sleep(180);
      return { ...verifyInjectedPrompt(composer, cleanPrompt), stage: 'editor_insert' };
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

    // KaTeX emits both MathML and a styled HTML copy. Read the source once
    // at the outermost formula before recursing into either representation.
    let tex =
      el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() ||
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
    if (!cleaned) {
      // No source: write the formula as text instead of losing it.
      const plain = mathText(tag === 'math' ? el : el.querySelector('math') || el).replace(/\s+/g, ' ').trim();
      return plain ? { plain } : null;
    }

    return { tex: cleaned, isDisplay };
  }

  const SUPERSCRIPT = Object.fromEntries([...'0123456789+-−=()abcdefghijklmnoprstuvwxyz']
    .map((char, i) => [char, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ'][i]]));
  const SUBSCRIPT = Object.fromEntries([...'0123456789+-−=()']
    .map((char, i) => [char, [...'₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎'][i]]));

  /** 10<sup>9</sup> must never become 109. */
  function raised(text) {
    const value = text.replace(/\s+/g, ' ').trim();
    if (!value) return '';
    return [...value].every((char) => SUPERSCRIPT[char])
      ? [...value].map((char) => SUPERSCRIPT[char]).join('')
      : `^${value.length > 1 ? `(${value})` : value}`;
  }

  function lowered(text) {
    return [...text.replace(/\s+/g, ' ').trim()].map((char) => SUBSCRIPT[char] || char).join('');
  }

  /** A formula as plain text, from the MathML that KaTeX and MathJax add for screen readers. */
  function mathText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const parts = Array.from(node.childNodes, mathText).filter((part) => part.trim());
    const group = (part) => (/^[\p{L}\p{N}.]+$/u.test(part.trim()) ? part.trim() : `(${part.trim()})`);
    switch (node.localName) {
      case 'annotation': case 'annotation-xml': return '';
      case 'msup': case 'mover': return `${parts[0] || ''}${raised(parts[1] || '')}`;
      case 'msub': case 'munder': return `${parts[0] || ''}${lowered(parts[1] || '')}`;
      case 'msubsup': case 'munderover': return `${parts[0] || ''}${lowered(parts[1] || '')}${raised(parts[2] || '')}`;
      case 'mfrac': return `${group(parts[0] || '')}/${group(parts[1] || '')}`;
      case 'msqrt': return `√(${parts.join('')})`;
      default: return parts.join('');
    }
  }

  function isBranding(el) {
    const label = [el.getAttribute('class'), el.getAttribute('alt'), el.getAttribute('aria-label')].join(' ');
    return /\b(?:avatar|favicon|sparkles?|gemini[- ]?logo|google[- ]?logo|profile[- ]?picture)\b/i.test(label);
  }

  function isMeaningfulContentImage(img, src) {
    if (!src || !isElementVisible(img) || isBranding(img)) return false;
    if (/gstatic\.com\/(?:lamda\/images\/sparkle|images\/branding)|fonts\.gstatic\.com|\/favicon|googleusercontent\.com\/a-?\//i.test(src)) return false;
    // A lazy placeholder can be a 1x1 GIF even for a full-size diagram.
    if (img.complete && img.naturalWidth && img.naturalWidth < 64 && img.naturalHeight < 64) {
      return Boolean(img.getAttribute('data-src') || img.getAttribute('data-srcset'));
    }
    if (!img.naturalWidth && img.closest('button') && img.width < 64 && img.height < 64) return false;
    return true;
  }

  function isMeaningfulVisualCard(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (!isElementVisible(el)) return false;
    if (el.closest(VISUAL_EXCLUDE_ANCESTORS)) return false;
    const tag = el.tagName.toLowerCase();
    const rect = el.getBoundingClientRect();
    if (rect.width < 180 || rect.height < 100) return false;

    if (el.matches(FRAME)) {
      return true;
    }

    // Never classify main prose wrappers or containers holding full markdown text as visual cards
    if (
      el.matches(
        'model-response, message-content, .markdown-main-panel, .markdown, .model-response-text, .response-container, article'
      )
    ) {
      return false;
    }
    if (el.querySelector('.markdown-main-panel, message-content, model-response')) {
      return false;
    }

    const cls = typeof el.className === 'string' ? el.className : '';
    const testId = el.getAttribute('data-test-id') || '';
    const looksVisual =
      /(?:visual|diagram|immersive|chart-container)/i.test(cls) ||
      /(?:visual|diagram)/i.test(testId) ||
      tag === 'immersive-entry-chip' ||
      tag === 'diagram-card' ||
      tag === 'visual-card';
    if (!looksVisual) return false;

    // Exclude prose-heavy wrappers without graphic content
    const textLen = (el.textContent || '').trim().length;
    const hasGraphicChild = Boolean(
      el.querySelector('svg, canvas, iframe, img, [role="img"], [class*="node"], [class*="chart"]')
    );
    if (textLen > 700 && !hasGraphicChild) return false;
    if (rect.height > window.innerHeight * 1.4 && !hasGraphicChild) return false;

    return true;
  }

  // A line break in the answer. Turned into Markdown only at the end, when it is known what follows.
  const BREAK = '\uE000';

  /** Bold and italics. Markdown ignores the marks if a word touches punctuation inside them. */
  function wrapInlineFormatting(rawInner, marker, el) {
    if (!rawInner || !rawInner.trim()) return '';
    const letter = /[\p{L}\p{N}]/u;
    const before = el?.previousSibling?.textContent?.slice(-1) || '';
    const after = el?.nextSibling?.textContent?.[0] || '';
    return rawInner.split(/(\n{2,})/).map((part) => {
      let [, lead, core, trail] = part.match(/^([\s\uE000]*)([\s\S]*?)([\s\uE000]*)$/);
      if (!core) return part;
      if (!lead && letter.test(before)) {
        const edge = core.match(/^[^\p{L}\p{N}\\`$*_~[<&]+/u)?.[0] || '';
        lead += edge;
        core = core.slice(edge.length);
      }
      if (!trail && letter.test(after)) {
        const edge = core.match(core.includes('](') ? /[^\p{L}\p{N}\\`$*_~\])>;]+$/u : /[^\p{L}\p{N}\\`$*_~>]+$/u)?.[0] || '';
        trail = edge + trail;
        core = core.slice(0, core.length - edge.length);
      }
      return core ? `${lead}${marker}${core}${marker}${trail}` : part;
    }).join('');
  }

  /** Characters that Markdown would read as formatting, so that the reader sees what Gemini shows. */
  function escapeText(text, atLineStart = false) {
    // Formulas that Gemini left as raw TeX are drawn by the app.
    if (/\$[^$\n]*\\[a-z]+[^$\n]*\$/i.test(text)) return text;
    let out = text
      .replace(/\\(?=[!-/:-@[-`{-~])/g, '\\\\')
      .replace(/[*`]/g, '\\$&')
      .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
      .replace(/~~/g, '\\~\\~')
      .replace(/\$(?=\s*\d|\s|$)/g, '\\$')
      .replace(/<(?=[a-z/!?])/gi, '\\<')
      .replace(/&(?=#?\w+;)/g, '\\&')
      .replace(/\[(?=\^|[^\]]*\][(:])/g, '\\[');
    if (atLineStart) {
      out = out.replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2').replace(/^(\s*)(#{1,6}(?=\s|$)|[-+](?=\s|$)|>|-{3,}|={3,})/, '$1\\$2');
    }
    return out;
  }

  function serializeText(node, ctx) {
    let text = node.textContent || '';
    if (ctx.inPre) return text;
    text = text.replace(/\u00a0/g, ' ');
    const parent = node.parentElement;
    if (/[\r\n\t]|  /.test(text)) {
      const keepsLines = text.trim() && parent && /^(?:pre|break-spaces)/.test(getComputedStyle(parent).whiteSpace);
      text = keepsLines
        ? text.replace(/[ \t]+/g, ' ').replace(/\r?\n/g, ctx.inTable ? '<br>' : BREAK)
        : text.replace(/\s+/g, ' ');
    }
    const previous = node.previousSibling;
    const atLineStart = previous ? previous.localName === 'br'
      : Boolean(parent?.matches('p, li, div, dd, dt, section, article'));
    // A web address written out goes in < >, or the marks and brackets beside it would join it.
    let lineStart = atLineStart;
    return text.split(/(<br>|\uE000|https?:\/\/[^\s<>]*[\p{L}\p{N}/])/u).map((part, i) => {
      if (!part) return part;
      const start = lineStart;
      lineStart = i % 2 === 1 && !part.startsWith('http');
      if (lineStart) return part;
      return i % 2 && !ctx.inLink ? `<${part}>` : escapeText(part, start);
    }).join('');
  }

  function escapeTableCell(text) {
    return text
      .replace(/\|/g, '\\|')
      .replace(/(?:\r?\n|\uE000)+/g, '<br>')
      .replace(/(?:<br>\s*)+/gi, '<br>')
      .replace(/^(?:\s*<br>)+|(?:<br>\s*)+$/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  /** A word of a sentence that Gemini made tappable, not one of its own buttons. */
  function isAnswerWord(button) {
    if (!button.closest('p, li, td, th, h1, h2, h3, h4, h5, h6') || isSourceChip(button) ||
        button.closest('table-block .table-footer, .code-block-decoration, .buttons')) return false;
    const copy = button.cloneNode(true);
    copy.querySelectorAll('mat-icon, svg, .cdk-visually-hidden').forEach((icon) => icon.remove());
    const text = (copy.textContent || '').trim();
    return /\p{L}{2}/u.test(text) &&
      !/^(?:copy|share|export|listen|play|pause|open|close|show|hide|view|more|less|sources?|download|edit|expand|learn more|code|preview|diagram)\b/i.test(text);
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
    if (el.matches('[data-hide-from-message-actions], [data-testid="code-block-header-label"]')) return true;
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
      el.classList.contains('katex-html') ||
      el.classList.contains('katex-mathml') ||
      isSourceChip(el)
    ) {
      return true;
    }
    return false;
  }

  function serializeChildren(node, ctx) {
    let out = '';
    for (const child of composedChildren(node)) {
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
      (tr) => tr.closest('table') === tableEl && !tr.closest('.table-footer, .table-actions, [data-test-id*="table-action"]')
    );
    if (rows.length === 0) return '';

    const alignments = [];
    const matrix = rows.map(() => []);
    const cellsOf = (tr) => Array.from(tr.children).filter((cell) => /^t[hd]$/.test(cell.localName));
    const span = (cell, name) => Math.min(50, Math.max(1, Number(cell.getAttribute(name)) || 1));
    const colCount = Math.max(...rows.map((tr) => cellsOf(tr).reduce((sum, cell) => sum + span(cell, 'colspan'), 0)));
    rows.forEach((tr, y) => {
      let x = 0;
      for (const cell of cellsOf(tr)) {
        while (matrix[y][x] !== undefined) x++;
        const text = escapeTableCell(serializeChildren(cell, { ...ctx, inTable: true }));
        const wide = span(cell, 'colspan');
        const tall = cell.getAttribute('rowspan') === '0' ? rows.length : span(cell, 'rowspan');
        // Markdown has no merged cells, so the text is repeated. Leaving gaps would put values under the wrong heading.
        for (let dy = 0; dy < tall && y + dy < rows.length; dy++) {
          for (let dx = 0; dx < wide; dx++) {
            matrix[y + dy][x + dx] = dx && wide >= colCount ? '' : text;
          }
        }
        if (y === 0) for (let dx = 0; dx < wide; dx++) alignments[x + dx] = detectCellAlignment(cell);
        x += wide;
      }
    });
    const columns = Math.max(0, ...matrix.map((row) => row.length));
    if (!columns) return '';
    const padRow = (row) => Array.from({ length: columns }, (_, x) => row[x] ?? '');
    const caption = Array.from(tableEl.children).find((child) => child.localName === 'caption');
    const title = caption && !ctx.inTable ? serializeChildren(caption, ctx).trim() : '';

    const header = padRow(matrix[0]);
    const sep = Array.from({ length: columns }, (_, idx) => alignments[idx] || '---');
    const body = matrix.slice(1).filter((row) => row.length).map(padRow);

    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...body.map((r) => `| ${r.join(' | ')} |`),
    ];
    return `\n\n${title ? `${title}\n\n` : ''}${lines.join('\n')}\n\n`;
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

    const wrapper = preEl.closest('code-block, .code-block, [data-stream-block]');
    if (wrapper) {
      const labelEl = wrapper.querySelector(
        '.code-block-decoration span, .code-block-header span, [data-test-id*="language"], .language-label, [data-testid="code-block-header-label"]'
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

  /** The points of a list with the numbers Gemini shows. A list placed between two points belongs to the first. */
  function listItems(list) {
    const items = [];
    const start = Number(list.getAttribute('start') ?? 1);
    let number = Number.isInteger(start) && start >= 0 ? start : 1;
    for (const child of composedChildren(list)) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      if (child.localName === 'li') {
        const value = Number(child.getAttribute('value') ?? NaN);
        if (Number.isInteger(value) && value >= 0) number = value;
        items.push({ li: child, number: number++, extra: [] });
      } else if (items.length) {
        items.at(-1).extra.push({ nodeType: Node.ELEMENT_NODE, childNodes: [child] });
      } else {
        items.push({ li: { nodeType: Node.ELEMENT_NODE, childNodes: [child] }, number: number++, extra: [] });
      }
    }
    return items;
  }

  function serializeListItem({ li, extra }, prefix, ctx) {
    const content = [li, ...extra].map((part) => serializeChildren(part, ctx)).join('\n')
      .replace(/^[\s\uE000]+|[\s\uE000]+$/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n');
    if (!content) return '';
    // Markdown nests by the width of the marker: 3 spaces under "1. ", 2 under "- ".
    const indent = ' '.repeat(prefix.length);
    return content.split('\n').map((line, i) =>
      i === 0 ? `${prefix}${line}` : line.trim() ? `${indent}${line}` : '').join('\n');
  }

  /** Rows and cells that are drawn with other elements than a table. */
  function serializeGrid(el, ctx) {
    const rows = turnElements(el).filter((row) => row.matches('[role="row"]')).map((row) => turnElements(row)
      .filter((cell) => cell.matches('[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]'))
      .map((cell) => serializeChildren(cell, { ...ctx, inTable: true }).replace(/\s*\n\s*/g, ' ').replace(/(?:<br>)+$/, '').trim().replace(/(?<!\\)\|/g, '\\|')))
      .filter((cells) => cells.length);
    const width = Math.max(0, ...rows.map((cells) => cells.length));
    if (rows.length < 2 || width < 2) return '';
    const line = (cells) => `| ${Array.from({ length: width }, (_, i) => cells[i] || '').join(' | ')} |`;
    return `\n\n${[line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n')}\n\n`;
  }

  /** Films, sound and embedded pages cannot travel, so the answer says what is there and links to it. */
  function mediaNote(el) {
    const src = [el.currentSrc, el.getAttribute('src'), el.getAttribute('data'), el.querySelector('source')?.src]
      .find((url) => /^https:/.test(url || '')) || '';
    const tube = /youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/.exec(src)?.[1];
    const link = (name, url) => `\n\n[${name}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})\n\n`;
    if (tube) return link('▶ Open the video', `https://www.youtube.com/watch?v=${tube}`);
    if (el.localName === 'iframe') return /google\.[a-z.]+\/maps/.test(src) ? link('Open the map', src) : '';
    const name = el.localName === 'audio' ? 'recording' : 'video';
    return src ? link(`▶ Open the ${name}`, src) : `\n\n*[Gemini made a ${name} here. It can be played in the Gemini tab.]*\n\n`;
  }

  function serializeNode(node, ctx = {}) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (ctx.visualOnly) return '';
      return serializeText(node, ctx);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node;
    const tag = el.tagName.toLowerCase();

    if (isThought(el) || ctx.anchors?.has(el)) return '';
    if (ctx.folded?.has(el)) return `\n\n${ctx.folded.get(el)}\n\n`;
    if (ctx.folded?.after.has(el)) {
      const after = ctx.folded.after.get(el);
      return `${serializeNode(el, { ...ctx, folded: Object.assign(new Map(ctx.folded), { frames: ctx.folded.frames, after: new Map([...ctx.folded.after].filter(([key]) => key !== el)) }) })}\n\n${after}\n\n`;
    }
    if (ctx.diagrams?.has(el)) {
      return `\n\n__MARGINMD_DIAGRAM_${ctx.blocks.push(ctx.diagrams.get(el)) - 1}__\n\n`;
    }
    if (ctx.visuals) {
      if (ctx.answerBodies.includes(el)) ctx = { ...ctx, visualOnly: false };
      const visual = ctx.visuals.get(el);
      const frame = ctx.folded?.frames.get(el);
      if (visual && frame) {
        const tokens = frame.pictures.map((picture) => {
          const index = ctx.images.length;
          ctx.images.push({ ...visual, kind: 'frame', src: '', sources: [], picture, index });
          return `![${visual.alt}](__MARGINMD_IMG_${index}__)`;
        });
        const words = frame.text.split('\n').map((line) => escapeText(line.trim(), true)).filter(Boolean).join(BREAK);
        return `\n\n${[...tokens, words].filter(Boolean).join('\n\n')}\n\n`;
      }
      if (visual && tag === 'iframe' && mediaNote(el)) return mediaNote(el);
      if (visual) {
        const index = ctx.images.length;
        ctx.images.push({ ...visual, index });
        const token = `![${visual.alt}](__MARGINMD_IMG_${index}__)`;
        if (tag === 'video' && !ctx.inTable) return `\n\n${token}\n\n${mediaNote(el)}`;
        return ctx.inTable ? token : `\n\n${token}\n\n`;
      }
      if (tag === 'video' || tag === 'audio' || (tag === 'iframe' && isElementVisible(el))) {
        return `${mediaNote(el)}${tag === 'iframe' ? serializeChildren(el, { ...ctx, visualOnly: true }) : ''}`;
      }
      if (ctx.visualOnly || tag === 'iframe') return serializeChildren(el, { ...ctx, visualOnly: true });
    }
    if (tag === 'iframe' || tag === 'video' || tag === 'audio') return '';
    if (tag === 'table-block') {
      const tables = turnElements(el).filter((node) => node.localName === 'table' && !node.parentElement?.closest('table'));
      if (tables.length) return tables.map((table) => serializeTable(table, ctx)).join('');
    }

    // 1. Check Math BEFORE shouldSkipNode so KaTeX/MathJax/Gemini math nodes are extracted verbatim
    const math = detectAndExtractMath(el);
    if (math?.plain) return ctx.visualOnly ? '' : escapeText(math.plain);
    if (math) {
      if (math.isDisplay && !ctx.inTable) {
        return `\n\n$$\n${math.tex}\n$$\n\n`;
      }
      const tex = math.tex.replace(/\s*\n\s*/g, ' ');
      return `$${ctx.inTable ? tex.replace(/(?<!\\)\|/g, '\\vert ') : tex}$`;
    }

    if (tag === 'button' && !ctx.visualOnly && isAnswerWord(el)) return serializeChildren(el, ctx);
    if (shouldSkipNode(el)) {
      return ctx.visuals ? serializeChildren(el, { ...ctx, visualOnly: true }) : '';
    }

    if (ctx.inTable && (tag === 'ul' || tag === 'ol')) {
      return `<br>${listItems(el).map(({ li, number, extra }) =>
        `${tag === 'ol' ? `${number}. ` : '• '}${[li, ...extra].map((part) => serializeChildren(part, ctx)).join('<br>').trim()}<br>`).join('')}`;
    }
    if (ctx.inTable && ['div', 'p', 'li'].includes(tag)) {
      const cellText = serializeChildren(el, ctx).trim();
      return cellText ? `${cellText}<br>` : '';
    }
    if (tag === 'br') return ctx.inTable ? '<br>' : BREAK;
    if (tag === 'sup' || tag === 'sub') {
      const inner = serializeChildren(el, ctx);
      // Links and formulas keep their own form.
      return /[[$`]/.test(inner) ? inner : tag === 'sup' ? raised(inner) : lowered(inner);
    }
    if (el.matches('[role="table"], [role="grid"]') && tag !== 'table' && !el.querySelector('table')) {
      const grid = serializeGrid(el, ctx);
      if (grid) return grid;
    }
    if (el.matches('[role="heading"]') && !/^h[1-6]$/.test(tag) && !ctx.inTable && !ctx.nested) {
      const title = serializeChildren(el, ctx).replace(/[\s\uE000]+/g, ' ').trim();
      return title ? `\n\n${'#'.repeat(Math.min(6, Math.max(1, Number(el.getAttribute('aria-level')) || 3)))} ${title}\n\n` : '';
    }
    // Words in a box that can be edited are not part of the page's text.
    if (tag === 'textarea' || (tag === 'input' && /^(?:text|search|url|number|email)$/.test(el.type))) {
      const value = escapeText(el.value || '').trim();
      return value ? (tag === 'textarea' && !ctx.inTable ? `\n\n${value.replace(/\n/g, BREAK)}\n\n` : value.replace(/\s*\n\s*/g, ' ')) : '';
    }
    if (tag === 'input' && el.type === 'checkbox') return el.checked ? '[x] ' : '[ ] ';
    // Some symbols, such as warning signs, are drawn as small pictures.
    if (tag === 'img') return /^[^\p{L}\p{N}\s]{1,8}$/u.test(el.alt || '') && !ctx.visualOnly ? el.alt : '';
    if (tag === 'hr') return '\n\n---\n\n';

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const inner = serializeChildren(el, ctx).replace(/[\s\uE000]+/g, ' ').trim();
      return inner ? `\n\n${'#'.repeat(level)} ${inner}\n\n` : '';
    }

    if (tag === 'strong' || tag === 'b') {
      return ctx.bold ? serializeChildren(el, ctx)
        : wrapInlineFormatting(serializeChildren(el, { ...ctx, bold: true }), '**', el);
    }

    if (tag === 'em' || tag === 'i') {
      return ctx.italic ? serializeChildren(el, ctx)
        : wrapInlineFormatting(serializeChildren(el, { ...ctx, italic: true }), '*', el);
    }

    if (tag === 'del' || tag === 's' || tag === 'strike') {
      return wrapInlineFormatting(serializeChildren(el, ctx), '~~', el);
    }

    if (tag === 'code') {
      if (ctx.inPre) return el.textContent || '';
      return formatInlineCode(el.textContent || '');
    }

    if (tag === 'pre') {
      const codeEl = el.querySelector('code');
      const rawCode = (codeEl ? codeEl.textContent : el.textContent) || '';
      const trimmedCode = rawCode.replace(/\r\n/g, '\n').replace(/\n$/, '');
      if (!trimmedCode.trim()) return '';
      // Gemini may label an SVG as XML or HTML, or not at all.
      const lang = /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i.test(trimmedCode)
        ? 'svg' : detectCodeBlockLanguage(el, codeEl);
      const fence = trimmedCode.includes('```') ? '````' : '```';
      if (ctx.inTable) {
        return trimmedCode.split('\n').filter((line) => line.trim()).map(formatInlineCode).join('<br>');
      }
      return `\n\n${fence}${lang}\n${trimmedCode}\n${fence}\n\n`;
    }

    if (tag === 'a') {
      const href = (el.getAttribute('href') || '').trim();
      const label = serializeChildren(el, { ...ctx, inLink: true }).trim() || href;
      if (label.includes('__MARGINMD_IMG_')) return label;
      if (!href || href.startsWith('javascript:') || href === '#') return label;
      const escapedLabel = label.replace(/(?<!\\)[[\]]/g, '\\$&');
      return `[${escapedLabel}](${href.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
    }

    if (tag === 'blockquote') {
      const inner = serializeChildren(el, { ...ctx, nested: false }).trim()
        .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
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
      const previous = el.previousElementSibling;
      // Markdown counts on by itself. Another mark after the number starts again from the number given.
      let mark = previous?.localName === 'ol' && previous.dataset.mmdMark === '.' ? ')' : '.';
      let expected = null;
      const lines = listItems(el).map((item) => {
        if (tag === 'ul') return serializeListItem(item, '- ', { ...ctx, nested: true });
        const jumps = expected !== null && item.number !== expected;
        if (jumps) mark = mark === '.' ? ')' : '.';
        expected = item.number + 1;
        const line = serializeListItem(item, `${item.number}${mark} `, { ...ctx, nested: true });
        return line && jumps ? `\n${line}` : line;
      }).filter(Boolean);
      if (tag === 'ol') el.dataset.mmdMark = mark;
      if (lines.length === 0) return '';
      // Only a list that starts at 1 may follow a sentence without an empty line.
      return ctx.nested && (tag === 'ul' || /^1[.)]/.test(lines[0])) ? `\n${lines.join('\n')}\n` : `\n\n${lines.join('\n')}\n\n`;
    }

    if (tag === 'p') {
      const inner = serializeChildren(el, ctx).trim();
      if (!inner) return '';
      return ctx.inTable ? `${inner} ` : `\n\n${inner}\n\n`;
    }

    const inner = serializeChildren(el, ctx);
    if (!inner.trim() || !(/^(?:div|section|article|d[ltd]|summary|details|figure|figcaption)$/.test(tag) || tag.includes('-'))) {
      return inner;
    }
    // Two lines on Gemini's page must not run together into one word.
    return /^(?:inline|contents|none)/.test(getComputedStyle(el).display) ? inner : `\n\n${inner}\n\n`;
  }

  /** Words that are on Gemini's page but not in the Markdown, in order. */
  function missingText(bodies, markdown, { diagrams, anchors, visuals, folded }) {
    const plain = plainOf;
    const all = plain(markdown.replace(/<br>/g, ' ').replace(/\]\(https?:[^)\s]*\)/g, ' '));
    const missing = [];
    let cursor = 0;
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const words = plain(node.textContent || '');
        if (!words) return;
        const next = all.indexOf(words, cursor);
        if (next >= 0) cursor = next + words.length;
        else if (!all.includes(words) && isElementVisible(node.parentElement)) missing.push(node.textContent.trim());
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || diagrams?.has(node) || anchors?.has(node) || visuals?.has(node) ||
          folded?.has(node) || isThought(node) || detectAndExtractMath(node)) return;
      if (shouldSkipNode(node) && !(node.localName === 'button' && isAnswerWord(node))) return;
      for (const child of composedChildren(node)) visit(child);
    };
    bodies.forEach(visit);
    return missing;
  }

  function extractResponseMarkdown(containerEl, { visuals, diagrams, anchors, folded, answerBodies = [containerEl] } = {}) {
    if (!containerEl) return { markdown: '', images: [] };
    const ctx = {
      visuals,
      diagrams,
      anchors,
      folded,
      blocks: [],
      answerBodies,
      visualOnly: !answerBodies.includes(containerEl),
      images: [],
      inPre: false,
      inTable: false,
    };
    const raw = serializeNode(containerEl, ctx);
    const markdown = raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .replace(/__MARGINMD_DIAGRAM_(\d+)__/g, (token, index) =>
        ctx.blocks[index] ? '```' + ctx.blocks[index].lang + '\n' + ctx.blocks[index].source + '\n```' : token)
      .replace(/ *\uE000[\s\uE000]*(?=\n|$)/g, '')
      .replace(/ *\uE000 */g, '  \n');
    return { markdown, images: ctx.images };
  }

  // ---- Visual Compression & Capture (Types A: img, B: svg, C: canvas, D: iframe/card) ----

  const VISUAL_TARGET_MAX_BYTES = 260 * 1024;
  const SVG_STYLE_PROPS = [
    'fill',
    'stroke',
    'stroke-width',
    'stroke-dasharray',
    'stroke-linecap',
    'stroke-linejoin',
    'font-family',
    'font-size',
    'font-weight',
    'color',
    'opacity',
    'fill-opacity',
    'stroke-opacity',
    'text-anchor',
    'dominant-baseline',
  ];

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

  function canvasToBlobAsync(canvas, mime, quality) {
    return new Promise((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), mime, quality);
      } catch {
        resolve(null);
      }
    });
  }

  async function compressSourceToTargetBudget(
    sourceElOrBitmap,
    { fillLightBg = false, maxBytes = VISUAL_TARGET_MAX_BYTES } = {}
  ) {
    const srcW = sourceElOrBitmap.naturalWidth || sourceElOrBitmap.width || 0;
    const srcH = sourceElOrBitmap.naturalHeight || sourceElOrBitmap.height || 0;
    if (!srcW || !srcH) return null;

    const attempts = [
      { maxWidth: 1400, quality: 0.82 },
      { maxWidth: 1400, quality: 0.72 },
      { maxWidth: 1400, quality: 0.6 },
      { maxWidth: 1000, quality: 0.72 },
      { maxWidth: 1000, quality: 0.6 },
      { maxWidth: 1000, quality: 0.5 },
      { maxWidth: 600, quality: 0.65 },
    ];

    let best = null;
    for (const step of attempts) {
      const scale = Math.min(1, step.maxWidth / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) return null;

      if (fillLightBg) {
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, targetW, targetH);
      }
      ctx2d.drawImage(sourceElOrBitmap, 0, 0, targetW, targetH);

      let blob = await canvasToBlobAsync(canvas, 'image/webp', step.quality);
      let mimeType = 'image/webp';
      if (!blob || blob.size === 0) {
        blob = await canvasToBlobAsync(canvas, 'image/jpeg', step.quality);
        mimeType = 'image/jpeg';
      }
      if (!blob || blob.size === 0) {
        blob = await canvasToBlobAsync(canvas, 'image/png', undefined);
        mimeType = 'image/png';
      }
      if (!blob || blob.size === 0) continue;

      if (!best || blob.size < best.byteLength) {
        const base64 = await blobToBase64(blob);
        if (base64) {
          best = { base64, mimeType, width: targetW, height: targetH, byteLength: blob.size };
        }
      }
      if (best && best.byteLength <= maxBytes) {
        return best;
      }
    }

    return best;
  }

  function loadImageFromSrc(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
  }

  async function captureSvgDiagramElement(svgEl) {
    const rect = svgEl.getBoundingClientRect();
    const origW = Math.max(1, Math.round(rect.width || Number(svgEl.getAttribute('width')) || 600));
    const origH = Math.max(1, Math.round(rect.height || Number(svgEl.getAttribute('height')) || 400));

    const clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    if (!clone.getAttribute('viewBox')) {
      clone.setAttribute('viewBox', `0 0 ${origW} ${origH}`);
    }
    clone.setAttribute('width', String(origW));
    clone.setAttribute('height', String(origH));

    // Inline essential computed styles so SVG looks identical when serialized standalone
    try {
      const origNodes = [svgEl, ...Array.from(svgEl.querySelectorAll('*'))];
      const cloneNodes = [clone, ...Array.from(clone.querySelectorAll('*'))];
      const count = Math.min(origNodes.length, cloneNodes.length, 2500);
      for (let i = 0; i < count; i++) {
        const cs = svgEl.ownerDocument.defaultView.getComputedStyle(origNodes[i]);
        const target = cloneNodes[i];
        if (!cs || !target || !target.style) continue;
        // Avoid repeating every inherited property on every path. The XML
        // fallback shares the same per-image budget as a compressed bitmap.
        const parentStyle = i && svgEl.ownerDocument.defaultView.getComputedStyle(origNodes[i].parentElement);
        for (const prop of SVG_STYLE_PROPS) {
          const val = cs.getPropertyValue(prop);
          if (parentStyle && prop !== 'opacity' && !target.hasAttribute(prop) &&
              val === parentStyle.getPropertyValue(prop)) continue;
          if (val && val !== 'none' && val !== 'normal' && val !== 'auto') {
            target.style.setProperty(prop, val);
          } else if ((prop === 'fill' || prop === 'stroke') && val === 'none') {
            target.style.setProperty(prop, 'none');
          }
        }
      }
    } catch {
      // Best-effort style inlining
    }

    // The XML fallback is a standalone image. Exclude scripts, embedded frames
    // and event handlers even if the user downloads the image as a document.
    clone.querySelectorAll('script, iframe, object, embed').forEach((el) => el.remove());
    for (const node of [clone, ...clone.querySelectorAll('*')]) {
      for (const attr of Array.from(node.attributes)) {
        if (/^on/i.test(attr.name) || (attr.localName === 'href' && !/^#|^data:image\//i.test(attr.value))) {
          node.removeAttributeNode(attr);
        }
      }
    }
    const svgXml = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const standalone = async () => ({
      base64: await blobToBase64(svgBlob), mimeType: 'image/svg+xml',
      width: origW, height: origH, byteLength: svgBlob.size,
    });
    const blobUrl = URL.createObjectURL(svgBlob);
    try {
      let img;
      try {
        img = await loadImageFromSrc(blobUrl);
      } catch {
        const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`;
        img = await loadImageFromSrc(encoded);
      }
      const scale = Math.min(2, 1400 / Math.max(origW, origH));
      const targetW = Math.max(1, Math.round(origW * scale));
      const targetH = Math.max(1, Math.round(origH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) return standalone();
      ctx2d.fillStyle = '#ffffff';
      ctx2d.fillRect(0, 0, targetW, targetH);
      ctx2d.drawImage(img, 0, 0, targetW, targetH);
      return (await compressSourceToTargetBudget(canvas, { fillLightBg: true })) || standalone();
    } catch {
      // A foreignObject can taint the canvas or prevent rasterization entirely.
      return standalone();
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async function captureFilmStill(video) {
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        const still = await compressSourceToTargetBudget(canvas, { fillLightBg: true });
        if (still?.base64) return still;
      }
    } catch {
      // The film comes from another site.
    }
    if (!/^https:/.test(video.poster || '')) return null;
    const res = await chrome.runtime.sendMessage({ type: 'FETCH_IMAGE_AS_DATA_URL', url: video.poster }).catch(() => null);
    return res?.ok && res.base64 ? { base64: res.base64, mimeType: res.mimeType, byteLength: res.byteLength } : null;
  }

  async function captureCanvasVisualElement(canvasEl) {
    // Maps and 3D views are cleared after each drawing, so only the screen shows them.
    if (!canvasEl.getContext('2d')) {
      const card = await captureVisualCardElement(canvasEl);
      if (card?.base64) return card;
      const small = document.createElement('canvas');
      small.width = small.height = 32;
      const ctx = small.getContext('2d');
      try {
        ctx.drawImage(canvasEl, 0, 0, 32, 32);
        if (!ctx.getImageData(0, 0, 32, 32).data.some(Boolean)) {
          return { captureError: 'Gemini shows a map or 3D view here. It can only be seen in the Gemini tab' };
        }
      } catch {
        return null;
      }
    }
    try {
      if (Math.max(canvasEl.width, canvasEl.height) > 1400) {
        return await compressSourceToTargetBudget(canvasEl, { fillLightBg: true });
      }
      const dataUrl = canvasEl.toDataURL('image/png');
      if (dataUrl.length > VISUAL_TARGET_MAX_BYTES * 4 / 3) {
        return await compressSourceToTargetBudget(canvasEl, { fillLightBg: true });
      }
      const comma = dataUrl.indexOf(',');
      if (comma > 0) {
        const base64 = dataUrl.slice(comma + 1);
        return {
          base64,
          mimeType: 'image/png',
          width: canvasEl.width || 0,
          height: canvasEl.height || 0,
          byteLength: Math.floor((base64.length * 3) / 4),
        };
      }
    } catch {
      // Canvas tainted
    }
    return null;
  }

  async function captureVisualCardElement(el) {
    if (el.ownerDocument !== document) return null;
    try {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
    } catch {
      try {
        el.scrollIntoView({ block: 'center' });
      } catch {
        // Ignore
      }
    }
    await sleep(160);

    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const left = Math.max(0, Math.min(vw, rect.left));
    const top = Math.max(0, Math.min(vh, rect.top));
    const right = Math.max(left, Math.min(vw, rect.right));
    const bottom = Math.max(top, Math.min(vh, rect.bottom));
    const cropCssW = right - left;
    const cropCssH = bottom - top;
    if (cropCssW < 60 || cropCssH < 40) return null;

    let tabShot;
    try {
      tabShot = await chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB' });
    } catch {
      return null;
    }
    if (!tabShot || !tabShot.ok || !tabShot.dataUrl) return null;

    const fullImg = await loadImageFromSrc(tabShot.dataUrl);
    const dpr =
      fullImg.naturalWidth && vw ? fullImg.naturalWidth / vw : window.devicePixelRatio || 1;

    const sx = Math.max(0, Math.round(left * dpr));
    const sy = Math.max(0, Math.round(top * dpr));
    const sw = Math.max(1, Math.min(fullImg.naturalWidth - sx, Math.round(cropCssW * dpr)));
    const sh = Math.max(1, Math.min(fullImg.naturalHeight - sy, Math.round(cropCssH * dpr)));
    if (sw < 40 || sh < 40) return null;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const ctx2d = cropCanvas.getContext('2d');
    if (!ctx2d) return null;
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, sw, sh);
    ctx2d.drawImage(fullImg, sx, sy, sw, sh, 0, 0, sw, sh);

    return await compressSourceToTargetBudget(cropCanvas, { fillLightBg: true });
  }

  async function captureRaster(entry) {
    const { el, sources: initialSources = [] } = entry;
    // Re-read live sources at capture time in case lazy src/srcset just resolved
    const liveSources = Array.from(new Set([...rasterSources(el), ...initialSources]));
    const failureReasons = [];

    // 1. Try local blob:/data: sources directly in content script first
    for (const src of liveSources.filter((s) => !s.startsWith('https:')).slice(0, 4)) {
      try {
        const response = await fetch(src, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) {
          failureReasons.push(`local fetch HTTP ${response.status}`);
          continue;
        }
        const blob = await response.blob();
        if (!blob.size) {
          failureReasons.push('local fetch empty blob');
          continue;
        }
        if (blob.size <= VISUAL_TARGET_MAX_BYTES && /^image\/(png|jpe?g|webp|gif)$/i.test(blob.type) &&
            el.naturalWidth && Math.max(el.naturalWidth, el.naturalHeight) <= 1400) {
          return { base64: await blobToBase64(blob), mimeType: blob.type, byteLength: blob.size };
        }
        const bitmap = await createImageBitmap(blob);
        try {
          const result = await compressSourceToTargetBudget(bitmap);
          if (result && result.base64) return result;
        } finally {
          bitmap.close();
        }
      } catch (err) {
        failureReasons.push(`local fetch: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    // 2. Try direct canvas draw of rendered <img> (fast when same-origin/CORS-clean)
    if (el.complete && (el.naturalWidth >= 64 || el.naturalHeight >= 64)) {
      try {
        const canvasResult = await compressSourceToTargetBudget(el);
        if (canvasResult && canvasResult.base64) {
          return { ...canvasResult, src: liveSources.find((s) => s.startsWith('https:')) || '' };
        }
      } catch (err) {
        failureReasons.push(`canvas tainted/failed: ${err instanceof Error ? err.message : 'CORS error'}`);
      }
    }

    // 3. Reliable CORS-free capture via MV3 background service worker (credentials: 'include')
    for (const src of liveSources.filter((s) => s.startsWith('https:')).slice(0, 4)) {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'FETCH_IMAGE_AS_DATA_URL', url: src });
        if (res?.ok && res.base64) {
          return { base64: res.base64, mimeType: res.mimeType, byteLength: res.byteLength, src };
        }
        failureReasons.push(`background fetch: ${(res && res.error) || 'empty response'}`);
      } catch (err) {
        failureReasons.push(`background message: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    // 4. Last-resort visual viewport crop of the rendered <img> if visible and non-trivial
    try {
      const cardShot = await captureVisualCardElement(el);
      if (cardShot && cardShot.base64) {
        return { ...cardShot, src: liveSources.find((s) => s.startsWith('https:')) || '' };
      }
    } catch (err) {
      failureReasons.push(`viewport capture: ${err instanceof Error ? err.message : 'failed'}`);
    }

    const reason = failureReasons.filter(Boolean).slice(0, 3).join('; ') || 'No readable image bytes available';
    console.warn('[MarginMD Relay] Image capture failed:', { alt: entry.alt, sources: liveSources, reason });
    return { captureError: reason };
  }

  async function captureInlineImages(imageEntries) {
    const out = [];
    const seen = new Set();
    for (const entry of imageEntries) {
      const { index, kind, alt, el } = entry;
      const src = entry.sources?.find((s) => s.startsWith('https:')) || '';
      const item = { index, kind, src, alt };
      if (entry.src && seen.has(entry.src)) {
        out.push({ ...item, duplicate: true });
        continue;
      }
      if (entry.src) seen.add(entry.src);
      try {
        if (kind === 'svg') Object.assign(item, await captureSvgDiagramElement(el));
        else if (kind === 'canvas') Object.assign(item, await captureCanvasVisualElement(el));
        else if (kind === 'frame') Object.assign(item, await compressSourceToTargetBudget(await loadImageFromSrc(entry.picture), { fillLightBg: true }));
        else if (kind === 'video') {
          const still = await captureFilmStill(el);
          // Without a still, the line that links to the film is enough.
          if (!still) {
            out.push({ ...item, duplicate: true });
            continue;
          }
          Object.assign(item, still);
        }
        else if (kind === 'card') Object.assign(item, await captureVisualCardElement(el));
        else Object.assign(item, await captureRaster(entry));
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Visual capture failed';
        // Cross-origin pixels may taint a canvas. Try viewport capture fallback and record reason.
        if ((kind === 'svg' || kind === 'canvas') && el.ownerDocument === document) {
          try {
            Object.assign(item, await captureVisualCardElement(el));
          } catch {
            item.captureError = errMsg;
          }
        } else {
          item.captureError = errMsg;
        }
        if (!item.base64) {
          console.warn('[MarginMD Relay] Visual capture warning:', { kind, alt, src, error: item.captureError || errMsg });
        }
      }
      if (!item.base64 && !item.captureError && kind === 'card') {
        item.captureError = 'Gemini shows an interactive view here. It can only be seen in the Gemini tab';
      }
      if (!item.base64 && !item.captureError) {
        item.captureError = `Could not extract ${kind} bytes`;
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
    requireFresh,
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
    if (requireFresh && !useTemporaryChat && getResponseWrappers(selectors).length) {
      // A configured Notebook URL can reopen the last conversation.
      const newChat = queryFirstVisible('button[aria-label="New chat" i], [data-test-id="new-chat-button"]');
      if (newChat) {
        triggerSafeClick(newChat);
        for (let n = 0; n < 20 && getResponseWrappers(selectors).length; n++) await sleep(100);
      }
    }
    if (useTemporaryChat) {
      const temporary = await ensureTemporaryChat(selectors);
      if (requireFresh && !temporary) {
        return { ok: false, errorCode: 'SEND_FAILED', errorDetail: 'Could not open Temporary Chat. Check the Temporary Chat button selector.' };
      }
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
    if (requireFresh && existingWrappers.length) {
      return { ok: false, errorCode: 'SEND_FAILED', errorDetail: 'Gemini opened a previous conversation. No question was sent. Check the relay tab or Notebook URL.' };
    }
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
    expectsImage = false,
    imageWaitBudgetMs = 20_000,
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
    const stopVisible = Boolean(queryFirstVisible(selectors && selectors.stopButton));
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
        stopVisible,
        turnFinished: false,
        isTransientStatus: false,
        hasPendingImages: false,
        hasReadyImages: false,
        hasImagePlaceholder: false,
        imageExpected: false,
        hasImages: false,
        hasVisuals: false,
        hasActionButtons: false,
        resolvedModel: lockedModel,
        actualModel: lockedModel,
        resolvedThinking: lockedThinking,
        actualThinking: lockedThinking,
        ...(runtimeErr || {}),
      };
    }

    const turnRoot = resolveTurnRoot(targetWrapper);
    const shouldCollect = Boolean(includeMarkdown && includeImages);
    let imgState = inspectTurnImages(turnRoot);
    const previewMd = resolveAnswerBodies(targetWrapper, selectors)
      .map((body) => extractResponseMarkdown(body).markdown).filter(Boolean).join('\n\n');
    const textSuggestsImage = isImageExpectedText(previewMd);
    const presetExpectsRaster = Boolean(expectsImage) && !hasFencedVisualCode(previewMd);
    const imageExpected = Boolean(
      imgState.hasImagePlaceholder || textSuggestsImage || presetExpectsRaster
    );

    let waitResult = null;
    if (shouldCollect && imageExpected && !imgState.hasReadyImages && imageWaitBudgetMs > 0) {
      waitResult = await waitForTurnImageReady(turnRoot, imageWaitBudgetMs);
      imgState = inspectTurnImages(turnRoot);
    }

    if (!shouldCollect) rememberSvg(jobId, turnElements(turnRoot));
    const { markdown: fullMd, images: allImages, unreadCards = [] } = shouldCollect
      ? await extractFinalTurn(targetWrapper, selectors, jobId)
      : { markdown: previewMd, images: [] };

    const finalTextSuggestsImage = isImageExpectedText(fullMd);
    const finalImageExpected = Boolean(
      imageExpected || unreadCards.length || finalTextSuggestsImage || (Boolean(expectsImage) && !hasFencedVisualCode(fullMd))
    );

    const isTransient =
      !imgState.hasLoadedImages && !imgState.hasVisuals && isTransientStatusText(fullMd);
    const textLength = fullMd.length;
    const hasActions = hasPostResponseActions(targetWrapper);
    const runtimeErr = !generating ? detectGeminiRuntimeError(fullMd) : null;

    let capturedImages;
    let imageDiagnostics;
    if (shouldCollect) {
      if (allImages.length > 0) {
        capturedImages = await captureInlineImages(allImages);
      } else {
        capturedImages = [];
      }
      const capturedCount = capturedImages.filter((img) => !img.duplicate && Boolean(img.base64)).length;
      const captureErrors = capturedImages
        .filter((img) => !img.duplicate && !img.base64 && img.captureError)
        .map((img) => img.captureError);
      // The button names go into the message, so a screenshot shows what Gemini changed.
      const failureReasons = [
        ...unreadCards.map((card) => `Gemini drew a diagram, but its code could not be read (${card})`),
        ...captureErrors,
      ];
      if (waitResult && !waitResult.found && waitResult.reason) {
        failureReasons.push(waitResult.reason);
      }
      imageDiagnostics = {
        imageExpected: finalImageExpected,
        textSuggestsImage: finalTextSuggestsImage,
        hasImagePlaceholder: imgState.hasImagePlaceholder,
        hasReadyImages: imgState.hasReadyImages,
        detectedCount: allImages.length,
        capturedCount,
        waitedMs: waitResult ? waitResult.waitedMs : 0,
        failureReasons,
      };
      if (finalImageExpected && capturedCount === 0 && !hasFencedVisualCode(fullMd)) {
        console.warn('[MarginMD Relay] Expected generated image was not captured:', imageDiagnostics);
      }
    }

    const snapshotBasis = `${fullMd}|imgs:${imgState.hasLoadedImages ? 1 : 0}|rdy:${imgState.hasReadyImages ? 1 : 0}|vis:${imgState.hasVisuals ? 1 : 0}|pend:${imgState.hasPendingImages ? 1 : 0}`;

    return {
      ok: true,
      hasNewResponse: true,
      textLength,
      snapshotHash: quickHash(snapshotBasis),
      isGenerating: generating,
      stopVisible,
      turnFinished: isTurnFinished(targetWrapper),
      isTransientStatus: isTransient,
      hasPendingImages: imgState.hasPendingImages,
      hasReadyImages: imgState.hasReadyImages,
      hasImagePlaceholder: imgState.hasImagePlaceholder,
      imageExpected: finalImageExpected,
      hasImages: imgState.hasLoadedImages || imgState.hasPendingImages,
      hasVisuals: Boolean(imgState.hasVisuals),
      hasActionButtons: hasActions,
      resolvedModel: lockedModel,
      actualModel: lockedModel,
      resolvedThinking: lockedThinking,
      actualThinking: lockedThinking,
      markdown: includeMarkdown ? fullMd : undefined,
      images: capturedImages,
      imageDiagnostics,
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
    const { markdown, images: allImages } = await extractFinalTurn(lastWrapper, selectors);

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

    if (msg.type === 'CHECK_RELAY_SESSION') {
      const selectors = msg.selectors || {};
      const composer = queryFirstVisible(selectors.composer);
      const hasAnswer = getResponseWrappers(selectors).some((el) => {
        const body = resolveAnswerBodyElement(el, selectors);
        return (isElementVisible(el) || isElementVisible(body)) &&
          Boolean(body.textContent?.trim() || el.querySelector('img, svg, canvas, generated-image'));
      });
      sendResponse({ ok: Boolean(composer && hasAnswer) });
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
