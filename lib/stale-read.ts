// A list read can start just before one of our saves commits and arrive
// after the save finished. The save is no longer pending then, so merging
// that read would show the old value (or drop a rig just added) until the
// next read. Live updates make such reads common, so a read that started
// before our last write finished is treated as possibly stale: skipped, and
// read again.
import { serverNow } from "./server-clock";

/** Reads skipped in a row before one is merged anyway (a clock estimate can be off). */
export const MAX_SKIPPED_READS = 2;

/** Allowance for the phone's estimate of the server clock. */
export const CLOCK_MARGIN_MS = 1000;

/**
 * True when the read (started at `readStartedAt`, server clock) may predate
 * our last write (finished at `lastWriteAt`, phone clock; 0 = none yet).
 */
export function mayPredateWrite(readStartedAt: number, lastWriteAt: number, offsetMs = serverNow() - Date.now()): boolean {
  if (!lastWriteAt) return false;
  return lastWriteAt + offsetMs > readStartedAt - CLOCK_MARGIN_MS;
}
