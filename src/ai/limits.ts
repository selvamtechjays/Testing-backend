/** One initial call plus one corrective retry (DEC-354). */
export const MAX_ATTEMPTS = 2;
/** Total time one agent run may take; on expiry the CLI process tree is killed (DEC-354). */
export const DEADLINE_MS = 30_000;
/** Agent runs allowed at once; the next one is answered `needs_human` (DEC-354). */
export const MAX_CONCURRENT_RUNS = 3;
/** Output-token cap passed to the CLI as `CLAUDE_CODE_MAX_OUTPUT_TOKENS` (DEC-354). */
export const MAX_OUTPUT_TOKENS = 2048;

export interface RunSemaphore {
  /** Takes a slot and returns the function that frees it, or `undefined` when every slot is taken. */
  tryAcquire(): (() => void) | undefined;
  /** Slots in use now, for tests. */
  inUse(): number;
}

/** A counting semaphore that never waits: a full one refuses, so a burst cannot queue child processes. */
export function createRunSemaphore(max: number = MAX_CONCURRENT_RUNS): RunSemaphore {
  let active = 0;
  return {
    tryAcquire() {
      if (active >= max) return undefined;
      active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active -= 1;
      };
    },
    inUse: () => active,
  };
}
