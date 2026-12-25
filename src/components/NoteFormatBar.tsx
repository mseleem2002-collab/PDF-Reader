import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, Ellipsis, Highlighter, IndentDecrease, IndentIncrease, Italic, List,
  ListChecks, ListOrdered, Minus, Redo2, RemoveFormatting, Strikethrough, Subscript, Superscript, Table, Trash2, Underline, Undo2,
} from 'lucide-react';
import { useSwitches } from '../lib/deviceSwitches';
import { cellAtCursor, changeTable, newTable, type TableStep } from '../lib/noteTable';
import { CURSOR_HOLD, HILITES, TEXT_COLORS, TEXT_SIZES } from '../lib/noteHtml';

const STYLES = [
  ['div', 'Normal'],
  ['h3', 'Heading'],
  ['h4', 'Subheading'],
] as const;
type Style = (typeof STYLES)[number][0];
type ListKind = 'bullets' | 'numbers' | 'checklist';
type Row = 'style' | 'color' | 'hilite' | 'list' | 'more' | 'table';

const toolClass = (on: boolean) =>
  `inline-flex h-10 min-w-9 touch-manipulation items-center justify-center gap-0.5 rounded-lg px-1.5 text-xs font-medium disabled:opacity-35 ${
    on ? 'bg-amber-500/25 text-[var(--text-primary)] ring-1 ring-amber-500/60' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
  }`;

/** A tap on the bar must not take the cursor out of the note, or the keyboard would close */
const keepCursor = {
  onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
  onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
};

const Tool: React.FC<{
  id: string;
  label: string;
  on?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ id, label, on, expanded, disabled, title, onClick, children }) => (
  <button type="button" {...keepCursor} data-note-format={id} aria-label={label} title={title ?? label} aria-pressed={on}
    aria-expanded={expanded} disabled={disabled} className={toolClass(Boolean(on || expanded))} onClick={onClick}>
    {children}
  </button>
);

const elementAt = (node: Node | null | undefined) => (node instanceof Element ? node : node?.parentElement) ?? null;
const cursorElement = () => elementAt(window.getSelection()?.anchorNode);

/** The text nodes with at least one selected letter */
function textNodesIn(range: Range): Text[] {
  const root = range.commonAncestorContainer;
  if (root instanceof Text) return [root];
  const found: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (range.intersectsNode(node) && to > from) found.push(node);
  }
  return found;
}

function listAt(el: Element | null): ListKind | null {
  const list = el?.closest('ul, ol');
  if (!list?.closest('[data-note-block]')) return null;
  return list.nodeName === 'OL' ? 'numbers' : list.hasAttribute('data-check') ? 'checklist' : 'bullets';
}

const NOTHING = { bold: false, italic: false, underline: false, strike: false, sub: false, sup: false, style: 'div' as Style, list: null as ListKind | null, table: false };
const TABLE_STEPS: ReadonlyArray<readonly [id: TableStep, label: string, help: string]> = [
  ['add-row', '+ Row', 'Add a row below'],
  ['add-column', '+ Column', 'Add a column to the right'],
  ['remove-row', '− Row', 'Remove this row and its words'],
  ['remove-column', '− Column', 'Remove this column and its words'],
  ['header', 'Header row', 'The first row stands out, or not'],
];
const LISTS = [['bullets', 'Bullets', List], ['numbers', 'Numbers', ListOrdered], ['checklist', 'Checklist', ListChecks]] as const;

export const NoteFormatBar: React.FC = () => {
  const [on, setOn] = useState(NOTHING);
  const [row, setRow] = useState<Row | null>(null);
  /** Where the reader was writing, in case a tap on the bar takes the cursor away */
  const range = useRef<Range | null>(null);

  useEffect(() => {
    const read = () => {
      const selection = window.getSelection();
      const el = cursorElement();
      if (!selection?.rangeCount || !el?.closest('[data-note-block]')) return;
      range.current = selection.getRangeAt(0).cloneRange();
      const heading = el.closest('h3, h4')?.nodeName.toLowerCase() as Style | undefined;
      const is = (command: string) => document.queryCommandState(command);
      setOn({
        // A heading is always bold, which is not the reader's doing
        bold: !heading && is('bold'),
        italic: is('italic'), underline: is('underline'), strike: is('strikeThrough'), sub: is('subscript'), sup: is('superscript'),
        style: heading ?? 'div',
        list: listAt(el),
        table: cellAtCursor() !== null,
      });
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, []);

  const goBackToText = () => {
    if (document.activeElement?.closest('[data-note-block]')) return;
    const lost = range.current?.startContainer.isConnected ? elementAt(range.current.startContainer) : null;
    const field = lost?.closest<HTMLElement>('[data-note-block]') ?? document.querySelector<HTMLElement>('[data-note-block]');
    field?.focus();
    if (!lost || !range.current) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range.current);
  };
  const exec = (command: string, value?: string, withCss = false) => {
    document.execCommand('styleWithCSS', false, String(withCss));
    document.execCommand(command, false, value);
  };
  const run = (command: string, value?: string, withCss = false) => {
    goBackToText();
    exec(command, value, withCss);
    document.dispatchEvent(new Event('selectionchange'));
  };
  /** For what no browser command does. The note saves on `input`. */
  const changed = () => {
    cursorElement()?.closest('[data-note-block]')?.dispatchEvent(new InputEvent('input', { bubbles: true }));
    document.dispatchEvent(new Event('selectionchange'));
  };

  /** Browsers do not leave a subscript by themselves, but nest another one */
  const setScript = (tag: 'sub' | 'sup') => {
    goBackToText();
    const selection = window.getSelection();
    const inside = cursorElement()?.closest('sub, sup');
    if (inside && selection?.isCollapsed) {
      // An invisible letter for the cursor to stand on. `cleanNoteHtml` takes it out.
      const next = document.createTextNode(CURSOR_HOLD);
      inside.after(next);
      selection.collapse(next, 1);
    }
    const command = tag === 'sub' ? 'subscript' : 'superscript';
    const picked = selection && !selection.isCollapsed ? textNodesIn(selection.getRangeAt(0)).map((node) => node.parentElement?.closest(tag)) : [];
    if (picked.length > 0 && picked.every(Boolean)) {
      for (const el of new Set(picked)) el?.replaceWith(...el.childNodes);
    } else if (inside?.nodeName.toLowerCase() !== tag || !selection?.isCollapsed) exec(command);
    changed();
  };

  const setStyle = (style: Style) => {
    run('formatBlock', `<${style}>`);
    setRow(null);
  };
  const setList = (kind: ListKind) => {
    goBackToText();
    const now = listAt(cursorElement());
    if (now === kind) exec(kind === 'numbers' ? 'insertOrderedList' : 'insertUnorderedList');
    else {
      if (kind === 'numbers') exec('insertOrderedList');
      else if (now === null || now === 'numbers') exec('insertUnorderedList');
      const list = cursorElement()?.closest('ul');
      if (kind === 'checklist') list?.setAttribute('data-check', '');
      else {
        list?.removeAttribute('data-check');
        list?.querySelectorAll('[data-done]').forEach((li) => li.removeAttribute('data-done'));
      }
    }
    changed();
  };
  const indent = (command: 'indent' | 'outdent') => {
    goBackToText();
    const wasCheck = listAt(cursorElement()) === 'checklist';
    exec(command);
    if (wasCheck) cursorElement()?.closest('ul')?.setAttribute('data-check', '');
    changed();
  };
  const clearAll = () => {
    goBackToText();
    exec('removeFormat');
    exec('hiliteColor', 'transparent', true);
    exec('formatBlock', '<div>');
    changed();
  };
  const plainColor = () => run('foreColor', getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim(), true);

  const { noteTables } = useSwitches();
  const insertTable = (columns: number) => {
    goBackToText();
    // Lists and headings cannot hold a table, so it goes after them
    const before = cursorElement()?.closest('[data-note-block] > :is(ul, ol, h3, h4, blockquote, table)');
    if (before) {
      const line = document.createElement('div');
      line.append(document.createElement('br'));
      before.after(line);
      window.getSelection()?.collapse(line, 0);
    }
    exec('insertHTML', newTable(columns).replace('<table>', '<table data-new="">'));
    const field = cursorElement()?.closest('[data-note-block]');
    const made = field?.querySelector('table[data-new]');
    made?.removeAttribute('data-new');
    const first = made?.querySelector('th');
    if (first) window.getSelection()?.collapse(first, 0);
    changed();
  };
  const stepTable = (step: TableStep) => {
    goBackToText();
    const cell = cellAtCursor();
    if (!cell) return;
    changeTable(cell, step);
    changed();
  };

  const toggle = (next: Row) => setRow(row === next ? null : next);
  const more = <ChevronDown className="h-3 w-3 opacity-70" />;
  const ListIcon = LISTS.find(([id]) => id === on.list)?.[2] ?? List;
  const isHeading = on.style !== 'div';
  const divider = <span className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />;

  return (
    <div role="toolbar" aria-label="Formatting" className="shrink-0 border-b border-[var(--border-subtle)]">
      <div className="flex flex-wrap items-center px-1.5 py-0.5">
        <Tool id="style" label="Text style" expanded={row === 'style'} onClick={() => toggle('style')}>
          {STYLES.find(([id]) => id === on.style)?.[1]}
          {more}
        </Tool>
        {divider}
        <Tool id="bold" label="Bold" on={on.bold} disabled={isHeading} title={isHeading ? 'Headings are always bold' : 'Bold'} onClick={() => run('bold')}>
          <Bold className="h-4 w-4" />
        </Tool>
        <Tool id="italic" label="Italic" on={on.italic} onClick={() => run('italic')}><Italic className="h-4 w-4" /></Tool>
        <Tool id="underline" label="Underline" on={on.underline} onClick={() => run('underline')}><Underline className="h-4 w-4" /></Tool>
        {divider}
        <Tool id="color" label="Text colour" expanded={row === 'color'} onClick={() => toggle('color')}><Baseline className="h-4 w-4" />{more}</Tool>
        <Tool id="hilite" label="Highlighter" expanded={row === 'hilite'} onClick={() => toggle('hilite')}><Highlighter className="h-4 w-4" />{more}</Tool>
        <Tool id="list" label="Lists" on={on.list !== null} expanded={row === 'list'} onClick={() => toggle('list')}><ListIcon className="h-4 w-4" />{more}</Tool>
        {on.table && noteTables && (
          <Tool id="table" label="Table" expanded={row === 'table'} onClick={() => toggle('table')}><Table className="h-4 w-4" />{more}</Tool>
        )}
        <Tool id="more" label="More formatting" expanded={row === 'more'} onClick={() => toggle('more')}><Ellipsis className="h-4 w-4" /></Tool>
        {divider}
        <Tool id="undo" label="Undo typing" onClick={() => run('undo')}><Undo2 className="h-4 w-4" /></Tool>
        <Tool id="redo" label="Redo typing" onClick={() => run('redo')}><Redo2 className="h-4 w-4" /></Tool>
      </div>
      {row && (
        <div data-note-row={row} className="flex flex-wrap items-center border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5">
          {row === 'style' && (
            <>
              {STYLES.map(([id, label]) => (
                <Tool key={id} id={id} label={label} on={on.style === id} onClick={() => setStyle(id)}>
                  <span className={`px-1 ${id === 'h3' ? 'text-base font-bold' : id === 'h4' ? 'text-sm font-semibold' : 'text-sm'}`}>{label}</span>
                </Tool>
              ))}
              {divider}
              {TEXT_SIZES.map(([label, size]) => (
                <Tool key={size} id={`size-${size}`} label={`${label} text`} title={`${label} text: select words first`} onClick={() => run('fontSize', size)}>
                  {label}
                </Tool>
              ))}
            </>
          )}
          {(row === 'color' || row === 'hilite') && (
            <>
              {(row === 'color' ? TEXT_COLORS : HILITES).map(([name, color]) => (
                <button key={name} type="button" {...keepCursor} aria-label={row === 'color' ? name : `${name} highlighter`}
                  title={`${name}: select words first`}
                  {...{ [row === 'color' ? 'data-note-color' : 'data-note-hilite']: name }}
                  className="grid h-10 w-10 touch-manipulation place-items-center"
                  onClick={() => run(row === 'color' ? 'foreColor' : 'hiliteColor', color, true)}>
                  <span className="h-6 w-6 overflow-hidden rounded-full bg-white ring-1 ring-black/20">
                    <span className="block h-full w-full" style={{ backgroundColor: color }} />
                  </span>
                </button>
              ))}
              <button type="button" {...keepCursor} className={toolClass(false)}
                {...{ [row === 'color' ? 'data-note-color' : 'data-note-hilite']: 'none' }}
                onClick={() => (row === 'color' ? plainColor() : run('hiliteColor', 'transparent', true))}>
                {row === 'color' ? 'Normal' : 'Clear'}
              </button>
            </>
          )}
          {row === 'list' && (
            <>
              {LISTS.map(([id, label, Icon]) => (
                <Tool key={id} id={id} label={label} on={on.list === id} onClick={() => setList(id)}>
                  <Icon className="h-4 w-4" />
                  {label}
                </Tool>
              ))}
              {divider}
              <Tool id="outdent" label="Move left" onClick={() => indent('outdent')}><IndentDecrease className="h-4 w-4" /></Tool>
              <Tool id="indent" label="Move right" onClick={() => indent('indent')}><IndentIncrease className="h-4 w-4" /></Tool>
            </>
          )}
          {row === 'table' && !on.table && (
            <>
              <span className="px-1.5 text-xs text-[var(--text-secondary)]">New table with</span>
              {[2, 3, 4, 5].map((columns) => (
                <Tool key={columns} id={`table-${columns}`} label={`${columns} columns`} onClick={() => insertTable(columns)}>{columns} columns</Tool>
              ))}
            </>
          )}
          {row === 'table' && on.table && (
            <>
              {TABLE_STEPS.map(([id, label, help]) => (
                <Tool key={id} id={id} label={help} onClick={() => stepTable(id)}>{label}</Tool>
              ))}
              <Tool id="remove-table" label="Remove the whole table" onClick={() => stepTable('remove-table')}><Trash2 className="h-4 w-4" />Table</Tool>
            </>
          )}
          {row === 'more' && (
            <>
              <Tool id="strike" label="Strike through" on={on.strike} onClick={() => run('strikeThrough')}><Strikethrough className="h-4 w-4" /></Tool>
              <Tool id="sub" label="Subscript, as in CO₂" on={on.sub} onClick={() => setScript('sub')}><Subscript className="h-4 w-4" /></Tool>
              <Tool id="sup" label="Superscript, as in Ca²⁺" on={on.sup} onClick={() => setScript('sup')}><Superscript className="h-4 w-4" /></Tool>
              {divider}
              <Tool id="left" label="Left" onClick={() => run('justifyLeft', undefined, true)}><AlignLeft className="h-4 w-4" /></Tool>
              <Tool id="center" label="Centre" onClick={() => run('justifyCenter', undefined, true)}><AlignCenter className="h-4 w-4" /></Tool>
              <Tool id="right" label="Right" onClick={() => run('justifyRight', undefined, true)}><AlignRight className="h-4 w-4" /></Tool>
              {divider}
              <Tool id="line" label="Dividing line" onClick={() => run('insertHTML', '<hr><div><br></div>')}><Minus className="h-4 w-4" />Line</Tool>
              {noteTables && <Tool id="new-table" label="Table" onClick={() => setRow('table')}><Table className="h-4 w-4" />Table</Tool>}
              <Tool id="clear" label="Clear formatting" title="Clear formatting: select words first" onClick={clearAll}><RemoveFormatting className="h-4 w-4" />Clear</Tool>
            </>
          )}
        </div>
      )}
    </div>
  );
};
