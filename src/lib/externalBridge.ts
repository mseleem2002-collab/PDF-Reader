import type {
  ExternalBridgeSettings,
  ExternalBridgeTarget,
  HighlightThread,
  PromptWrapperConfig,
  ResolvedStudyContext,
} from '../types';
import { CORE_FORMATTING_RULES } from './aiPipeline';
import { BRIEF_MODE_DIRECTIVE, modeForMessage } from './modes';
import { pageChatTarget } from './pageChats';
import { getEffectiveThreadExcerpt } from './pdfTextOrganizer';
import { backgroundNote } from './promptFocus';
import { askPlainly, formatUserTurnForApi } from './presets';
import { getAllExternalTargets } from './settings';

const SAFE_PREFILL_URL_MAX_CHARS = 1850;
const NAMED_TAB_WINDOW = 'marginmd_external_ai_tab';

/**
 * Fast deterministic FNV-1a hash used to catch accidental self-paste when clipboard
 * still holds the user's outgoing prompt instead of the AI reply.
 */
export function hashPromptText(text: string): string {
  const norm = text.replace(/\s+/g, ' ').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function isLikelySelfPaste(pastedText: string, outgoingPromptHash?: string, outgoingPrompt?: string): boolean {
  const cleanPasted = pastedText.replace(/\s+/g, ' ').trim();
  if (!cleanPasted) return false;
  if (outgoingPromptHash && hashPromptText(cleanPasted) === outgoingPromptHash) {
    return true;
  }
  if (outgoingPrompt) {
    const cleanOut = outgoingPrompt.replace(/\s+/g, ' ').trim();
    if (cleanOut.length > 40 && cleanPasted.startsWith(cleanOut.slice(0, 60))) {
      return true;
    }
  }
  return false;
}

/**
 * Compiles a clean, self-contained clipboard prompt for External Bridge or PC Remote Relay
 * using the user's customizable prompt wrapper template and independent toggles.
 */
export function compileWrappedPrompt(params: {
  wrapper: PromptWrapperConfig;
  modeName: string;
  modePrompt: string;
  thread: HighlightThread;
  studyContext: ResolvedStudyContext | null;
  userText: string;
  presets?: string[];
  quotedText?: string;
  briefMode?: boolean;
  briefInstruction?: string;
  /** Only the Mode and the question, without the highlight and the page */
  bare?: boolean;
}): string {
  const {
    wrapper,
    modeName,
    modePrompt,
    thread,
    studyContext,
    userText,
    presets,
    quotedText,
    briefMode,
    briefInstruction,
  } = params;

  const modeBlock = wrapper.includeActiveMode
    ? `### Active Study Lens (${modeName})\n${modeForMessage(modePrompt.trim(), askPlainly(userText, presets).presets.length > 0, briefMode)}`
    : '';
  const formattingBlock = wrapper.includeFormattingRules ? CORE_FORMATTING_RULES : '';
  const surroundingParts: string[] = [];
  if (studyContext && studyContext.contextRadius !== 'highlight_only') {
    if (studyContext.previousPageExcerpt.trim()) {
      surroundingParts.push(
        `[Previous Page — p. ${studyContext.pageNumber - 1}]\n${studyContext.previousPageExcerpt.trim()}`
      );
    }
    if (studyContext.surroundingContext.trim()) {
      surroundingParts.push((studyContext.markedContext ?? studyContext.surroundingContext).trim());
    } else if (studyContext.currentPageText.trim()) {
      surroundingParts.push(studyContext.currentPageText.trim());
    }
    if (studyContext.nextPageExcerpt.trim()) {
      surroundingParts.push(
        `[Next Page — p. ${studyContext.pageNumber + 1}]\n${studyContext.nextPageExcerpt.trim()}`
      );
    }
  }
  const surroundingText = surroundingParts.join('\n\n');
  const surroundingBlock =
    wrapper.includeSurroundingContext && surroundingText
      ? `### Surrounding Context (background only · ${studyContext?.pageRangeLabel || `p. ${thread.pageNumber}`})\n${backgroundNote(surroundingText)}\n"""\n${surroundingText}\n"""`
      : '';

  const assembledTurn = formatUserTurnForApi({
    text: userText,
    presets,
    quotedText,
    subject: getEffectiveThreadExcerpt(thread),
    bare: params.bare,
  });
  const briefAdd = briefMode ? `\n\n${(briefInstruction || BRIEF_MODE_DIRECTIVE).trim()}` : '';
  const question = `${assembledTurn}${briefAdd}`.trim();

  if (params.bare) return [modeBlock, formattingBlock, question].filter(Boolean).join('\n\n').trim();

  const highlight =
    getEffectiveThreadExcerpt(thread).trim() ||
    (thread.spot ? pageChatTarget(thread, studyContext?.besideSpot) : '') ||
    (thread.type === 'box' ? `[Boxed diagram/region on Page ${thread.pageNumber}]` : '');
  const topic = studyContext?.topic || thread.pdfName.replace(/\.pdf$/i, '');

  const template = wrapper.template || '{{mode_block}}\n\n{{highlight}}\n\n{{question}}';
  // As functions, because $ has a meaning of its own in a plain replacement
  return template
    .replaceAll('{{mode_block}}', () => modeBlock)
    .replaceAll('{{formatting_block}}', () => formattingBlock)
    .replaceAll('{{page_number}}', () => String(thread.pageNumber))
    .replaceAll('{{topic}}', () => topic)
    .replaceAll('{{highlight}}', () => highlight)
    .replaceAll('{{surrounding_block}}', () => surroundingBlock)
    .replaceAll('{{question}}', () => question)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Cleans common web-app copy artifacts (e.g. "Copy code", zero-width spaces, trailing UI button labels)
 * before storing and rendering a pasted reply as Markdown.
 */
export function cleanPastedExternalReply(raw: string): string {
  let out = raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();

  // Remove standalone UI button artifacts copied from Gemini / ChatGPT / Claude web UIs
  out = out.replace(/^(?:Copy code|Copy table|Export to Sheets|Show thinking|Thought for \d+s)\s*$/gim, '');
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function readTextFromClipboard(): Promise<{ ok: boolean; text: string }> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
      const text = await navigator.clipboard.readText();
      return { ok: true, text };
    }
  } catch {
    // Safari/iPadOS may deny programmatic clipboard reads without user paste gesture
  }
  return { ok: false, text: '' };
}

/**
 * Copies the prompt to clipboard and optionally opens the target web AI URL
 * (using URL `?q=...` prefill when safe and supported, reusing a single named tab,
 * or skipping tab opening altogether in Split View Mode).
 */
export async function launchExternalBridgeTarget(params: {
  target: ExternalBridgeTarget;
  compiledPrompt: string;
  bridgeSettings: ExternalBridgeSettings;
}): Promise<{ copied: boolean; openedTab: boolean; usedUrlPrefill: boolean }> {
  const { target, compiledPrompt, bridgeSettings } = params;
  const copied = await copyTextToClipboard(compiledPrompt);

  if (bridgeSettings.splitViewMode) {
    return { copied, openedTab: false, usedUrlPrefill: false };
  }

  let urlToOpen = target.urlTemplate;
  let usedUrlPrefill = false;

  if (target.supportsUrlPrefill && target.urlTemplate.includes('{{prompt}}')) {
    const encoded = encodeURIComponent(compiledPrompt);
    const candidate = target.urlTemplate.replace('{{prompt}}', encoded);
    if (candidate.length <= SAFE_PREFILL_URL_MAX_CHARS) {
      urlToOpen = candidate;
      usedUrlPrefill = true;
    } else {
      urlToOpen = target.urlTemplate.replace(/[?&][^=]+=\{\{prompt\}\}/, '').replace('{{prompt}}', '');
    }
  } else {
    urlToOpen = target.urlTemplate.replace('{{prompt}}', '');
  }

  let openedTab = false;
  try {
    if (urlToOpen && /^https?:\/\//i.test(urlToOpen)) {
      window.open(urlToOpen, NAMED_TAB_WINDOW, 'noopener');
      openedTab = true;
    }
  } catch {
    openedTab = false;
  }

  return { copied, openedTab, usedUrlPrefill };
}

export function findExternalTargetById(
  settings: Parameters<typeof getAllExternalTargets>[0],
  targetId: string
): ExternalBridgeTarget | undefined {
  return getAllExternalTargets(settings).find((t) => t.id === targetId);
}

/**
 * Plays a gentle, subtle 2-note Web Audio API completion chime (zero audio asset downloads).
 */
export function playSoftCompletionChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, dur: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    playTone(587.33, now, 0.16, 0.045); // D5
    playTone(880.0, now + 0.09, 0.22, 0.035); // A5
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore audio context restrictions
  }
}
