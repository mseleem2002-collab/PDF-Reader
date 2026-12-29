import React from 'react';
import type { Snippet } from '../lib/searchWords';

/** A piece of text with the found words marked */
export const Marked: React.FC<{ snippet: Snippet }> = ({ snippet: { text, marks } }) => {
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const [at, length] of marks) {
    parts.push(text.slice(from, at), <mark key={at} className="rounded-[2px] bg-amber-300/75 px-0.5 text-[var(--text-primary)] dark:bg-amber-400/35 dark:text-amber-100">{text.slice(at, at + length)}</mark>);
    from = at + length;
  }
  return <>{parts}{text.slice(from)}</>;
};
