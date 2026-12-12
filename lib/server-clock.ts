// The server's clock, as seen from the browser. Research times (when a rig
// was added, when a run started) come from the database, and the card's rules
// (a minute to start, six to finish) compare them with "now": a phone clock
// a few minutes off would show runs as timed out, or new rigs as never
// started. Until the first sync (or offline) this is the phone's own clock.

/** Server time minus local time, from one round trip: assumes the reply was made halfway through. */
export function offsetFrom(sentAt: number, serverTime: number, receivedAt: number): number {
  return serverTime - (sentAt + receivedAt) / 2;
}

const RESYNC_MS = 10 * 60 * 1000;
/** A slower round trip says too little about when the server read its clock. */
const MAX_ROUND_TRIP_MS = 5000;

let offset = 0;
let syncedAt = -Infinity;

export function serverNow(): number {
  return Date.now() + offset;
}

/** Measures the offset (at most every 10 minutes). Never throws. */
export async function syncServerClock(): Promise<void> {
  if (Date.now() - syncedAt < RESYNC_MS) return;
  try {
    const sentAt = Date.now();
    const res = await fetch("/api/time", { cache: "no-store" });
    const body = (await res.json()) as { now?: unknown };
    const receivedAt = Date.now();
    if (typeof body.now !== "number" || receivedAt - sentAt > MAX_ROUND_TRIP_MS) return;
    offset = offsetFrom(sentAt, body.now, receivedAt);
    syncedAt = receivedAt;
  } catch {
    // offline: keep the last offset
  }
}
