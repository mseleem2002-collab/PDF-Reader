import { memo, useInsertionEffect, useRef, useState, type ComponentType } from 'react';

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * A large panel that is drawn again only when something it shows has changed. App.tsx draws itself again for every
 * page that scrolls by and gives new functions each time. Here the functions stay the same and call the newest ones,
 * so they may only be used after drawing, as handlers are. Everything else is compared as usual.
 */
export function steady<P extends object>(Panel: ComponentType<P>): ComponentType<P> {
  const Remembered = memo(Panel) as unknown as ComponentType<P>;
  const Steady = (props: P) => {
    const newest = useRef(props);
    // Before the panel's own effects, which may already call them
    useInsertionEffect(() => {
      newest.current = props;
    });
    const [kept] = useState(() => new Map<string, AnyFunction>());
    const given = { ...props } as Record<string, unknown>;
    for (const [name, value] of Object.entries(props)) {
      if (typeof value !== 'function') continue;
      if (!kept.has(name)) kept.set(name, (...args) => (newest.current as Record<string, AnyFunction>)[name](...args));
      given[name] = kept.get(name);
    }
    return <Remembered {...(given as unknown as P)} />;
  };
  Steady.displayName = `Steady(${Panel.displayName ?? Panel.name})`;
  return Steady;
}
