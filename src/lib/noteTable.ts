/** Tables in a note: what the formatting bar does to the one with the cursor in it */

const elementOf = (node: Node | null | undefined) => (node instanceof Element ? node : node?.parentElement) ?? null;

export function cellAtCursor(): HTMLTableCellElement | null {
  const cell = elementOf(window.getSelection()?.anchorNode)?.closest<HTMLTableCellElement>('td, th') ?? null;
  return cell?.closest('[data-note-block]') ? cell : null;
}

/** An empty table, with a line after it to go on writing */
export function newTable(columns: number, rows = 3): string {
  const row = (tag: 'td' | 'th') => `<tr>${`<${tag}><br></${tag}>`.repeat(columns)}</tr>`;
  return `<table><tbody>${row('th')}${row('td').repeat(rows - 1)}</tbody></table><div><br></div>`;
}

function putCursorIn(cell: HTMLElement | null | undefined): void {
  if (!cell) return;
  const selection = window.getSelection();
  selection?.selectAllChildren(cell);
  selection?.collapseToStart();
}

const emptyCell = (tag: string) => {
  const cell = document.createElement(tag);
  cell.append(document.createElement('br'));
  return cell;
};

function addRow(row: HTMLTableRowElement): HTMLTableRowElement {
  const next = document.createElement('tr');
  for (let i = 0; i < row.cells.length; i++) next.append(emptyCell('td'));
  row.after(next);
  return next;
}

export type TableStep = 'add-row' | 'add-column' | 'remove-row' | 'remove-column' | 'header' | 'remove-table';

/** Changes the table that holds this cell. The caller saves. */
export function changeTable(cell: HTMLTableCellElement, step: TableStep): void {
  const row = cell.parentElement as HTMLTableRowElement;
  const table = cell.closest('table');
  if (!table) return;
  const at = cell.cellIndex;
  const isLast = (step === 'remove-row' && table.rows.length === 1) || (step === 'remove-column' && row.cells.length === 1);
  if (step === 'remove-table' || isLast) {
    const line = document.createElement('div');
    line.append(document.createElement('br'));
    table.replaceWith(line);
    putCursorIn(line);
  } else if (step === 'add-row') putCursorIn(addRow(row).cells[at]);
  else if (step === 'add-column') {
    for (const r of table.rows) {
      const beside = r.cells[Math.min(at, r.cells.length - 1)];
      beside?.after(emptyCell(beside.nodeName.toLowerCase()));
    }
    putCursorIn(row.cells[at + 1]);
  } else if (step === 'remove-row') {
    const next = (row.nextElementSibling ?? row.previousElementSibling) as HTMLTableRowElement | null;
    row.remove();
    putCursorIn(next?.cells[Math.min(at, next.cells.length - 1)]);
  } else if (step === 'remove-column') {
    for (const r of table.rows) r.cells[at]?.remove();
    putCursorIn(row.cells[Math.min(at, row.cells.length - 1)]);
  } else {
    const first = table.rows[0];
    const tag = first.querySelector('th') ? 'td' : 'th';
    for (const old of [...first.cells]) {
      const made = document.createElement(tag);
      made.append(...old.childNodes);
      made.style.cssText = old.style.cssText;
      old.replaceWith(made);
    }
    if (!cell.isConnected) putCursorIn(first.cells[at]);
  }
}

/** Tab goes to the next cell, and makes a new row after the last one. Says whether it was in a table. */
export function tabInTable(back: boolean): 'moved' | 'added' | null {
  const cell = cellAtCursor();
  const table = cell?.closest('table');
  if (!cell || !table) return null;
  const cells = [...table.querySelectorAll<HTMLTableCellElement>('td, th')];
  const next = cells[cells.indexOf(cell) + (back ? -1 : 1)];
  if (next || back) {
    putCursorIn(next);
    return 'moved';
  }
  putCursorIn(addRow(cell.parentElement as HTMLTableRowElement).cells[0]);
  return 'added';
}
