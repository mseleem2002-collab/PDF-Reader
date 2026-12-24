/**
 * The writing inside a big note is a small, fixed set of HTML: bold, italic, underline, headings, lists and a
 * highlighter. Everything else is dropped, whether it was pasted, imported or synced, so a note can never run code.
 */

/** Seen on light and dark backgrounds alike, so they are see-through */
export const HILITES = [
  ['Yellow', 'rgba(250, 204, 21, 0.4)'],
  ['Green', 'rgba(74, 222, 128, 0.4)'],
  ['Pink', 'rgba(244, 114, 182, 0.4)'],
] as const;

const KEPT: Record<string, string> = {
  B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', UL: 'ul', OL: 'ol', LI: 'li', BR: 'br', P: 'div', DIV: 'div',
  H1: 'h3', H2: 'h3', H3: 'h3', H4: 'h3', H5: 'h3', H6: 'h3', BLOCKQUOTE: 'div', TR: 'div',
};
const DROPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'NOSCRIPT', 'TITLE', 'HEAD', 'META', 'LINK', 'SVG', 'MATH']);
const BLOCKS = new Set(['DIV', 'H3', 'LI', 'UL', 'OL']);

const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).join();

function hiliteOf(el: HTMLElement): string | null {
  const color = el.style?.backgroundColor;
  if (!color) return null;
  return HILITES.find(([, hilite]) => rgb(hilite) === rgb(color))?.[1] ?? null;
}

function copyInto(target: HTMLElement, source: Node, doc: Document): void {
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.append(child.nodeValue ?? '');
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
    if (tag) wrap(tag);
    if (tag === 'br') continue;
    if (!tag && Number.parseInt(el.style?.fontWeight || '', 10) >= 600) wrap('b');
    const hilite = hiliteOf(el);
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

/** The words alone, one line for each line, with "• " before list items. */
export function noteHtmlToText(html: string): string {
  let text = '';
  const newLine = () => {
    if (text && !text.endsWith('\n')) text += '\n';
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
      if (isBlock) newLine();
      if (name === 'LI') text += '• ';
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
