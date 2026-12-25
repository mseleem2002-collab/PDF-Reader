/** One side of a link. For a picture, `id` is the chat, note or whiteboard that holds it, and `url` says which one. */
export interface LinkEnd {
  kind: 'thread' | 'side' | 'note' | 'board' | 'image';
  id: string;
  url?: string;
}

export interface LinkPair {
  a: LinkEnd;
  b: LinkEnd;
}

const KINDS: ReadonlySet<unknown> = new Set(['thread', 'side', 'note', 'board', 'image'] satisfies LinkEnd['kind'][]);

export const endKey = ({ kind, id, url }: LinkEnd): string => (kind === 'image' ? `image:${id}:${url}` : `${kind}:${id}`);

export function isLinkPair(value: unknown): value is LinkPair {
  const isEnd = (end: LinkEnd | null | undefined) =>
    Boolean(end) && KINDS.has(end!.kind) && typeof end!.id === 'string' && (end!.kind !== 'image' || typeof end!.url === 'string');
  const pair = value as LinkPair | null;
  return Boolean(pair) && typeof pair === 'object' && isEnd(pair!.a) && isEnd(pair!.b);
}
