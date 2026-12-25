/**
 * The writing inside a big note is a small, fixed set of HTML. Everything else is dropped, whether it was pasted,
 * imported or synced, so a note can never run code. A new kind of formatting must be added here, or it is lost.
 */

/** Seen on light and dark backgrounds alike, so they are see-through */
export const HILITES = [
  ['Yellow', 'rgba(250, 204, 21, 0.4)'],
  ['Green', 'rgba(74, 222, 128, 0.4)'],
  ['Pink', 'rgba(244, 114, 182, 0.4)'],
  ['Blue', 'rgba(56, 189, 248, 0.4)'],
  ['Orange', 'rgba(251, 146, 60, 0.45)'],
  ['Purple', 'rgba(192, 132, 252, 0.4)'],
] as const;

/** `index.css` gives each a lighter version for dark mode */
export const TEXT_COLORS = [
  ['Red', 'rgb(220, 38, 38)'],
  ['Orange', 'rgb(194, 65, 12)'],
  ['Green', 'rgb(21, 128, 61)'],
  ['Blue', 'rgb(29, 78, 216)'],
  ['Purple', 'rgb(126, 34, 206)'],
  ['Grey', 'rgb(107, 114, 128)'],
] as const;

/** Zero-width space */
export const CURSOR_HOLD = '\u200b';

/** The browser's own numbers for text size. 3 is normal. */
export const TEXT_SIZES = [
  ['Small', '2'],
  ['Normal', '3'],
  ['Large', '5'],
  ['Huge', '6'],
] as const;

const KEPT: Record<string, string> = {
  B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', SUB: 'sub', SUP: 'sup',
  UL: 'ul', OL: 'ol', LI: 'li', BR: 'br', HR: 'hr', P: 'div', DIV: 'div',
  TABLE: 'table', THEAD: 'tbody', TBODY: 'tbody', TFOOT: 'tbody', TR: 'tr', TD: 'td', TH: 'th', CAPTION: 'caption',
  H1: 'h3', H2: 'h3', H3: 'h3', H4: 'h4', H5: 'h4', H6: 'h4',
  // Set in from the left
  BLOCKQUOTE: 'blockquote',
};
const DROPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'NOSCRIPT', 'TITLE', 'HEAD', 'META', 'LINK', 'SVG', 'MATH']);
const BLOCKS = new Set(['DIV', 'H3', 'H4', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'HR', 'TABLE', 'TR', 'CAPTION']);
const ALIGNED = new Set(['div', 'h3', 'h4', 'li', 'td', 'th']);

const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).join();

const known = (colors: ReadonlyArray<readonly [string, string]>, color: string | undefined): string | null =>
  (color && colors.find(([, c]) => rgb(c) === rgb(color))?.[1]) || null;

function copyInto(target: HTMLElement, source: Node, doc: Document): void {
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.append((child.nodeValue ?? '').replaceAll(CURSOR_HOLD, ''));
      continue;
    }
    if (!(child.nodeType === Node.ELEMENT_NODE) || DROPPED.has(child.nodeName.toUpperCase())) continue;
    const el = child as HTMLElement;
    let into = target;
    const wrap = (tag: string) => {
      const next = doc.createElement(tag);
      into.append(next);
      into = next;
      return next;
    };
    const tag = KEPT[el.nodeName.toUpperCase()];
    if (tag) {
      const made = wrap(tag);
      const align = el.style?.textAlign || el.getAttribute('align');
      if (ALIGNED.has(tag) && (align === 'center' || align === 'right')) made.style.textAlign = align;
      if (tag === 'td' || tag === 'th') {
        for (const span of ['colspan', 'rowspan']) {
          const cells = Number(el.getAttribute(span));
          if (cells > 1 && cells <= 30) made.setAttribute(span, String(Math.floor(cells)));
        }
      }
      if (tag === 'ul' && el.hasAttribute('data-check')) made.setAttribute('data-check', '');
      if (tag === 'li' && el.hasAttribute('data-done')) made.setAttribute('data-done', '');
    }
    if (tag === 'br' || tag === 'hr') continue;
    if (!tag && Number.parseInt(el.style?.fontWeight || '', 10) >= 600) wrap('b');
    const size = el.nodeName.toUpperCase() === 'FONT' ? el.getAttribute('size') : null;
    if (size && size !== '3' && TEXT_SIZES.some(([, s]) => s === size)) wrap('font').setAttribute('size', size);
    const color = known(TEXT_COLORS, el.style?.color);
    if (color) wrap('span').style.color = color;
    const hilite = known(HILITES, el.style?.backgroundColor);
    if (hilite) wrap('span').style.backgroundColor = hilite;
    copyInto(into, el, doc);
  }
}

export function cleanNoteHtml(html: string): string {
  const source = parse(html);
  const doc = document.implementation.createHTMLDocument('');
  copyInto(doc.body, source.body, doc);
  return doc.body.innerHTML;
}

/** The words alone, one line for each line, with a sign before list items. */
export function noteHtmlToText(html: string): string {
  let text = '';
  const newLine = () => {
    if (text && !text.endsWith('\n')) text += '\n';
  };
  const signOf = (li: HTMLElement): string => {
    const list = li.parentElement;
    if (list?.nodeName === 'OL') return `${[...list.children].filter((c) => c.nodeName === 'LI').indexOf(li) + 1}. `;
    return list?.hasAttribute('data-check') ? (li.hasAttribute('data-done') ? '☑ ' : '☐ ') : '• ';
  };
  const read = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += (child.nodeValue ?? '').replace(/[\s\u00a0]+/g, ' ');
        continue;
      }
      const name = child.nodeName;
      if (name === 'BR') {
        text += '\n';
        continue;
      }
      const isBlock = BLOCKS.has(name);
      if ((name === 'TD' || name === 'TH') && child.previousSibling) text = `${text.trimEnd()} | `;
      if (isBlock) newLine();
      if (name === 'LI') text += signOf(child as HTMLElement);
      read(child);
      if (isBlock) newLine();
    }
  };
  read(parse(html).body);
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function textToNoteHtml(text: string): string {
  const doc = document.implementation.createHTMLDocument('');
  for (const line of text.split('\n')) {
    const div = doc.createElement('div');
    if (line.trim()) div.textContent = line;
    else div.append(doc.createElement('br'));
    doc.body.append(div);
  }
  return doc.body.innerHTML;
}
