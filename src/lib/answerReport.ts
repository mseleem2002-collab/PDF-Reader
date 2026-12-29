import type { AnswerOrigin, AnswerSetup, ChatMessage, ChatMessageVersion, ContextRadiusOption, RelaySessionReceipt, SendMessageOptions } from '../types';
import { formatCompactModelName, formatCostUsd } from './modelCapabilities';
import { getPresetLabels, quoteWholeAnswer, type QuestionPreset } from './presets';
import { formatThinkingLabel, type ResolvedRoutePlan } from './smartRouter';
import type { Rework } from './reworks';
import { formatMoment } from './time';

/** The three ways to have an answer reworked. Each is a new question about the whole answer. */
export const REWORKS: Record<Rework, { label: string; title: string; shownAs: string; text: string; presets: string[]; brief: boolean }> = {
  elaborate: {
    label: 'Elaborate',
    shownAs: 'This answer, elaborated',
    title: 'More information and a clearer explanation, without filler',
    text: 'Elaborate on this answer: clear up what is hard to follow and add what I still need to know, without filler.',
    presets: ['elaborate'],
    brief: false,
  },
  simpler: {
    label: 'Simpler',
    shownAs: 'This answer in simpler words',
    title: 'The same answer in simpler, plain English',
    text: 'Re-explain this in simpler, plain English.',
    presets: ['simplify'],
    brief: false,
  },
  brief: {
    label: 'Brief',
    shownAs: 'This answer in brief',
    title: 'A short version of this answer',
    text: 'Give me a brief version of this answer: only what matters most, in one or two short sentences of 40 words at most together. No list.',
    presets: [],
    brief: true,
  },
};

export const reworkRequest = (rework: Rework, msg: ChatMessage): { text: string; options: SendMessageOptions } => {
  const { text, presets, brief } = REWORKS[rework];
  return {
    text,
    options: { presets, briefMode: brief, modeId: msg.modeId, quotedText: quoteWholeAnswer(msg.text) || undefined, quotedMessageId: msg.id, rework: { of: msg.id, as: rework } },
  };
};

export const READS_NOTHING = 'Nothing, only your question';

export const READS: Record<ContextRadiusOption, string> = {
  highlight_only: 'Only the highlight',
  tight: 'The lines around it',
  standard: 'This page',
  wide: 'Neighbouring pages too',
};

const withThinking = (model: string, thinking: string | null | undefined) =>
  thinking && /^(minimal|low|medium|high|xhigh)$/i.test(thinking) ? `${model} (${formatThinkingLabel(thinking)})` : model;

function pickedLabel(plan: ResolvedRoutePlan): string {
  if (plan.effectiveAgentId === 'auto:chain') return 'Auto Chain';
  if (!plan.effectiveAgentId.startsWith('relay:')) {
    return withThinking(formatCompactModelName(plan.effectiveAgentId.split(':').slice(2).join(':')), plan.directThinkingLevel);
  }
  const model = plan.requestedRelayModel;
  if (model === 'extension_default' || model === 'tab_default' || model === 'pc_default') return 'PC Relay · whatever Gemini was set to';
  return withThinking(`PC Relay · ${formatCompactModelName('', model)}`, plan.requestedRelayThinking);
}

export function answerOrigin({ options, newChat, bare, carried, plan, webSearch, reads, startedAt, endedAt, setup }: {
  setup?: AnswerSetup;
  options: SendMessageOptions | undefined;
  newChat: boolean;
  bare: boolean;
  carried: boolean;
  plan: ResolvedRoutePlan;
  webSearch: boolean;
  reads: ContextRadiusOption;
  startedAt: number;
  endedAt: number;
}): AnswerOrigin {
  const via: AnswerOrigin['via'] =
    options?.routingTag === 'try_next_chain' ? 'next_model'
      : !options?.targetMessageId ? 'first'
        : options.routingTag === 'upgrade' ? 'stronger'
          : options.disableFallback ? 'first_choice' : 'rerun';
  return {
    via,
    picked: pickedLabel(plan),
    webSearch,
    ...(newChat ? { newChat: true } : {}),
    ...(bare ? { bare: true } : { reads }),
    ...(carried ? { carried: true } : {}),
    tookMs: endedAt - startedAt,
    ...(setup ? { setup } : {}),
  };
}

const VIA: Record<AnswerOrigin['via'], string> = {
  first: 'The first answer to your question',
  rerun: 'You ran the question again',
  stronger: 'You asked a stronger model',
  first_choice: 'You asked your first choice again',
  next_model: 'You tried the next model after a failure',
};

const SESSION: Record<RelaySessionReceipt['sessionAction'], string> = {
  reused: 'Went on in the same Gemini chat',
  handoff_new_chat: 'A new Gemini chat',
  fresh_stateless: 'A new Gemini chat',
  upgraded_in_place: 'Revised in the same Gemini chat',
};

const SESSION_WHY: Partial<Record<NonNullable<RelaySessionReceipt['sessionReason']>, string>> = {
  no_saved_session: 'none was open',
  id_mismatch: 'the open one was at another answer',
  thread_changed: 'the open one belonged to another highlight',
  tab_missing: 'its tab was closed',
  no_dom_turns: 'the open one showed no answer',
  turn_cap: 'the open one was full',
  provider_switched: 'another model had answered in between',
  missing_metadata: 'it was not known which one to go on in',
};

function took(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Everything that is known about how an answer came about, in plain words. What was not recorded is left out. */
export function answerReport(
  version: ChatMessageVersion,
  index: number,
  presets?: readonly QuestionPreset[]
): Array<[name: string, value: string]> {
  const { origin, relaySession, failoverTrail, tokens } = version;
  const isRelay = version.providerId === 'pc_relay' || version.agentId === 'relay:gemini_web' || version.costTier === 'relay';
  const via = origin?.via ?? (
    version.routingMode === 'upgrade' ? 'stronger'
      : version.routingMode === 'manual_jump' ? 'rerun'
        : version.routingMode === 'try_next_chain' ? 'next_model' : index === 0 ? 'first' : 'rerun'
  );
  const setup = origin?.setup;
  const labels = getPresetLabels(version.presets, presets);
  const why = relaySession?.sessionReason && SESSION_WHY[relaySession.sessionReason];
  const rows: Array<[string, string | undefined | false]> = [
    ['Why', VIA[via]],
    ['You asked', origin?.picked],
    ['Answered by', isRelay
      ? withThinking(`PC Relay · ${version.model.replace(/^PC Relay\s*·\s*/i, '').trim() || 'not reported'}`, version.thinking)
      : withThinking(`${version.provider} · ${version.model}`, version.thinking)],
    ['On the way', (failoverTrail?.length ?? 0) > 1 &&
      failoverTrail!.map((s, i) => (i < failoverTrail!.length - 1 && s.reason ? `${s.label} (${s.reason})` : s.label)).join(' → ')],
    ['Mode', version.modeName && [version.modeName, setup?.modeEdited && 'with your own changes', setup?.modeChanged && 'changed since the answer before'].filter(Boolean).join(', ')],
    ['Preset', labels.length > 0 && [
      labels.join(', '),
      setup?.presetsAs === 'short' && 'sent as a short question (Simple presets on)',
      setup?.presetsAs === 'full' && 'sent with its full instructions',
      setup?.editedPresets && 'with your own changes',
    ].filter(Boolean).join(', ')],
    ['Length', version.briefMode === undefined ? undefined : version.briefMode ? 'Brief' : 'Normal'],
    ['It read', origin?.bare ? READS_NOTHING : origin?.reads && [
      READS[origin.reads],
      setup?.pages,
      setup?.contextChars && `${setup.contextChars.toLocaleString()} letters around the highlight`,
      setup?.pictures && (setup.pictures === 1 ? '1 picture' : `${setup.pictures} pictures`),
    ].filter(Boolean).join(', ')],
    ['Topic', setup?.topic],
    ['Earlier messages', setup?.earlier === undefined ? undefined
      : setup.earlier === 0 ? 'None' : `${setup.earlier}${setup.earlierCut ? ', the long ones shortened' : ''}`],
    ['Your settings', setup?.custom?.join('. ')],
    ['Web search', origin?.webSearch === undefined ? undefined : origin.webSearch ? 'On' : 'Off'],
    ['Chat', [
      origin?.newChat && 'Without the earlier messages',
      origin?.carried && 'With what you brought in from a separate chat',
      relaySession && `${SESSION[relaySession.sessionAction]}${why ? `, because ${why}` : ''}`,
    ].filter(Boolean).join('. ')],
    ['When', [formatMoment(version.createdAt), origin?.tookMs !== undefined && `took ${took(origin.tookMs)}`].filter(Boolean).join(', ')],
    ['App version', setup?.app],
    ['Cost', !isRelay && tokens && Boolean(tokens.input || tokens.output) &&
      `${formatCostUsd(version.estimatedCostUsd, version.costTier)}. Tokens: ${tokens.input.toLocaleString()} in (${tokens.cached.toLocaleString()} reused), ${tokens.thinking.toLocaleString()} thinking, ${tokens.output.toLocaleString()} out`],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}
