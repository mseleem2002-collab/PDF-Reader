/** `phrase`: the words as typed, in that order. `all`: every word, in any order. `any`: at least one of them. */
export type WordMatch = 'phrase' | 'all' | 'any';

/** What to look for. Made once for each search, so its identity tells a page when to look again. */
export interface SearchWords {
  terms: readonly string[];
  match: WordMatch;
  /** "in" does not find "insulin" */
  whole: boolean;
}

/** Of one word on one page. The list of results and the marks on the page must count alike. */
export const MOST_ON_PAGE = 25;

/** A found place: from `at`, `length` letters long */
export type Found = readonly [at: number, length: number];

const LOOKALIKES: Record<string, string> = { '\u00a0': ' ', '‘': "'", '’': "'", '“': '"', '”': '"', '‐': '-', '‑': '-', '–': '-', '—': '-', '−': '-' };

/** Small letters without accents, and plain quotes and dashes. Always as long as the text, so places in it stay right. */
export const fold = (text: string): string =>
  text.replace(/[^\n -~]/g, (letter) => {
    if (LOOKALIKES[letter]) return LOOKALIKES[letter];
    const base = letter.normalize('NFD')[0].toLowerCase();
    return base.length === 1 ? base : letter;
  }).toLowerCase();

export function readWords(query: string, match: WordMatch, whole: boolean): SearchWords | null {
  const wanted = fold(query).trim().replace(/\s+/g, ' ');
  if (!wanted) return null;
  return { terms: match === 'phrase' ? [wanted] : [...new Set(wanted.split(' '))], match, whole };
}

const isLetter = (letter: string | undefined) => letter !== undefined && /[\p{L}\p{N}]/u.test(letter);

/** Every place where one of the words stands, in order. `folded` must come from `fold`. */
export function findTerms(folded: string, { terms, whole }: SearchWords, most = Infinity): Found[] {
  const found: Found[] = [];
  for (const term of terms) {
    let count = 0;
    for (let at = folded.indexOf(term); at !== -1 && count < most; at = folded.indexOf(term, at + term.length)) {
      if (whole && ((isLetter(term[0]) && isLetter(folded[at - 1])) || (isLetter(term.at(-1)) && isLetter(folded[at + term.length])))) continue;
      found.push([at, term.length]);
      count++;
    }
  }
  return terms.length === 1 ? found : found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
}

const wordAt = (folded: string, [at, length]: Found) => folded.slice(at, at + length);

/** Where the most of the wanted words stand closest together, as a place in `found`. -1 when the text does not count as found. */
export function bestPlace(folded: string, found: readonly Found[], { terms, match }: SearchWords): number {
  if (found.length === 0) return -1;
  if (terms.length === 1) return 0;
  const wanted = match === 'all' ? terms.length : new Set(found.map((f) => wordAt(folded, f))).size;
  const inside = new Map<string, number>();
  let best = -1;
  let shortest = Infinity;
  let first = 0;
  for (const place of found) {
    const word = wordAt(folded, place);
    inside.set(word, (inside.get(word) ?? 0) + 1);
    while (inside.size === wanted) {
      const span = place[0] + place[1] - found[first][0];
      if (span < shortest) [shortest, best] = [span, first];
      const leaving = wordAt(folded, found[first++]);
      const left = inside.get(leaving)! - 1;
      if (left) inside.set(leaving, left);
      else inside.delete(leaving);
    }
  }
  return best;
}

export interface Snippet {
  text: string;
  /** The found words in it */
  marks: Found[];
}

/** A piece of the text around a place, with every wanted word in it marked */
export function snippetAt(text: string, folded: string, at: number, words: SearchWords, before = 48, after = 130): Snippet {
  const start = at <= before ? 0 : at - before;
  const end = Math.min(text.length, at + after);
  const head = start > 0 ? '…' : '';
  const marks: Found[] = [];
  let free = 0;
  // Taken from a little around the piece, so a word cut off at its edge is not taken for a whole one
  const from = Math.max(0, start - 1);
  for (const [place, length] of findTerms(folded.slice(from, end + 1), words)) {
    const inPiece = place + from - start;
    if (inPiece < free || inPiece + length > end - start) continue;
    marks.push([inPiece + head.length, length]);
    free = inPiece + length;
  }
  return { text: `${head}${text.slice(start, end)}${end < text.length ? '…' : ''}`, marks };
}
