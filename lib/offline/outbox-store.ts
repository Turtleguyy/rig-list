// The outbox for the whole tab: an in-memory list mirrored to IndexedDB, so
// queued changes survive a force-quit. Memory is the truth while the app
// runs; storage is how it comes back after a restart.
import { outboxDb } from "./idb";
import { putItem, removeItem, type NewOutboxItem, type OutboxItem } from "./outbox";

let items: OutboxItem[] = [];
let lastSeq = 0;
/** Keys put or removed before stored items finished loading: what's stored for them is older. */
const touched = new Set<string>();
let isLoaded = false;
/** Cleared before stored items loaded: they're gone too. */
let clearedEarly = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const loaded: Promise<void> =
  typeof window === "undefined"
    ? Promise.resolve()
    : outboxDb.all<OutboxItem>().then((stored) => {
        // Anything queued, sent or removed before this loaded is newer than what's stored.
        for (const item of (stored ?? []).sort((a, b) => a.seq - b.seq)) {
          if (!clearedEarly && !touched.has(item.key)) items = putItem(items, item);
        }
        isLoaded = true;
        touched.clear();
        items = [...items].sort((a, b) => a.seq - b.seq);
        lastSeq = Math.max(lastSeq, ...items.map((i) => i.seq));
        notify();
      });

export const outbox = {
  /** Resolves once stored items are loaded (right away on the server). */
  ready: () => loaded,

  /** Everything queued, oldest first. A stable array until something changes. */
  items: () => items,

  /** Queues an item (replacing one with the same key) and stores it. */
  async put(item: NewOutboxItem): Promise<OutboxItem> {
    lastSeq = Math.max(Date.now(), lastSeq + 1);
    const full = { ...item, seq: lastSeq } as OutboxItem;
    if (!isLoaded) touched.add(full.key);
    items = putItem(items, full);
    notify();
    await outboxDb.put(full);
    return full;
  },

  /** The server has this version: forget it (a newer replacement stays). */
  async remove(key: string, seq: number) {
    const before = items;
    items = removeItem(items, key, seq);
    if (!isLoaded) touched.add(key);
    if (items.length === before.length) return;
    notify();
    // Storage is keyed by `key`: a newer replacement already overwrote this
    // version there, and must stay.
    if (!items.some((i) => i.key === key)) await outboxDb.delete(key);
  },

  /** Signing out: nothing queued stays on the phone. */
  async clear() {
    const keys = items.map((i) => i.key);
    items = [];
    for (const k of keys) touched.add(k);
    if (!isLoaded) clearedEarly = true;
    notify();
    await outboxDb.clear();
  },

  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
