/*
 * What an answer is about. The AI also gets the page around a highlight, and without these words it explained the page
 * instead of the few words that were marked. Every prompt says three things: which words are the subject, that the
 * page is background, and that a typed question comes before any preset.
 */

/** Round the highlighted words where they stand in the text of the page */
export const MARK_OPEN = '⟦';
export const MARK_CLOSE = '⟧';

export const markRange = (text: string, start: number, end: number): string =>
  start >= 0 && end > start && end <= text.length
    ? `${text.slice(0, start)}${MARK_OPEN}${text.slice(start, end)}${MARK_CLOSE}${text.slice(end)}`
    : text;

/** Marks words that stand in the text exactly once. Spaces and line breaks may differ. */
export function markOnce(text: string, words: string): string {
  const parts = words.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return text;
  const pattern = new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g');
  const found = [...text.matchAll(pattern)];
  return found.length === 1 ? markRange(text, found[0].index, found[0].index + found[0][0].length) : text;
}

export const backgroundNote = (background: string): string =>
  'This is only here so that you can understand the highlighted text. It is not the subject, and nobody asked about the rest of it.' +
  (background.includes(MARK_OPEN)
    ? ` The highlighted text stands between ${MARK_OPEN} and ${MARK_CLOSE}. Do not copy these marks.`
    : '');

const LONGEST_REPEATED = 400;

/** Names the subject once more, right beside the question */
export function subjectLine(subject: string): string {
  const words = subject.replace(/\s+/g, ' ').trim();
  return words.length <= LONGEST_REPEATED
    ? `The highlighted text is: "${words}"`
    : `The highlighted text is the whole passage from "${words.slice(0, 120).trim()} …" to "… ${words.slice(-120).trim()}"`;
}

export const QUESTION_FOCUS =
  'Answer exactly what the question asks, and begin with that answer. The highlighted text shows what the question is about, and the page around it is only background. If the answer is not in the book, give it from your own knowledge instead of explaining the passage. Match the length to the question: a short question needs a few sentences or bullets, and no section on something it did not ask.';

/** For a question in a new chat that goes without the highlight */
export const BARE_FOCUS =
  'This question stands on its own. No highlighted text and no page of a book go with it, so where the instructions speak of them, there are none. Answer exactly what the question asks, begin with that answer, and use your own knowledge. Match the length to the question.';

export const HIGHLIGHT_FOCUS =
  'The subject is the highlighted text itself, so deal with everything it names. Use the page around it only to see what it refers to: do not explain or retell the rest of the page. Go wider only where the instruction itself asks for it.';

/** Modes may add an extra line, such as an exam point, but only when no preset was chosen. The AI cannot know that by itself. */
export const PRESET_FOCUS =
  'A preset is active, so give only what is asked for here. Stop when that is done, and add no exam point, advice or other closing extra.';
