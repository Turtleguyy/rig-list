// App-wide record of browser-side writes: which are still pending and which
// failed (with a retry). It lives outside React components, so a save that
// fails after its screen unmounted (tap a blur-saving field, then navigate)
// is still reported, by the app-wide banner, instead of vanishing.
import { createQueues, settle, type Outcome } from "./save-queue";

export type Failure = { message: string; retry: () => Promise<boolean> };
export type SaveSnapshot = {
  /** key → number of queued or running attempts */
  pending: Readonly<Record<string, number>>;
  /** key → last failure; insertion order = oldest first */
  failed: Readonly<Record<string, Failure>>;
};

export function createSaveStore(onError: (key: string, message: string) => void = () => {}) {
  const run = createQueues();
  const listeners = new Set<() => void>();
  const discarded = new Set<string>();
  /** key → number of the latest save made under it */
  const latest = new Map<string, number>();
  let snapshot: SaveSnapshot = { pending: {}, failed: {} };
  /** When the last write finished, either way (epoch ms, this phone's clock): a failed one may still have landed. */
  let lastWriteAt = 0;

  const update = (next: SaveSnapshot) => {
    snapshot = next;
    listeners.forEach((l) => l());
  };
  const bump = (key: string, by: number) => {
    const pending = { ...snapshot.pending };
    const n = (pending[key] ?? 0) + by;
    if (n > 0) pending[key] = n;
    else delete pending[key];
    update({ ...snapshot, pending });
  };

  /**
   * Queues a write. Saves in the same queue (the key, unless one is given)
   * run one at a time in order, retries included. Resolves true on success.
   */
  function save(key: string, write: () => PromiseLike<Outcome>, queue = key): Promise<boolean> {
    discarded.delete(key);
    const generation = (latest.get(key) ?? 0) + 1;
    latest.set(key, generation);
    const attempt = async (): Promise<boolean> => {
      try {
        if (discarded.has(key)) return true; // its row was deleted: nothing left to save
        const outcome = await settle(write);
        lastWriteAt = Date.now();
        if (discarded.has(key)) return true;
        const failed = { ...snapshot.failed };
        if (outcome.error) {
          failed[key] = { message: outcome.error.message, retry };
          onError(key, outcome.error.message);
        } else {
          delete failed[key];
        }
        update({ ...snapshot, failed });
        return !outcome.error;
      } finally {
        bump(key, -1);
      }
    };
    const start = () => {
      bump(key, 1);
      return run(queue, attempt);
    };
    // A later save under this key replaces this one, so retrying this one
    // then (from a chip still showing its failure) must not write its older
    // value over the newer one: it's a no-op, and the newer save decides.
    const retry = () => (latest.get(key) === generation ? start() : Promise.resolve(true));
    return start();
  }

  /** Any task behind a queue's pending saves (e.g. a delete that reports its own error). */
  function enqueue<T>(queue: string, task: () => PromiseLike<T>): Promise<T> {
    return run(queue, async () => {
      try {
        return await task();
      } finally {
        lastWriteAt = Date.now();
      }
    });
  }

  /** Forgets failures and drops pending retries for keys starting with `prefix` (e.g. a deleted rig's). */
  function discard(prefix: string) {
    const failed = { ...snapshot.failed };
    for (const key of [...Object.keys(failed), ...Object.keys(snapshot.pending)]) {
      if (!key.startsWith(prefix)) continue;
      discarded.add(key);
      delete failed[key];
    }
    update({ ...snapshot, failed });
  }

  /** Retries every failure, oldest first (so an insert goes before the edits behind it). */
  async function retryAll() {
    for (const f of Object.values(snapshot.failed)) await f.retry();
  }

  return {
    save,
    enqueue,
    discard,
    retryAll,
    getSnapshot: () => snapshot,
    lastWriteAt: () => lastWriteAt,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rig ids with a pending or failed save, from keys shaped "<rigId>:<what>".
 * Other keys ("loan:<listId>", "list:name", "groups:…") don't start with a
 * uuid, so they never count as a rig.
 */
export function busyIds(snapshot: SaveSnapshot): Set<string> {
  const ids = new Set<string>();
  for (const key of [...Object.keys(snapshot.pending), ...Object.keys(snapshot.failed)]) {
    const id = key.split(":")[0];
    if (UUID.test(id)) ids.add(id);
  }
  return ids;
}
