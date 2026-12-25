import type { OcrWordBox } from '../types';

/** A line of recognised words. `endsParagraph` leaves an empty line after it. */
export interface OcrLine {
  words: OcrWordBox[];
  endsParagraph: boolean;
}

const LETTERS = /[\p{L}\p{N}]/u;
const LINE_HYPHEN = /^(.*\p{L})[-‐‑­]$/u;

/** Marks that dust, rules and pictures leave behind: no letters and no confidence. */
export function isJunkWord(word: Pick<OcrWordBox, 'text' | 'confidence'>): boolean {
  // A long, ordinary word is kept however unsure the reading is: a missing word cannot be noticed.
  if (/^\p{L}{6,}[.,:;]?$/u.test(word.text) && /[aeiouy]/i.test(word.text)) return false;
  if (word.confidence < 12) return true;
  if (LETTERS.test(word.text)) return word.confidence < 30 && word.text.length <= 2;
  return word.confidence < 45 && !/^[•●▪\-–—+=<>≤≥±→%()]$/.test(word.text);
}

/**
 * The text of the page from its words, joining words that were split at the end of a line.
 * The boxes keep both halves, so `findOcrWord` allows for the hyphen that is gone here.
 */
export function textOfLines(lines: readonly OcrLine[]): string {
  let text = '';
  lines.forEach((line, i) => {
    const words = line.words.map((w) => w.text);
    const next = lines[i + 1]?.words[0]?.text;
    const last = words[words.length - 1] ?? '';
    const split = next && /^\p{Ll}/u.test(next) ? LINE_HYPHEN.exec(last) : null;
    if (split) {
      words[words.length - 1] = split[1];
      text += words.join(' ');
    } else {
      text += words.join(' ') + (line.endsParagraph ? '\n\n' : '\n');
    }
  });
  return text.trim();
}

/** Where a recognised word stands in the text of its page, or -1. */
export function findOcrWord(
  text: string,
  word: string,
  from: number
): { start: number; end: number } | null {
  // A word that is not close by was dropped or reworded. Jumping far ahead would lose all the rest.
  const near = (part: string) => {
    const at = text.indexOf(part, from);
    return at >= 0 && at - from <= 400 ? { start: at, end: at + part.length } : null;
  };
  const whole = near(word);
  const split = LINE_HYPHEN.exec(word);
  const joined = split ? near(split[1]) : null;
  if (whole && joined) return whole.start <= joined.start ? whole : joined;
  return whole ?? joined;
}

/** Answers sometimes arrive inside a code fence, which would show as code. */
export function unfence(text: string): string {
  const inner = /^\s*```[a-z]*\s*\n([\s\S]*?)\n```\s*$/i.exec(text);
  return (inner ? inner[1] : text).trim();
}

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Gives the words found on the page the better spelling of the AI's text, so what is selected on
 * the page matches what the AI read. Places never change, and a word only changes where the words
 * around it agree and both sides have the same number of words in between.
 */
export function alignWordsToText(words: readonly OcrWordBox[], text: string): OcrWordBox[] {
  const spoken = text
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ')
    .replace(/[|*_`#]+/g, ' ')
    .split(/\s+/)
    .filter((t) => bare(t));
  const a = words.map((w) => bare(w.text));
  const b = spoken.map(bare);
  if (!a.length || !b.length || a.length * b.length > 9_000_000) return [...words];

  const wide = b.length + 1;
  const best = new Uint16Array((a.length + 1) * wide);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i * wide + j] =
        a[i] && a[i] === b[j]
          ? best[(i + 1) * wide + j + 1] + 1
          : Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1]);
    }
  }

  const out = words.map((w) => ({ ...w }));
  let fromA = 0;
  let fromB = 0;
  const fill = (toA: number, toB: number) => {
    const count = toA - fromA;
    if (count > 0 && count <= 4 && count === toB - fromB) {
      for (let k = 0; k < count; k++) out[fromA + k].text = spoken[fromB + k];
    }
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] && a[i] === b[j]) {
      fill(i, j);
      out[i].text = spoken[j];
      fromA = ++i;
      fromB = ++j;
    } else if (best[(i + 1) * wide + j] >= best[i * wide + j + 1]) i++;
    else j++;
  }
  fill(a.length, b.length);
  return out;
}

/** Letters that mean nothing: fonts without a proper letter table give these instead of words. */
const ODD_LETTER = /[\uE000-\uF8FF\uFFFD\p{Cc}]/gu;

/**
 * How many usable letters the page's own text has. Text that is mostly odd symbols counts as none,
 * so such a page is offered for OCR like a scan.
 */
export function countReadable(text: string): number {
  const letters = text.replace(/\s+/g, '');
  const odd = letters.match(ODD_LETTER)?.length ?? 0;
  return odd > letters.length * 0.3 ? 0 : letters.length - odd;
}

const UNIT = /^\d+(?:[.,]\d+)?(?:m?cg|mg|kg|ng|pg|ml|dl|cl|mm|cm|nm|k?cal|k?pa|mm?ol|[munp]mol|hrs?|mins?|secs?|days?|weeks?|months?|years?|times?|st|nd|rd|th|bpm|rpm|mhz|khz|hz|gy|sv|iu|units?|fold)s?$/i;

/** True for a "word" no printer would set: `c0nditi0n`, `HEARtJ`, `BLOOD7TEST`. */
function isMisread(token: string): boolean {
  const word = token.replace(/^[("'“‘[]+|[)"'”’\].,:;!?]+$/g, '');
  if (!word) return token.length > 2;
  if (!LETTERS.test(word)) return /[~^\\|{}`_¬¦«»]/.test(word);
  if (/https?:|www\.|@/.test(word) || UNIT.test(word)) return false;
  // Drug, gene and blood test names mix capitals and digits (HbA1c, IL-6, CD4, FEV1), small letters rarely.
  if (/\p{Ll}\d+\p{Ll}/u.test(word) || /^\d\p{Ll}{3,}$/u.test(word) || /\p{Ll}{3,}\d\p{Ll}*$/u.test(word)) return true;
  if (/\p{L}[~^\\|{}`_¬¦«»$"!?<>=]+\p{L}/u.test(word) || /^[$~^\\|{}`_]\p{L}/u.test(word)) return true;
  if (/^\p{Lu}{3,}\d\p{Lu}{3,}$/u.test(word) || /\p{Lu}{3,}\p{Ll}\p{Lu}/u.test(word)) return true;
  if (/\p{Ll}{2,}\p{Lu}{2,}\p{Ll}*/u.test(word)) return true;
  return /^[bcdfghjklmnpqrstvwxz]{5,}$/.test(word);
}

const POOR_SHARE = 0.04;

/** How much of a page's text looks like the leftovers of a bad scan, from 0 to 1. */
export function misreadShare(text: string): number {
  const tokens = text.split(/\s+/).filter(Boolean);
  return tokens.length ? tokens.filter(isMisread).length / tokens.length : 0;
}

/** Text that was read badly by whoever made the file. Too few words are not enough to judge. */
export function looksMisread(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean).length;
  return words >= 25 && misreadShare(text) >= POOR_SHARE;
}

const plainWords = (text: string) =>
  text.split(/\s+/).filter((t) => /\p{L}{3,}/u.test(t) && !isMisread(t)).length;

/** Whether a new reading of a page should take the place of the text already in the file. */
export function readsBetter(fresh: string, own: string): boolean {
  if (countReadable(own) < 20) return true;
  return plainWords(fresh) >= plainWords(own) * 0.8 && misreadShare(fresh) <= misreadShare(own) + 0.02;
}
