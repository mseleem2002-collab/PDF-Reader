import { formatUserTurnForApi } from './presets';
import type { ChatMessage, PcRelaySettings, RelaySessionAction } from '../types';

export interface RelayTurn {
  threadKey: string;
  /** Current saved branch, excluding the pending question for a normal send. */
  messages: ChatMessage[];
  /** Exactly the turns before the question, including for an older upgrade. */
  history: ChatMessage[];
  question: ChatMessage | undefined;
  replyMessageId: string;
  versionId?: string;
  isUpgrade: boolean;
  studyLens: string;
  briefMode: boolean;
  useWebSearch: boolean;
}

export async function relayHistoryKey(messages: ChatMessage[]): Promise<string> {
  // Match the branch by its contents too. Edits, deletions and version changes
  // can leave the ID of the last answer unchanged.
  // Force a handoff on HTTP origins where Web Crypto is unavailable.
  if (!globalThis.crypto?.subtle) return '';
  const json = JSON.stringify(messages.map((m) => [
    m.id, m.role, m.text, m.quotedText, m.presets, m.providerId, m.versionId,
  ]));
  const bytes = new TextEncoder().encode(json);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
}

function compactTranscript(history: ChatMessage[]) {
  const lines = history.slice(-20).map((m) => {
    const text = [m.quotedText, m.presets?.join(', '), m.text].filter(Boolean).join(' ')
      .replace(/data:image\/[^,\s]+;base64,[a-z0-9+/=]+/gi, '[image]')
      .replace(/\s+/g, ' ').trim();
    return `${m.role === 'model' ? 'Assistant' : 'Reader'}: ${text.length > 1200 ? text.slice(0, 1199) + '…' : text}`;
  });
  return lines.join('\n').slice(-12000);
}

export function relayBasePrompt(prompt: string) {
  // Older saved wrappers can label the already-labelled surrounding_block.
  const clean = prompt.replace(
    /^### Surrounding Context(?:[^\n]*)\n(?:[ \t]*\n)*(?=### Surrounding Context\b)/gim,
    ''
  );
  return `Format quizzes, comparisons and study notes in standard Markdown. Never use interactive Canvas or quiz widgets.\n\n${clean}`;
}

export async function buildRelaySession(turn: RelayTurn, settings: PcRelaySettings) {
  const parent = turn.messages.at(-1);
  const latest = !turn.isUpgrade || parent?.id === turn.replyMessageId;
  const receipt = parent?.relaySession;
  const previousWasRelay = parent?.role === 'model' && parent.providerId === 'pc_relay';
  const canResume = settings.sessionMode === 'reuse_active' && latest && previousWasRelay &&
    receipt?.historyKey && receipt.historyKey === await relayHistoryKey(turn.messages);
  return {
    // Only the worker knows if the live tab still matches at submission time.
    // Keep job.prompt self-contained for a late rollover or a legacy worker.
    studyLens: turn.studyLens.replace(/\s+/g, ' ').trim(),
    briefMode: turn.briefMode,
    useWebSearch: turn.useWebSearch,
    followUp: turn.question ? formatUserTurnForApi(turn.question) : '',
    sessionMode: settings.sessionMode,
    upgradeBehavior: settings.upgradeBehavior,
    chatMode: settings.partitionMode,
    threadKey: turn.threadKey,
    expectedParentMessageId: canResume ? parent.id : null,
    expectedJobId: canResume ? receipt.jobId : null,
    replyMessageId: turn.replyMessageId,
    previousWasRelay,
    turnIndex: 1 + turn.history.filter((m) => m.role === 'model').length,
    isUpgrade: turn.isUpgrade,
    isLatest: latest,
    handoffTranscript: settings.sessionMode === 'reuse_active' ? compactTranscript(turn.history) : '',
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
