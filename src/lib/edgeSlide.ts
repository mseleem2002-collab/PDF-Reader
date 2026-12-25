/**
 * Dragging the edge between book and chat. Laying out the words again at every move is too slow for the iPad, so while
 * the finger moves, book and chat are only slid and stretched as pictures. They get their real widths once, at the end.
 */
export interface SlidingBook {
  /** Lets the book reach under the chat, by as much as the chat can shrink. Gives the width it has now. */
  begin: (chatSide: 'left' | 'right', most: number) => number;
  /** Shows the book as it will look at this width */
  to: (width: number) => void;
  /** Call once the chat has its real width */
  end: () => void;
}

let book: SlidingBook | null = null;

export const setSlidingBook = (next: SlidingBook | null) => {
  book = next;
};

/** The book, if it lies right beside the chat. With a column between them, the edge is moved in the plain way. */
export function slidingBookBeside(chat: HTMLElement, chatSide: 'left' | 'right'): SlidingBook | null {
  const room = document.getElementById('pdf-scroll-container')?.getBoundingClientRect();
  if (!book || !room) return null;
  const box = chat.getBoundingClientRect();
  const gap = chatSide === 'right' ? box.left - room.right : room.left - box.right;
  return Math.abs(gap) < 3 ? book : null;
}
