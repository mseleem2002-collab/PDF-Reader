import React, { useEffect, useState } from 'react';

const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;
const ENTRY_SCRIPT = /assets\/index-[\w-]+\.js/;

function runningScript(): string | undefined {
  return Array.from(document.scripts, (script) => script.src.match(ENTRY_SCRIPT)?.[0]).find(Boolean);
}

/** The published entry script, or undefined when offline or the page is not the app. */
async function publishedScript(): Promise<string | undefined> {
  try {
    const response = await fetch('/', { cache: 'no-store' });
    return response.ok ? (await response.text()).match(ENTRY_SCRIPT)?.[0] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A home-screen app stays in memory for days and keeps running the version it started with.
 * This offers a refresh once a newer one is published. It never reloads by itself, because that
 * could interrupt an answer or lose a half-typed question.
 */
export const UpdateBanner: React.FC = () => {
  const [available, setAvailable] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    const running = runningScript();
    if (!running) return; // local development
    let lastCheck = 0;
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < MIN_GAP_MS) return;
      lastCheck = Date.now();
      const published = await publishedScript();
      if (published) setAvailable(published === running ? null : published);
    };
    void check();
    const timer = window.setInterval(check, CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  if (!available || available === dismissed) return null;
  return (
    <div
      role="status"
      id="app-update-banner"
      className="animate-popup-in fixed top-[calc(var(--safe-top)+0.5rem)] left-1/2 z-[80] flex w-max max-w-[94vw] -translate-x-1/2 items-center gap-2 rounded-full bg-[#171b20] py-1.5 pr-1.5 pl-4 text-xs font-medium text-white shadow-lg dark:bg-[#eaf0f4] dark:text-[#101418]"
    >
      <span>New version ready</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-9 rounded-full bg-[#0f766e] px-4 font-semibold text-white"
      >
        Update
      </button>
      <button type="button" onClick={() => setDismissed(available)} className="min-h-9 px-3 opacity-80">
        Later
      </button>
    </div>
  );
};
