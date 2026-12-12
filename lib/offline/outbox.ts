// Changes made on this phone that must survive bad signal and a force-quit:
// rigs from quick add, your notes, measurement dictations and confirmed
// measurements. Each is written here first (IndexedDB, see outbox-store.ts),
// then sent; it leaves the outbox only once the server has it. Pure helpers
// here, so the merging rules are unit-tested.
import type { FieldMeta, Rig, RigNote } from "../rig-types";
import type { Measurement, MeasurementDraft } from "../measurements";

type Base = {
  /** One item per key: a newer item with the same key replaces the older one. */
  key: string;
  /** Order of queuing; also tells a replaced item from its replacement. */
  seq: number;
  userId: string;
  listId: string;
};

/** The quick-add insert: `row` is what's sent, `rig` the card shown meanwhile. */
export type RigItem = Base & {
  kind: "rig";
  row: Record<string, unknown> & { id: string };
  meta: FieldMeta[];
  rig: Rig;
};
/** Your note on a rig; an empty body deletes it. */
export type NoteItem = Base & { kind: "note"; rigId: string; body: string; note: RigNote | null };
/** A dictation, saved raw before anything reads it. */
export type DraftItem = Base & { kind: "draft"; draft: MeasurementDraft };
/** Confirmed rows; the drafts they came from are marked saved with them. */
export type MeasurementsItem = Base & {
  kind: "measurements";
  rigId: string;
  rows: Measurement[];
  draftIds: string[];
};

export type OutboxItem = RigItem | NoteItem | DraftItem | MeasurementsItem;
export type NewOutboxItem = OutboxItem extends infer I ? (I extends OutboxItem ? Omit<I, "seq"> : never) : never;

export const outboxKey = {
  rig: (rigId: string) => `rig:${rigId}`,
  note: (rigId: string) => `note:${rigId}`,
  draft: (draftId: string) => `draft:${draftId}`,
  measurements: (batchId: string) => `measurements:${batchId}`,
};

/** The rig an item belongs to (its save queue, so a rig's insert goes first). */
export function itemRigId(item: OutboxItem): string {
  switch (item.kind) {
    case "rig":
      return item.row.id;
    case "note":
    case "measurements":
      return item.rigId;
    case "draft":
      return item.draft.rig_id;
  }
}

/** Adds or replaces by key; the list stays in queue order. */
export function putItem(items: OutboxItem[], item: OutboxItem): OutboxItem[] {
  return [...items.filter((i) => i.key !== item.key), item].sort((a, b) => a.seq - b.seq);
}

/** Removes the item only if it's still the version that was sent (not a newer replacement). */
export function removeItem(items: OutboxItem[], key: string, seq: number): OutboxItem[] {
  return items.filter((i) => !(i.key === key && i.seq === seq));
}

export type QueuedState = {
  rigs: Rig[];
  notes: RigNote[];
  measurements: Measurement[];
  drafts: MeasurementDraft[];
};

/**
 * Lays queued changes over a list's rows (from the server or the saved
 * copy), so what you did offline shows after a restart: new rigs, your note,
 * dictations and confirmed rows. Safe to apply twice.
 */
export function applyQueued<S extends QueuedState>(state: S, all: OutboxItem[], me: string, listId: string): S {
  // The outbox holds every list's changes: only this user's, for this list.
  const items = all.filter((i) => i.userId === me && i.listId === listId);
  if (!items.length) return state;
  let { rigs, notes, measurements, drafts } = state;
  for (const item of items) {
    if (item.kind === "rig") {
      if (!rigs.some((r) => r.id === item.rig.id)) rigs = [...rigs, item.rig];
    } else if (item.kind === "note") {
      const others = notes.filter((n) => !(n.rig_id === item.rigId && n.author_id === me));
      notes = item.note && item.body ? [...others, item.note] : others;
    } else if (item.kind === "draft") {
      if (!drafts.some((d) => d.id === item.draft.id)) drafts = [...drafts, item.draft];
    } else {
      const have = new Set(measurements.map((m) => m.id));
      const fresh = item.rows.filter((m) => !have.has(m.id));
      if (fresh.length) measurements = [...measurements, ...fresh];
    }
  }
  // Drafts whose rows are confirmed (queued) are done, whatever the server says yet.
  const confirmed = new Set(items.flatMap((i) => (i.kind === "measurements" ? i.draftIds : [])));
  if (confirmed.size) drafts = drafts.filter((d) => !confirmed.has(d.id));
  return { ...state, rigs, notes, measurements, drafts };
}

const STATUS_RANK = { pending: 0, failed: 1, parsed: 2, saved: 3 } as const;

/**
 * Fresh measurement rows and drafts from the server, plus what's still
 * queued here, keeping a draft's newer local state (read while this screen
 * was open, before the server's copy caught up).
 */
export function mergeMeasureRows(
  fresh: { measurements: Measurement[]; drafts: MeasurementDraft[] },
  local: { measurements: Measurement[]; drafts: MeasurementDraft[] },
  items: OutboxItem[],
  me: string,
  listId: string,
): { measurements: Measurement[]; drafts: MeasurementDraft[] } {
  const queued = applyQueued({ rigs: [], notes: [], ...fresh }, items, me, listId);
  const drafts = queued.drafts.map((d) => {
    const mine = local.drafts.find((l) => l.id === d.id);
    return mine && STATUS_RANK[mine.status] > STATUS_RANK[d.status] ? mine : d;
  });
  return { measurements: queued.measurements, drafts };
}
