import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';

/*
 * iPad Safari sometimes loses its connection to the device storage, often after the app was in the background. A save
 * then fails although nothing is wrong with the data, and works again a moment later. `deviceDb` reopens and tries
 * again, and `keepUntilSaved` looks after what still could not be saved.
 */

/** Waits before each new try, in milliseconds */
const RETRY_AFTER = [50, 400, 1500];
/** Safari may also never answer */
const OPEN_LIMIT = 8000;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** `open` gets a function to call when the browser drops the connection. */
export function deviceDb<S extends DBSchema>(open: (dropped: () => void) => Promise<IDBPDatabase<S>>) {
  let current: Promise<IDBPDatabase<S>> | null = null;

  const connect = (): Promise<IDBPDatabase<S>> => {
    if (current) return current;
    const forget = () => {
      if (current === mine) current = null;
    };
    const opening = open(forget);
    const mine: Promise<IDBPDatabase<S>> = Promise.race([
      opening,
      wait(OPEN_LIMIT).then((): never => {
        throw new DOMException('The device storage did not open', 'TimeoutError');
      }),
    ]);
    mine.catch(() => {
      forget();
      // One that opens too late must not stay open unused
      opening.then((db) => db.close(), () => {});
    });
    current = mine;
    return mine;
  };

  return async function withDb<T>(run: (db: IDBPDatabase<S>) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const used = connect();
      try {
        return await run(await used);
      } catch (err) {
        // Only the connection that failed: another save may have opened a new one by now
        if (current === used) current = null;
        used.then((db) => db.close(), () => {});
        if (attempt === RETRY_AFTER.length) throw err;
        await wait(RETRY_AFTER[attempt]);
      }
    }
  };
}

/** Changes one store, all or nothing. Fails with the browser's real reason, not with a bare "AbortError". */
export async function change<S extends DBSchema, N extends StoreNames<S>, T>(
  db: IDBPDatabase<S>,
  store: N,
  run: (store: IDBPTransaction<S, [N], 'readwrite'>['store']) => Promise<T>
): Promise<T> {
  const tx = db.transaction(store, 'readwrite');
  // When a request fails its own error is thrown below, and this one would be reported as not handled
  tx.done.catch(() => {});
  let result: T;
  try {
    result = await run(tx.store);
  } catch (err) {
    try {
      tx.abort();
    } catch {
      // It has already ended
    }
    throw err;
  }
  await tx.done;
  return result;
}

export interface SaveProblem {
  /** The browser's name for it, to tell a full device from a lost connection */
  reason: string;
  /** There is a spare copy that survives closing the app */
  hasCopy: boolean;
}

/** Saves items, and keeps trying with the ones the device refused. Until then they have a spare copy in localStorage. */
export function keepUntilSaved<T extends { id: string; updatedAt: number }>({ key, isItem, save, onChange }: {
  key: string;
  isItem: (value: unknown) => value is T;
  save: (items: readonly T[]) => Promise<unknown>;
  /** The problem came, went or changed */
  onChange: () => void;
}) {
  const waiting = new Map<string, T>();
  let problem: SaveProblem | null = null;
  let timer: number | undefined;
  let tries = 0;

  const copy = (): boolean => {
    try {
      if (waiting.size > 0) localStorage.setItem(key, JSON.stringify([...waiting.values()]));
      else localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  };

  const attempt = async (items: readonly T[]): Promise<boolean> => {
    try {
      await save(items);
    } catch (err) {
      for (const item of items) {
        const mine = waiting.get(item.id);
        if (!mine || mine.updatedAt <= item.updatedAt) waiting.set(item.id, item);
      }
      problem = { reason: err instanceof Error || err instanceof DOMException ? err.name : 'Error', hasCopy: copy() };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void retry(), Math.min(60_000, 4000 * 2 ** tries++));
      onChange();
      return false;
    }
    tries = 0;
    if (waiting.size > 0) {
      for (const item of items) if ((waiting.get(item.id)?.updatedAt ?? Infinity) <= item.updatedAt) waiting.delete(item.id);
      copy();
      if (waiting.size === 0) problem = null;
      onChange();
    }
    return true;
  };

  const retry = async (): Promise<boolean> => {
    window.clearTimeout(timer);
    return waiting.size === 0 || attempt([...waiting.values()]);
  };

  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(kept)) for (const item of kept.filter(isItem)) waiting.set(item.id, item);
  } catch {
    // Nothing usable was kept
  }

  return {
    save: attempt,
    retry,
    waiting: (): T[] => [...waiting.values()],
    problem: () => problem,
  };
}
