import type { AnswerSetup, AppSettings, ChatMessage, ChatMessageVersion, ResolvedStudyContext, StoredPresetConfig, StudyMode } from '../types';
import { BRIEF_MODE_DIRECTIVE, getBuiltInModeDefault } from './modes';
import { getPresetById, hashPrompt, isBuiltInPresetId, getBuiltInPresetDefault, presetsToApply } from './presets';
import { isModeChanged, isTranscriptCut } from './relaySession';
import { getDefaultPromptWrapper } from './settings';

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

const GEMINI_CHATS = { temporary: '', notebook: 'Asked in your Gemini notebook', bound_rotate: 'Asked in a saved Gemini chat' } as const;

/**
 * What was set when an answer was made, so that answers can be compared later. Anything new that can change an answer
 * belongs here, and in `answerReport` so that the reader sees it. No text of the book may be stored.
 */
export function answerSetup({ settings, mode, text, presets, inFull, brief, context, pictures, history, newGeminiChat, isRelay, usesWrapper, bare }: {
  settings: AppSettings;
  mode: StudyMode;
  text: string;
  presets: readonly string[];
  /** The presets went with their full instructions, not as short questions */
  inFull: boolean;
  brief: boolean;
  context: ResolvedStudyContext;
  pictures: number;
  history: ChatMessage[];
  newGeminiChat: boolean;
  isRelay: boolean;
  /** Main chats on the PC are built with the template from Settings */
  usesWrapper: boolean;
  bare: boolean;
}): AnswerSetup {
  const { pipeline, pcRelay } = settings.preferences;
  const chosen = presetsToApply(presets, text);
  const edited = chosen.filter((id) => {
    const [now, builtIn] = [getPresetById(id), getBuiltInPresetDefault(id)];
    return isBuiltInPresetId(id) && now && builtIn &&
      (now.highlightInstruction !== builtIn.highlightInstruction || now.quoteInstruction !== builtIn.quoteInstruction);
  });
  const builtInMode = getBuiltInModeDefault(mode.id);
  const { wrapper } = pcRelay;
  const custom = [
    brief && pipeline.briefInstruction.trim() && pipeline.briefInstruction.trim() !== BRIEF_MODE_DIRECTIVE.trim() && 'Your own Brief text',
    !(isRelay && usesWrapper) && pipeline.globalSystemAddendum.trim() && 'Your extra instructions',
    !isRelay && pipeline.temperatureMode !== 'default' &&
      `Creativity: ${pipeline.temperatureMode}${pipeline.temperatureMode === 'custom' ? ` ${pipeline.customTemperature}` : ''}`,
    !isRelay && pipeline.maxOutputTokens && `Longest answer: ${pipeline.maxOutputTokens} tokens`,
    isRelay && GEMINI_CHATS[pcRelay.partitionMode],
    isRelay && usesWrapper && !wrapper.includeActiveMode && 'Mode not sent',
    isRelay && usesWrapper && !wrapper.includeSurroundingContext && 'Page not sent',
    isRelay && usesWrapper && !wrapper.includeFormattingRules && 'Formatting rules not sent',
    isRelay && usesWrapper && wrapper.template !== getDefaultPromptWrapper().template && 'Your own order of the prompt',
  ].filter((x): x is string => Boolean(x));

  return {
    app: APP_VERSION,
    modeText: hashPrompt(mode.prompt),
    ...(builtInMode && builtInMode.prompt.trim() !== mode.prompt.trim() ? { modeEdited: true } : {}),
    ...(chosen.length > 0 ? { presetsAs: inFull ? 'full' as const : 'short' as const } : {}),
    ...(edited.length > 0 ? { editedPresets: edited } : {}),
    ...(bare ? {} : { topic: context.topic, pages: context.pageRangeLabel, contextChars: context.contextChars }),
    ...(pictures > 0 && !isRelay ? { pictures } : {}),
    earlier: history.length,
    ...(isRelay && newGeminiChat && isTranscriptCut(history) ? { earlierCut: true } : {}),
    ...(isModeChanged(history.findLast((m) => m.role === 'model'), { id: mode.id, text: mode.prompt }) ? { modeChanged: true } : {}),
    ...(custom.length > 0 ? { custom } : {}),
  };
}

/** The settings and prompts that shape answers, for a backup. No keys, no pairing code and no links. */
export function answerSettings(settings: AppSettings, modes: readonly StudyMode[], presets: readonly StoredPresetConfig[]) {
  const { pcRelay, pipeline, smartRouter, fallback, simplePresets, activeThinking, activeRelayModel } = settings.preferences;
  const { sessionMode, upgradeBehavior, overrideMode, defaultModelChoice, defaultThinkingChoice, partitionMode, boundRotateEvery, wrapper } = pcRelay;
  return {
    appVersion: APP_VERSION,
    activeModeId: settings.activeModeId,
    briefMode: settings.briefMode,
    simplePresets,
    activeThinking,
    activeRelayModel,
    pipeline,
    smartRouter,
    fallback,
    pcRelay: { sessionMode, upgradeBehavior, overrideMode, defaultModelChoice, defaultThinkingChoice, partitionMode, boundRotateEvery, wrapper },
    modes: modes.map((m) => ({ ...m, textId: hashPrompt(m.prompt) })),
    presets,
  };
}

/** A check-up of the answers is due after this many new ones, or after this long if there are enough to learn from */
const CHECK_AFTER_ANSWERS = 150;
const CHECK_AFTER_DAYS = 28;
const FEWEST_ANSWERS = 40;
const DAY = 86_400_000;
const CHECKED_KEY = 'marginmd_answers_checked_at';
const REMINDED_KEY = 'marginmd_answers_reminded_at';

const readTime = (key: string) => {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
};
const writeTime = (key: string, at: number) => {
  try {
    localStorage.setItem(key, String(at));
  } catch {
    // Only a reminder is lost
  }
};

export const markAnswersChecked = () => writeTime(CHECKED_KEY, Date.now());

/** How many answers there are since the last backup, if it is time to look at them again. At most once a week. */
export function answersToCheck(threads: ReadonlyArray<{ messages: ChatMessage[] }>, now = Date.now()): number {
  // The first check-up was made from the backup of this day
  const since = Math.max(readTime(CHECKED_KEY), Date.UTC(2026, 11, 28, 23));
  if (now - readTime(REMINDED_KEY) < 7 * DAY) return 0;
  const madeSince = (m: ChatMessage) =>
    m.role !== 'model' ? 0 : ((m.versions ?? [{ createdAt: m.timestamp }]) as Pick<ChatMessageVersion, 'createdAt'>[]).filter((v) => v.createdAt > since).length;
  const count = threads.reduce((sum, t) => sum + t.messages.reduce((n, m) => n + madeSince(m), 0), 0);
  const isDue = count >= CHECK_AFTER_ANSWERS || (count >= FEWEST_ANSWERS && now - since >= CHECK_AFTER_DAYS * DAY);
  if (isDue) writeTime(REMINDED_KEY, now);
  return isDue ? count : 0;
}
