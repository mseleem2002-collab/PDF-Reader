import type { AppSettings, RelayPresenceStatus } from '../types';
import { runVisionOcrRequest } from './aiPipeline';
import { askOnce } from './askOnce';
import { unfence } from './ocrText';
import { getActiveAgentId, inferModelCapabilities, parseAgentId } from './settings';

/** Correcting text that was read badly from a scan, with the AI the reader has picked. */

const RULES = `- Repair misread letters and words (0 for o, 1 for l, rn for m), words that were cut or run together, and lines in the wrong order. Remove stray marks.
- Set it out clearly: headings on their own line, "- " before list items, " | " between the cells of a table row.
- Keep the author's own words. Do not add, explain, shorten or reword anything, and do not use outside knowledge to complete it.
- Never change a number, dose, unit or drug name unless the misread letters leave no doubt. Write [unclear] where you cannot tell.
- Leave out page numbers, website or channel stamps, and scraps of handwriting.
Reply with the corrected text alone: no introduction, no notes and no code fence.`;

const textPrompt = (text: string, around: string) => `A scanner program read the TEXT below from a page of a medical book and made mistakes. Correct it.
${RULES}
${around ? `\nThe words around it on the page, only to help you understand it. Do not include them in your reply:\n<<<\n${around}\n>>>\n` : ''}
TEXT:
<<<
${text}
>>>`;

const picturePrompt = (text: string) => `The picture shows part of a page of a medical book. Write down its printed text exactly as printed.
${RULES}
${text ? `\nA scanner program read the marked words as follows, with mistakes. The picture may show a little more at its edges. Give only the part that belongs to these words, corrected from the picture:\n<<<\n${text}\n>>>` : ''}`;

/**
 * Settings under which a model that can see will answer, or null when the words must be corrected
 * as text. The PC relay cannot send pictures. The Vision model from Settings only steps in when
 * the relay is off.
 */
export function settingsForPictures(settings: AppSettings, relayPresence: RelayPresenceStatus): AppSettings | null {
  const prefs = settings.preferences;
  const sees = (id: string) => {
    const agent = parseAgentId(id);
    if (agent?.category !== 'api') return false;
    const provider = prefs.providers.find((p) => p.id === agent.providerId && p.enabled);
    return Boolean(provider?.apiKey?.trim() && inferModelCapabilities(provider.kind, agent.modelId).supportsVision);
  };
  const only = (visionAgentId: string): AppSettings => ({
    ...settings,
    preferences: { ...prefs, visionAgentId, activeAgentId: visionAgentId, fallback: { ...prefs.fallback, enabled: false } },
  });
  const active = getActiveAgentId(settings);
  if (parseAgentId(active)?.category === 'api') return sees(active) ? only(active) : null;
  return relayPresence === 'offline' && sees(prefs.visionAgentId) ? only(prefs.visionAgentId) : null;
}

const lettersIn = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '').length;

/** Numbers that are in one text and not in the other, so the reader can check them on the page. */
export function changedNumbers(before: string, after: string): string[] {
  const numbers = (text: string) => new Set(text.match(/(?<![\p{L}\d])\d+(?:[.,]\d+)*(?![\p{L}\d])/gu) ?? []);
  const [a, b] = [numbers(before), numbers(after)];
  return [...[...b].filter((n) => !a.has(n)), ...[...a].filter((n) => !b.has(n))];
}

export interface FixedText {
  text: string;
  engine: string | null;
  /** Numbers that differ from the first reading. */
  numbers: string[];
}

export async function fixText(params: {
  settings: AppSettings;
  relayPresence: RelayPresenceStatus;
  text: string;
  around?: string;
  /** Called only when a model that can see will answer. */
  picture?: () => Promise<string | null>;
  key: string;
  signal: AbortSignal;
  onStatus: (message: string) => void;
}): Promise<FixedText> {
  const { settings, relayPresence, text, around = '', picture, key, signal, onStatus } = params;
  const withPictures = picture ? settingsForPictures(settings, relayPresence) : null;
  const imageDataUrl = withPictures ? await picture?.() : null;
  signal.throwIfAborted();

  let fixed: string;
  let engine: string | null;
  if (withPictures && imageDataUrl) {
    onStatus('Reading the page…');
    const answer = await runVisionOcrRequest({
      settings: withPictures,
      imageDataUrl,
      instruction: picturePrompt(text),
      signal,
    });
    fixed = unfence(answer.text);
    engine = answer.agentLabel;
  } else {
    if (!text.trim()) throw new Error('There are no words here to correct.');
    const answer = await askOnce({
      settings,
      relayPresence,
      prompt: textPrompt(text, around),
      key: `fix:${key}`,
      title: 'Text correction',
      tier: 'standard',
      signal,
      onStatus,
    });
    fixed = answer.text;
    engine = answer.engine;
  }
  signal.throwIfAborted();
  if (!fixed) throw new Error('The AI sent back an empty answer. Nothing was changed.');
  // A correction is about as long as the text. Anything else is an explanation, or half an answer.
  const [was, now] = [lettersIn(text), lettersIn(fixed)];
  if (was > 0 && (now > was * 1.8 + 60 || (was > 80 && now < was * 0.45))) {
    throw new Error('The AI answered with something other than a correction. Nothing was changed.');
  }
  return { text: fixed, engine, numbers: text.trim() ? changedNumbers(text, fixed) : [] };
}
