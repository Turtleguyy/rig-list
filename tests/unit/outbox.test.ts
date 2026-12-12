import { describe, expect, it } from "vitest";
import {
  applyQueued,
  mergeMeasureRows,
  putItem,
  removeItem,
  type OutboxItem,
  type QueuedState,
} from "@/lib/offline/outbox";
import type { Rig, RigNote } from "@/lib/rig-types";
import type { Measurement, MeasurementDraft } from "@/lib/measurements";

const ME = "me";
const base = (key: string, seq: number) => ({ key, seq, userId: ME, listId: "L" });

const rig = (id: string) => ({ id, name_raw: id }) as unknown as Rig;
const note = (rigId: string, body: string, author: string | null = ME): RigNote => ({
  id: `n-${rigId}-${author}`,
  rig_id: rigId,
  author_id: author,
  body,
  updated_at: "2026-12-12T10:00:00Z",
});
const draft = (id: string, status: MeasurementDraft["status"] = "pending"): MeasurementDraft => ({
  id,
  rig_id: "r1",
  author_id: ME,
  raw_text: "bunk 77 by 96",
  status,
  parsed: null,
  created_at: "2026-12-12T10:00:00Z",
});
const row = (id: string) => ({ id, rig_id: "r1", area: "Bunk", dimension: "width", value_in: 77 }) as Measurement;
const empty: QueuedState = { rigs: [], notes: [], measurements: [], drafts: [] };

describe("putItem / removeItem", () => {
  it("replaces by key and keeps queue order", () => {
    let items: OutboxItem[] = [];
    items = putItem(items, { ...base("note:r1", 1), kind: "note", rigId: "r1", body: "a", note: null });
    items = putItem(items, { ...base("draft:d1", 2), kind: "draft", draft: draft("d1") });
    items = putItem(items, { ...base("note:r1", 3), kind: "note", rigId: "r1", body: "b", note: null });
    expect(items.map((i) => i.key)).toEqual(["draft:d1", "note:r1"]);
    expect((items[1] as { body: string }).body).toBe("b");
  });

  it("removing a sent version leaves its newer replacement", () => {
    const items: OutboxItem[] = [{ ...base("note:r1", 3), kind: "note", rigId: "r1", body: "b", note: null }];
    expect(removeItem(items, "note:r1", 1)).toHaveLength(1);
    expect(removeItem(items, "note:r1", 3)).toHaveLength(0);
  });
});

describe("applyQueued", () => {
  it("adds queued rigs, drafts and rows once, and replaces your note", () => {
    const items: OutboxItem[] = [
      { ...base("rig:r9", 1), kind: "rig", row: { id: "r9" }, meta: [], rig: rig("r9") },
      { ...base("note:r1", 2), kind: "note", rigId: "r1", body: "new", note: note("r1", "new") },
      { ...base("draft:d1", 3), kind: "draft", draft: draft("d1") },
      { ...base("measurements:b1", 4), kind: "measurements", rigId: "r1", rows: [row("m1")], draftIds: [] },
    ];
    const state = { ...empty, rigs: [rig("r1")], notes: [note("r1", "old"), note("r1", "theirs", "them")] };
    const once = applyQueued(state, items, ME, "L");
    const twice = applyQueued(once, items, ME, "L");
    for (const s of [once, twice]) {
      expect(s.rigs.map((r) => r.id)).toEqual(["r1", "r9"]);
      expect(s.notes.map((n) => n.body).sort()).toEqual(["new", "theirs"]);
      expect(s.drafts.map((d) => d.id)).toEqual(["d1"]);
      expect(s.measurements.map((m) => m.id)).toEqual(["m1"]);
    }
  });

  it("an empty queued note removes yours", () => {
    const items: OutboxItem[] = [{ ...base("note:r1", 1), kind: "note", rigId: "r1", body: "", note: null }];
    expect(applyQueued({ ...empty, notes: [note("r1", "old")] }, items, ME, "L").notes).toEqual([]);
  });

  it("drops drafts whose rows are confirmed but not sent yet", () => {
    const items: OutboxItem[] = [
      { ...base("measurements:b1", 1), kind: "measurements", rigId: "r1", rows: [row("m1")], draftIds: ["d1"] },
    ];
    expect(applyQueued({ ...empty, drafts: [draft("d1", "parsed"), draft("d2")] }, items, ME, "L").drafts.map((d) => d.id)).toEqual(["d2"]);
  });

  it("ignores another list's queue", () => {
    const items: OutboxItem[] = [{ ...base("rig:r9", 1), listId: "other", kind: "rig", row: { id: "r9" }, meta: [], rig: rig("r9") }];
    expect(applyQueued(empty, items, ME, "L").rigs).toEqual([]);
  });

  it("ignores another user's queue (shared phone)", () => {
    const items: OutboxItem[] = [{ ...base("rig:r9", 1), userId: "other", kind: "rig", row: { id: "r9" }, meta: [], rig: rig("r9") }];
    expect(applyQueued(empty, items, ME, "L").rigs).toEqual([]);
  });
});

describe("mergeMeasureRows", () => {
  it("keeps a draft's newer local state until the server catches up", () => {
    const local = { measurements: [], drafts: [{ ...draft("d1", "parsed"), parsed: { rows: [] } }] };
    const fresh = { measurements: [], drafts: [draft("d1", "pending")] };
    expect(mergeMeasureRows(fresh, local, [], ME, "L").drafts[0].status).toBe("parsed");
  });

  it("keeps queued rows the server doesn't have yet, and nothing else local", () => {
    const items: OutboxItem[] = [
      { ...base("measurements:b1", 1), kind: "measurements", rigId: "r1", rows: [row("m1")], draftIds: ["d1"] },
    ];
    const local = { measurements: [row("m1"), row("gone")], drafts: [] };
    const fresh = { measurements: [], drafts: [draft("d1", "parsed")] };
    const merged = mergeMeasureRows(fresh, local, items, ME, "L");
    expect(merged.measurements.map((m) => m.id)).toEqual(["m1"]);
    expect(merged.drafts).toEqual([]);
  });
});
