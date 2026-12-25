/**
 * One side of a link. For a picture, `id` is the chat, note or whiteboard that holds it, and `url` says which one.
 * In a chat, `message` is one question or answer. It is no kind of its own, because older versions would drop such a link.
 */
export interface LinkEnd {
  kind: 'thread' | 'side' | 'note' | 'board' | 'image';
  id: string;
  url?: string;
  message?: string;
}

export interface LinkPair {
  a: LinkEnd;
  b: LinkEnd;
}

const KINDS: ReadonlySet<unknown> = new Set(['thread', 'side', 'note', 'board', 'image'] satisfies LinkEnd['kind'][]);

export const endKey = ({ kind, id, url, message }: LinkEnd): string =>
  kind === 'image' ? `image:${id}:${url}` : `${kind}:${id}${message ? `#${message}` : ''}`;

export function isLinkPair(value: unknown): value is LinkPair {
  const isEnd = (end: LinkEnd | null | undefined) =>
    Boolean(end) && KINDS.has(end!.kind) && typeof end!.id === 'string' && (end!.kind !== 'image' || typeof end!.url === 'string');
  const pair = value as LinkPair | null;
  return Boolean(pair) && typeof pair === 'object' && isEnd(pair!.a) && isEnd(pair!.b);
}
