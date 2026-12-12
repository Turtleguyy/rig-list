import { describe, expect, it } from "vitest";
import { mergeFresh, type RigState } from "@/lib/merge-fresh";
import type { Rig } from "@/lib/rig-types";

const rig = (id: string, status: Rig["status"] = "New") => ({ id, status }) as Rig;

const local: RigState = {
  rigs: [rig("saved", "Favorite"), rig("editing", "Seen"), rig("unsent")], // "unsent": insert failed
  rigGroups: { saved: "g1", editing: "g2", unsent: "g1" },
  rigCriteria: [
    { rig_id: "saved", criterion_id: "c", result: "yes", note: null },
    { rig_id: "editing", criterion_id: "c", result: "no", note: "local" },
  ],
  notes: [{ id: "n1", rig_id: "editing", author_id: "me", body: "local note", updated_at: "1" }],
};

const fresh: RigState = {
  rigs: [rig("saved", "Pass"), rig("editing", "New"), rig("partners")],
  rigGroups: { saved: "g2", partners: "g1" },
  rigCriteria: [
    { rig_id: "saved", criterion_id: "c", result: "partial", note: null },
    { rig_id: "editing", criterion_id: "c", result: "unknown", note: null },
  ],
  notes: [{ id: "n2", rig_id: "partners", author_id: "them", body: "theirs", updated_at: "2" }],
};

describe("mergeFresh", () => {
  it("takes fresh data as-is when nothing is pending or failed", () => {
    expect(mergeFresh(local, fresh, new Set())).toBe(fresh);
  });

  const merged = mergeFresh(local, fresh, new Set(["editing", "unsent"]));

  it("keeps a rig whose insert hasn't reached the server (its card and chip stay)", () => {
    expect(merged.rigs.map((r) => r.id)).toEqual(["saved", "editing", "partners", "unsent"]);
    expect(merged.rigGroups.unsent).toBe("g1");
  });

  it("keeps the local copy of a rig with a pending or failed save", () => {
    expect(merged.rigs.find((r) => r.id === "editing")?.status).toBe("Seen");
    expect(merged.rigGroups.editing).toBe("g2");
    expect(merged.rigCriteria.find((rc) => rc.rig_id === "editing")?.note).toBe("local");
    expect(merged.notes.find((n) => n.rig_id === "editing")?.body).toBe("local note");
  });

  it("takes fresh data for every other rig, including the partner's changes", () => {
    expect(merged.rigs.find((r) => r.id === "saved")?.status).toBe("Pass");
    expect(merged.rigGroups.saved).toBe("g2");
    expect(merged.rigGroups.partners).toBe("g1");
    expect(merged.rigCriteria.find((rc) => rc.rig_id === "saved")?.result).toBe("partial");
    expect(merged.notes.find((n) => n.rig_id === "partners")?.body).toBe("theirs");
  });

  it("an unfiled busy rig stays unfiled even if fresh data has a group for it", () => {
    const m = mergeFresh(
      { ...local, rigGroups: {} },
      { ...fresh, rigGroups: { editing: "g1" } },
      new Set(["editing"]),
    );
    expect(m.rigGroups.editing).toBeUndefined();
  });
});
