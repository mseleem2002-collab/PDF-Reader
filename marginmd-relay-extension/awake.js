/* Keeps the relay tab working while nobody is looking at it.
 *
 * Chrome puts a hidden tab half to sleep: nothing is drawn, so everything a page does "at the next frame"
 * or "once this is on the screen" waits until the tab is opened, and timers run once a second, later once
 * a minute. Gemini's answer then stands still, pictures most of all. The background worker is not slowed
 * down, so while a job runs it sends a beat many times a second, and each beat does here what a frame would.
 *
 * Runs twice: in Gemini's own page (world: MAIN) and beside content.js, whose timers sleep as well. The
 * background worker adds that second copy when beat.js has heard it.
 * It changes nothing until the first beat, which only the relay tab gets. The tab remembers that (sessionStorage),
 * so that after the next page load everything is in place before Gemini's own code starts.
 */
(() => {
  if (window.__MARGINMD_AWAKE__) return;
  window.__MARGINMD_AWAKE__ = true;

  const BEAT = 'marginmd-beat';
  const REMEMBER = 'marginmd-awake';
  /** Looking where things are costs more than running timers, so it is done less often. */
  const LOOK_EVERY = 3;
  const hiddenGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
  const reallyHidden = () => hiddenGetter.call(document);
  const attempt = (run) => {
    try { run(); } catch (err) { reportError(err); }
  };

  let installed = false;
  let beats = 0;
  let lastBeatAt = -Infinity;
  const beating = () => performance.now() - lastBeatAt < 1000 && reallyHidden();

  const timers = new Map();
  const frames = new Map();
  const idles = new Map();
  const observers = new Set();
  const animationSeen = new WeakMap();
  const native = {};

  function installTimers() {
    for (const name of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
      'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback']) {
      native[name] = window[name].bind(window);
    }
    window.setTimeout = function setTimeout(fn, ms, ...args) {
      if (typeof fn !== 'function') return native.setTimeout(fn, ms, ...args);
      const run = () => {
        if (timers.delete(id)) fn.apply(window, args);
      };
      const id = native.setTimeout(run, ms);
      timers.set(id, { run, due: performance.now() + (Number(ms) || 0) });
      return id;
    };
    window.setInterval = function setInterval(fn, ms, ...args) {
      if (typeof fn !== 'function') return native.setInterval(fn, ms, ...args);
      const every = Math.max(4, Number(ms) || 0);
      const timer = { every, due: performance.now() + every };
      timer.run = () => {
        timer.due = performance.now() + every;
        fn.apply(window, args);
      };
      const id = native.setInterval(() => {
        // A beat may have just done this round.
        if (!beating() || performance.now() >= timer.due - every / 2) timer.run();
      }, ms);
      timers.set(id, timer);
      return id;
    };
    window.clearTimeout = function clearTimeout(id) {
      timers.delete(Number(id));
      native.clearTimeout(id);
    };
    window.clearInterval = function clearInterval(id) {
      timers.delete(Number(id));
      native.clearInterval(id);
    };
    const once = (waiting, ask, cancel) => [
      (fn, ...rest) => {
        const id = native[ask]((value) => {
          if (waiting.delete(id)) fn.call(window, value);
        }, ...rest);
        waiting.set(id, fn);
        return id;
      },
      (id) => {
        waiting.delete(id);
        native[cancel](id);
      },
    ];
    [window.requestAnimationFrame, window.cancelAnimationFrame] = once(frames, 'requestAnimationFrame', 'cancelAnimationFrame');
    [window.requestIdleCallback, window.cancelIdleCallback] = once(idles, 'requestIdleCallback', 'cancelIdleCallback');
  }

  /** Chrome's own observer, which also looks for itself when a beat asks it to. */
  function awakeObserver(Native, look) {
    return class extends Native {
      #seen = new Map();
      #tell;

      constructor(callback, options) {
        super((entries) => {
          for (const entry of entries) {
            if (this.#seen.has(entry.target)) this.#seen.set(entry.target, look(this, entry.target).state);
          }
          callback.call(this, entries, this);
        }, options);
        this.#tell = callback;
      }

      observe(target, ...rest) {
        super.observe(target, ...rest);
        if (!this.#seen.has(target)) this.#seen.set(target, null);
        observers.add(this);
      }

      unobserve(target) {
        super.unobserve(target);
        this.#seen.delete(target);
      }

      disconnect() {
        super.disconnect();
        this.#seen.clear();
        observers.delete(this);
      }

      marginmdLook() {
        const entries = [];
        for (const [target, before] of this.#seen) {
          const { state, entry } = look(this, target);
          if (state === before) continue;
          this.#seen.set(target, state);
          entries.push(entry());
        }
        if (entries.length) this.#tell.call(this, entries, this);
      }
    };
  }

  function lookOnScreen(observer, target) {
    const box = target.getBoundingClientRect();
    const root = observer.root instanceof Element ? observer.root.getBoundingClientRect()
      : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const [top, right, bottom, left] = observer.rootMargin.split(' ').map((side, n) =>
      parseFloat(side) * (side.endsWith('%') ? (n % 2 ? root.width : root.height) / 100 : 1));
    const bounds = new DOMRect(root.x - left, root.y - top, root.width + left + right, root.height + top + bottom);
    const x = Math.max(box.left, bounds.left);
    const y = Math.max(box.top, bounds.top);
    const width = Math.min(box.right, bounds.right) - x;
    const height = Math.min(box.bottom, bounds.bottom) - y;
    const touches = width >= 0 && height >= 0 && target.getClientRects().length > 0;
    const area = box.width * box.height;
    const ratio = !touches ? 0 : area ? Math.min(1, (width * height) / area) : 1;
    const passed = observer.thresholds.filter((threshold) => ratio >= threshold).length;
    const isIntersecting = touches && passed > 0;
    return {
      state: isIntersecting ? passed : 0,
      entry: () => ({
        target, isIntersecting, intersectionRatio: ratio, time: performance.now(), boundingClientRect: box,
        rootBounds: bounds, intersectionRect: touches ? new DOMRect(x, y, width, height) : new DOMRect(),
      }),
    };
  }

  function lookAtSize(_observer, target) {
    const box = target.getBoundingClientRect();
    const style = getComputedStyle(target);
    const sum = (...names) => names.reduce((total, name) => total + (parseFloat(style[name]) || 0), 0);
    const svg = target instanceof SVGElement;
    const width = svg ? box.width : Math.max(0, box.width - sum('paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'));
    const height = svg ? box.height : Math.max(0, box.height - sum('paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'));
    const size = (inline, block) => [{ inlineSize: inline, blockSize: block }];
    return {
      state: `${Math.round(width)}x${Math.round(height)}`,
      entry: () => ({
        target, contentRect: new DOMRect(sum('paddingLeft'), sum('paddingTop'), width, height),
        contentBoxSize: size(width, height), borderBoxSize: size(box.width, box.height),
        devicePixelContentBoxSize: size(Math.round(width * devicePixelRatio), Math.round(height * devicePixelRatio)),
      }),
    };
  }

  function install() {
    if (installed) return;
    installed = true;
    installTimers();
    window.IntersectionObserver = awakeObserver(IntersectionObserver, lookOnScreen);
    window.ResizeObserver = awakeObserver(ResizeObserver, lookAtSize);

    // Some pages stop by themselves while they are hidden.
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.hasFocus = () => true;
    if (reallyHidden()) attempt(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    window.addEventListener('visibilitychange', (event) => event.stopImmediatePropagation(), true);
  }

  /** Things that fade in stay invisible in a hidden tab, and what waits for the end of the fade never comes. */
  function endAnimations(now) {
    for (const animation of document.getAnimations()) {
      if (animation.playState !== 'running') continue;
      if (!animationSeen.has(animation)) animationSeen.set(animation, now);
      const end = Number(animation.effect?.getComputedTiming().endTime);
      if (!Number.isFinite(end) || now - animationSeen.get(animation) < end) continue;
      attempt(() => {
        animation.finish();
        sayEnded(animation, end / 1000);
      });
    }
  }

  /** Chrome reports the end of an animation only when it draws, so the page is told here. */
  function sayEnded(animation, elapsedTime) {
    const { target, pseudoElement } = animation.effect;
    const detail = { bubbles: true, elapsedTime, pseudoElement: pseudoElement || '' };
    animation.dispatchEvent(new AnimationPlaybackEvent('finish', { currentTime: animation.currentTime }));
    if (animation instanceof CSSAnimation) {
      target?.dispatchEvent(new AnimationEvent('animationend', { ...detail, animationName: animation.animationName }));
    } else if (animation instanceof CSSTransition) {
      target?.dispatchEvent(new TransitionEvent('transitionend', { ...detail, propertyName: animation.transitionProperty }));
    }
  }

  function runDue() {
    const now = performance.now();
    for (const [id, fn] of [...frames]) {
      if (!frames.delete(id)) continue;
      native.cancelAnimationFrame(id);
      attempt(() => fn.call(window, now));
    }
    const due = [...timers].filter(([, timer]) => timer.due <= now).sort((a, b) => a[1].due - b[1].due);
    for (const [id, timer] of due) {
      if (!timers.has(id)) continue;
      if (!timer.every) native.clearTimeout(id);
      attempt(timer.run);
    }
    for (const [id, fn] of [...idles]) {
      if (!idles.delete(id)) continue;
      native.cancelIdleCallback(id);
      attempt(() => fn.call(window, { didTimeout: false, timeRemaining: () => 10 }));
    }
  }

  // A screen draws more than twice per beat. Each round is a task of its own, so that what the page does
  // after one frame can ask for the next.
  const rounds = new MessageChannel();
  let roundsLeft = 0;
  rounds.port1.onmessage = () => {
    if (!reallyHidden()) return;
    runDue();
    if (--roundsLeft > 0) rounds.port2.postMessage(0);
  };

  document.addEventListener(BEAT, () => {
    if (!installed) {
      try { sessionStorage.setItem(REMEMBER, '1'); } catch { /* It is then installed anew on each page. */ }
      install();
    }
    lastBeatAt = performance.now();
    // A tab that can be seen draws and keeps time by itself.
    if (!reallyHidden()) return;
    runDue();
    if (roundsLeft <= 0) rounds.port2.postMessage(0);
    roundsLeft = 2;
    if (beats++ % LOOK_EVERY) return;
    for (const observer of [...observers]) attempt(() => observer.marginmdLook());
    // Animations belong to the page, so one of the two copies is enough.
    if (!globalThis.chrome?.runtime?.id) endAnimations(performance.now());
  });

  try {
    if (sessionStorage.getItem(REMEMBER)) install();
  } catch { /* Installed at the first beat. */ }
})();
