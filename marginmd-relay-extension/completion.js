/* Decides what a Gemini turn is doing: still working, finished, or failed.
 *
 * There is no fixed answer time. A picture can take minutes, so the relay waits for as long
 * as Gemini shows it is working, and gives up early only when Gemini clearly failed.
 * Pure logic with no Chrome APIs. `step` takes one page reading and the current time.
 */

/** Longest total wait. Must stay under PC_RELAY_MAX_TOTAL_MS (15 min) in src/lib/pcRelay.ts. */
export const MAX_WAIT_MS = 10 * 60_000;
/** Gemini says it is working, but nothing on the page has changed for this long. */
export const STALL_MS = 6 * 60_000;
/** Working signs were seen, then disappeared without an answer. */
const VANISHED_MS = 30_000;
const VANISHED_IMAGE_MS = 60_000;
/** A picture that shows no sign of starting. */
const QUIET_IMAGE_MS = 4 * 60_000;
/** Gemini finished, but a picture was asked for and none has appeared. */
const EXPECTED_IMAGE_MS = 20_000;
/** Gemini finished, but its picture is still loading. */
const LOADING_IMAGE_MS = 60_000;
/** Gemini finished and a picture is there, but something else still looks unloaded. */
const EXTRA_IMAGE_MS = 5_000;
/** A spinner elsewhere on the page must not hold back a finished answer. */
const STRAY_SPINNER_MS = 15_000;
const ERROR_SETTLE_MS = 3_000;
const VISUAL_SETTLE_MS = 1_200;

const WAIT = { action: 'wait' };
const fail = (errorCode, errorDetail) => ({ action: 'fail', errorCode, errorDetail });
const seconds = (ms) => `${Math.round(ms / 1000)}s`;

export function createCompletionTracker({ startedAt, quietMs, expectsImage = false }) {
  let snapshot = null;
  let changedAt = startedAt;
  let lastSignAt = startedAt;
  let sawWorking = false;
  let finishedAt = 0;
  let imageWaitSince = 0;
  let errorSince = 0;
  const quietLimit = expectsImage ? Math.max(quietMs, QUIET_IMAGE_MS) : quietMs;

  function step(poll, now) {
    if (poll?.errorCode === 'RATE_LIMIT') {
      return fail('RATE_LIMIT', poll.errorDetail || 'Gemini Web reported a usage/rate limit.');
    }
    if (now - startedAt >= MAX_WAIT_MS) {
      return fail('TIMEOUT', `Gemini was still not finished after ${Math.round(MAX_WAIT_MS / 60_000)} minutes.`);
    }

    const next = poll ? `${Boolean(poll.hasNewResponse)}|${poll.snapshotHash || ''}` : snapshot;
    if (next !== snapshot) {
      // The first reading is the starting point, not progress.
      if (snapshot !== null || poll?.hasNewResponse) lastSignAt = now;
      snapshot = next;
      changedAt = now;
      finishedAt = 0;
      errorSince = 0;
    }
    const stableMs = now - changedAt;

    const finished = Boolean(poll?.turnFinished) && !poll.stopVisible;
    const hasVisual = Boolean(poll?.hasImages || poll?.hasVisuals || poll?.hasReadyImages);
    const hasContent = Boolean(poll?.hasNewResponse) && (poll.textLength > 0 || hasVisual);
    const imageMissing = Boolean(
      poll?.hasPendingImages || (poll?.imageExpected && !poll.hasReadyImages)
    );
    const straySpinner = Boolean(poll?.isGenerating) && !poll.stopVisible && poll.textLength > 0 &&
      !poll.isTransientStatus && !imageMissing && stableMs >= STRAY_SPINNER_MS;
    const working = Boolean(poll) && !finished && !straySpinner &&
      Boolean(poll.stopVisible || poll.isGenerating || poll.isTransientStatus || poll.hasPendingImages);

    if (working) {
      sawWorking = true;
      lastSignAt = now;
      finishedAt = 0;
      imageWaitSince = 0;
      errorSince = 0;
      if (stableMs < STALL_MS) return WAIT;
      // A leftover loading box must not discard a written answer.
      return hasContent && poll.textLength > 0 && !poll.stopVisible && !poll.isTransientStatus
        ? { action: 'collect', why: 'stalled' }
        : fail('NO_RESPONSE', `Gemini stopped making progress for ${seconds(STALL_MS)}.`);
    }

    if (poll?.errorCode === 'GEMINI_ERROR') {
      if (!errorSince) errorSince = now;
      return now - errorSince >= ERROR_SETTLE_MS
        ? fail('GEMINI_ERROR', poll.errorDetail || 'Gemini reported an error.')
        : WAIT;
    }
    errorSince = 0;

    if (!hasContent || poll.isTransientStatus) {
      const limit = sawWorking ? (expectsImage ? VANISHED_IMAGE_MS : VANISHED_MS) : quietLimit;
      return now - lastSignAt >= limit
        ? fail('NO_RESPONSE', sawWorking
          ? 'Gemini stopped without giving an answer.'
          : `Gemini showed no sign of answering for ${seconds(limit)}.`)
        : WAIT;
    }

    if (imageMissing) {
      if (!imageWaitSince) imageWaitSince = now;
      if (now - imageWaitSince < (poll.hasReadyImages ? EXTRA_IMAGE_MS
        : poll.hasPendingImages ? LOADING_IMAGE_MS : EXPECTED_IMAGE_MS)) return WAIT;
    } else {
      imageWaitSince = 0;
    }

    if (hasVisual && stableMs < VISUAL_SETTLE_MS) return WAIT;
    if (finished) {
      if (!finishedAt) finishedAt = now;
      return now - finishedAt >= 400 ? { action: 'collect', why: 'finished' } : WAIT;
    }
    // Without Gemini's button row the end is only a guess, so watch the text for longer.
    return stableMs >= (poll.hasActionButtons ? 2_500 : 6_000)
      ? { action: 'collect', why: straySpinner ? 'spinner' : 'unchanged' } : WAIT;
  }

  return { step };
}
