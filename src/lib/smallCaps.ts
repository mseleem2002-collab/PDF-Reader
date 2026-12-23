/**
 * Small-capital headings, such as "CLASSIFICATION" with a taller first letter. PDFs often store their
 * letters in a muddled case ("clASSIfICatIoN"). The printed size tells the truth: tall letters are real
 * capitals and short ones are lower case.
 */

interface PdfTextItem {
  str?: string;
  fontName?: string;
  width?: number;
  transform?: number[];
}

interface Run {
  index: number;
  text: string;
  font: string;
  size: number;
  x: number;
  end: number;
  baseline: number;
}

const upper = (text: string) => text.replace(/[a-z]/g, (ch) => ch.toUpperCase());
const lower = (text: string) => text.replace(/[A-Z]/g, (ch) => ch.toLowerCase());

/** Corrected text of every small-capital piece, by its index in `items`. Lengths never change. */
export function readSmallCaps(items: readonly unknown[]): Map<number, string> {
  const fixed = new Map<number, string>();
  let line: Run[] = [];

  const flush = () => {
    const runs = line;
    line = [];
    const tall = Math.max(...runs.map((r) => r.size));
    const isShort = (r: Run) => r.size < tall * 0.92;
    // The mark of small capitals: a tall letter with a shorter one directly after it, in the same word
    const isSmallCaps = runs.some((run, i) => {
      const next = runs[i + 1];
      return (
        next && !isShort(run) && isShort(next) && next.size > tall * 0.6 &&
        /[A-Za-z]$/.test(run.text) && /^[A-Za-z]/.test(next.text) &&
        Math.abs(next.x - run.end) < tall * 0.12
      );
    });
    if (!isSmallCaps) return;
    for (const run of runs) fixed.set(run.index, isShort(run) ? lower(run.text) : upper(run.text));
  };

  items.forEach((raw, index) => {
    const { str, fontName, width, transform: t } = (raw ?? {}) as PdfTextItem;
    if (!str?.trim() || !fontName || !Array.isArray(t) || t.length < 6) return;
    if (Math.abs(t[1]) > 1e-3 || Math.abs(t[2]) > 1e-3) return;
    const run: Run = {
      index, text: str, font: fontName, size: Math.abs(t[3]), x: t[4], end: t[4] + (width ?? 0), baseline: t[5],
    };
    const last = line[line.length - 1];
    if (last && (last.font !== run.font || Math.abs(last.baseline - run.baseline) > run.size * 0.06)) flush();
    line.push(run);
  });
  if (line.length > 0) flush();
  return fixed;
}
