import { modeForMessage } from './modes';
import { askPlainly, formatUserTurnForApi, hashPrompt } from './presets';
import { getActiveMessageVersion } from './smartRouter';
import type { ChatMessage, PcRelaySettings, RelaySessionAction, RelaySessionReason } from '../types';

export interface RelayTurn {
  threadKey: string;
  /** Current saved branch, excluding the pending question for a normal send. */
  messages: ChatMessage[];
  /** Exactly the turns before the question, including for an older upgrade. */
  history: ChatMessage[];
  /** Those of the history that come from separate chats the reader brought in */
  carried?: readonly string[];
  /** The open Gemini chat does not hold what this question needs, so a new one gets the transcript */
  needsNewSession?: boolean;
  question: ChatMessage | undefined;
  /** What the chat is about, said again with every follow-up so that a long chat does not drift */
  subject?: string;
  replyMessageId: string;
  isUpgrade: boolean;
  /** Without the highlight and the page */
  bare?: boolean;
  studyLens: string;
  /** The Mode of this question and its full text, for a chat that was opened with another one */
  mode?: { id: string; text: string };
  /** What Brief means, for a chat that began without it */
  briefText?: string;
  briefMode: boolean;
  useWebSearch: boolean;
}

const MOST_OF_NEWEST = 6000;
const MOST_OF_OLDER = 2500;

const lineOf = (m: ChatMessage) =>
  [m.quotedText, m.presets?.join(', '), m.text].filter(Boolean).join(' ')
    .replace(/data:image\/[^,\s]+;base64,[a-z0-9+/=]+/gi, '[image]')
    .replace(/\s+/g, ' ').trim();

/** Keeps the beginning and the end, because what a question is about often stands last */
const shorten = (text: string, most: number) =>
  text.length <= most ? text : `${text.slice(0, Math.floor(most * 0.6))} [… middle left out …] ${text.slice(-Math.floor(most * 0.4))}`;

/** The newest messages get the most room: a question nearly always goes on from the last answer */
function transcriptOf(history: ChatMessage[], most: number) {
  const lines: string[] = [];
  let room = most;
  for (const m of history.slice(-20).reverse()) {
    const full = lineOf(m);
    const text = shorten(full, Math.min(room - 20, lines.length < 2 ? MOST_OF_NEWEST : MOST_OF_OLDER));
    // A scrap of an old message helps nobody
    if (room < 220 && text !== full) break;
    lines.unshift(`${m.role === 'model' ? 'Assistant' : 'Reader'}: ${text}`);
    room -= text.length + 12;
    if (room <= 40) break;
  }
  return lines.join('\n');
}

/** Whether a new Gemini chat would get less than the whole conversation */
export const isTranscriptCut = (history: ChatMessage[]): boolean =>
  history.length > 20 || history.reduce((sum, m) => sum + lineOf(m).length + 12, 0) > 11_800 ||
  history.some((m, i) => lineOf(m).length > (i >= history.length - 2 ? MOST_OF_NEWEST : MOST_OF_OLDER));

/** What was brought in from separate chats has a part of its own, so that a long chat never pushes it out */
function compactTranscript(history: ChatMessage[], carried: readonly string[] = []) {
  const extra = history.filter((m) => carried.includes(m.id));
  if (extra.length === 0) return transcriptOf(history, 11_800);
  const main = transcriptOf(history.filter((m) => !carried.includes(m.id)), 7000);
  return `From a separate chat, which the reader wants you to know as well:\n${transcriptOf(extra, 4500)}\n\nThe chat itself:\n${main}`;
}

/** The Mode of the last answer, or of its text, is not the one of this question */
export function isModeChanged(before: ChatMessage | undefined, mode: { id: string; text: string } | undefined): boolean {
  if (!before?.modeId || !mode) return false;
  const text = getActiveMessageVersion(before).origin?.setup?.modeText;
  return before.modeId !== mode.id || (text !== undefined && text !== hashPrompt(mode.text));
}

const OTHER_MODE =
  'Earlier answers in this chat were written in another study mode. Do not copy their wording, level or layout.';

export function relayBasePrompt(prompt: string) {
  // Older saved wrappers can label the already-labelled surrounding_block.
  const clean = prompt.replace(
    /^### Surrounding Context(?:[^\n]*)\n(?:[ \t]*\n)*(?=### Surrounding Context\b)/gim,
    ''
  );
  return `Format quizzes, comparisons and study notes in standard Markdown. Never use interactive Canvas or quiz widgets.\n\n${clean}`;
}

export async function buildRelaySession(turn: RelayTurn, settings: PcRelaySettings) {
  // A retry can leave an unanswered reader message at the end of the branch.
  const parent = turn.messages.findLast(message => message.role === 'model' && !turn.carried?.includes(message.id));
  const latest = !turn.needsNewSession && (!turn.isUpgrade || turn.messages.at(-1)?.id === turn.replyMessageId);
  const receipt = parent?.relaySession;
  const previousWasRelay = parent?.providerId === 'pc_relay' ||
    (!parent?.providerId && Boolean(receipt || parent?.agentId === 'relay:gemini_web' || parent?.costTier === 'relay'));
  const changed = isModeChanged(parent, turn.mode);
  const hasPreset = Boolean(turn.question && askPlainly(turn.question.text, turn.question.presets).presets.length);
  const transcript = settings.sessionMode === 'reuse_active' ? compactTranscript(turn.history, turn.carried) : '';
  // Summary figure is written as SVG code, so only Illustration waits for a real picture.
  const expectsImage = Boolean(turn.question?.presets?.includes('illustration'));
  return {
    // Only the worker knows if the live tab still matches at submission time.
    // Keep job.prompt self-contained for a late rollover or a legacy worker.
    studyLens: turn.studyLens.replace(/\s+/g, ' ').trim(),
    briefMode: turn.briefMode,
    useWebSearch: turn.useWebSearch,
    expectsImage,
    // The extension only names the new Mode, and Gemini cannot know what stands in it
    followUp: turn.question
      ? [
          changed && `### New Study Lens (${turn.studyLens}), in place of the earlier one\n${modeForMessage(turn.mode!.text.trim(), hasPreset, turn.briefMode)}\n${OTHER_MODE}`,
          formatUserTurnForApi({ ...turn.question, subject: turn.subject, bare: turn.bare }),
          turn.briefMode && !parent?.briefMode && turn.briefText?.trim(),
        ].filter(Boolean).join('\n\n')
      : '',
    sessionMode: settings.sessionMode,
    upgradeBehavior: settings.upgradeBehavior,
    chatMode: settings.partitionMode,
    threadKey: turn.threadKey,
    expectedParentMessageId: latest ? parent?.id ?? null : null,
    expectedParentRelayJobId: latest ? receipt?.jobId ?? null : null,
    assistantMessageId: turn.replyMessageId,
    // Older workers use the original field names.
    expectedJobId: latest ? receipt?.jobId ?? null : null,
    replyMessageId: turn.replyMessageId,
    previousWasRelay,
    turnIndex: 1 + turn.history.filter((m) => m.role === 'model').length,
    isUpgrade: turn.isUpgrade,
    isLatest: latest,
    handoffTranscript: transcript && changed ? `${transcript}\n(${OTHER_MODE})` : transcript,
  };
}

// routing_mode is an optional text column. Older clients and workers use a bare
// route string. The v2 worker replaces the envelope with a small receipt.
export function readSessionAction(raw?: string | null): RelaySessionAction | undefined {
  if (!raw?.startsWith('{')) return;
  try {
    const { sessionAction } = JSON.parse(raw);
    if (['reused', 'handoff_new_chat', 'fresh_stateless', 'upgraded_in_place'].includes(sessionAction)) {
      return sessionAction;
    }
  } catch {
    // Legacy route label.
  }
}

export function readSessionReason(raw?: string | null): RelaySessionReason | undefined {
  if (!raw?.startsWith('{')) return;
  try {
    const { sessionReason } = JSON.parse(raw);
    if (['reused', 'no_saved_session', 'id_mismatch', 'thread_changed', 'tab_missing',
      'no_dom_turns', 'turn_cap', 'provider_switched', 'stateless_mode', 'missing_metadata']
      .includes(sessionReason)) return sessionReason;
  } catch {
    // Older workers only return an action.
  }
}
