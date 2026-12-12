import { describe, expect, it } from "vitest";
import { mergeFresh, type RigState } from "@/lib/merge-fresh";
import type { Rig } from "@/lib/rig-types";

const rig = (id: string, status: Rig["status"] = "New") => ({ id, status }) as Rig;
const ours = { origin: "user", verified: true, source_url: null } as const;

const local: RigState = {
  rigs: [rig("saved", "Favorite"), rig("editing", "Seen"), rig("unsent")], // "unsent": insert failed
  rigGroups: { saved: "g1", editing: "g2", unsent: "g1" },
  rigCriteria: [
    { rig_id: "saved", criterion_id: "c", result: "yes", note: null, ...ours },
    { rig_id: "editing", criterion_id: "c", result: "no", note: "local", ...ours },
  ],
  details: [],
  fieldMeta: [],
  notes: [{ id: "n1", rig_id: "editing", author_id: "me", body: "local note", updated_at: "1" }],
};

const fresh: RigState = {
  rigs: [rig("saved", "Pass"), rig("editing", "New"), rig("partners")],
  rigGroups: { saved: "g2", partners: "g1" },
  rigCriteria: [
    { rig_id: "saved", criterion_id: "c", result: "partial", note: null, ...ours },
    { rig_id: "editing", criterion_id: "c", result: "unknown", note: null, ...ours },
  ],
  details: [],
  fieldMeta: [],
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

  it("takes research progress and the photo from the server even for a busy rig", () => {
    const busyLocal = { ...rig("r", "Seen"), research_status: "running", photo_path: null } as Rig;
    const busyFresh = { ...rig("r", "New"), research_status: "done", photo_path: "l/r.jpg" } as Rig;
    const out = mergeFresh(
      { ...local, rigs: [busyLocal] },
      { ...fresh, rigs: [busyFresh] },
      new Set(["r"]),
    ).rigs[0];
    expect(out).toMatchObject({ status: "Seen", research_status: "done", photo_path: "l/r.jpg" });
  });

  describe("research lands on a rig with a pending or failed save", () => {
    const ai = { origin: "ai", verified: false, source_url: "https://m.example" } as const;
    const line = (id: string, label: string, value: string, origin: "ai" | "user", position: number) => ({
      id,
      rig_id: "r",
      section: "Full specs",
      label,
      value,
      position,
      ...(origin === "ai" ? ai : ours),
    });
    // Our failed edit: make "Ours". We confirmed the Tanks line and the
    // criterion; nothing else. The server now has the finished research.
    const before: RigState = {
      ...local,
      rigs: [{ ...rig("r", "Seen"), make: "Ours", master: null, verdict: null, research_status: "running" } as Rig],
      rigCriteria: [{ rig_id: "r", criterion_id: "mine", result: "no", note: null, ...ours }],
      details: [line("old-tanks", "Tanks", "87 gal", "user", 0), line("old-power", "Power", "30 amp", "ai", 1)],
      fieldMeta: [{ rig_id: "r", field: "make", ...ours }],
      notes: [],
    };
    const landed: RigState = {
      ...fresh,
      rigs: [
        {
          ...rig("r", "New"),
          make: "Grand Design",
          master: "Front, queen",
          verdict: "Solid.",
          research_status: "done",
        } as Rig,
      ],
      rigCriteria: [
        { rig_id: "r", criterion_id: "mine", result: "yes", note: null, ...ai },
        { rig_id: "r", criterion_id: "other", result: "partial", note: null, ...ai },
      ],
      details: [line("new-tanks", "Tanks", "90 gal", "ai", 2), line("new-power", "Power", "50 amp", "ai", 3)],
      fieldMeta: [
        { rig_id: "r", field: "make", ...ai },
        { rig_id: "r", field: "master", ...ai },
      ],
      notes: [],
    };
    const m = mergeFresh(before, landed, new Set(["r"]), {
      edits: (id) => (id === "r" ? { make: "Ours" } : undefined),
      saving: (key) => key === "r:status",
    });
    const out = m.rigs[0];

    it("shows the research: verdict, values, the AI's criteria and lines", () => {
      expect(out).toMatchObject({ research_status: "done", verdict: "Solid.", master: "Front, queen" });
      expect(m.rigCriteria.find((rc) => rc.criterion_id === "other")?.result).toBe("partial");
      expect(m.details.find((d) => d.label === "Power")?.value).toBe("50 amp");
      expect(m.fieldMeta.find((f) => f.field === "master")?.origin).toBe("ai");
    });

    it("keeps our unsaved edit, our status, and what we confirmed", () => {
      expect(out).toMatchObject({ make: "Ours", status: "Seen" });
      expect(m.fieldMeta.find((f) => f.field === "make")?.origin).toBe("user");
      expect(m.rigCriteria.find((rc) => rc.criterion_id === "mine")?.result).toBe("no");
      // Our Tanks line replaces the new AI one with the same label.
      expect(m.details.filter((d) => d.label === "Tanks")).toEqual([before.details[0]]);
    });

    it("a photo we removed stays removed until the server agrees", () => {
      const removing = mergeFresh(
        {
          ...before,
          rigs: [{ ...before.rigs[0], photo_path: null, photo_source_url: null, photo_url: null }],
          fieldMeta: [{ rig_id: "r", field: "photo_path", ...ours }],
        },
        {
          ...landed,
          rigs: [{ ...landed.rigs[0], photo_path: "l/r.jpg", photo_source_url: "https://m.example", photo_url: "https://cdn/x" }],
          fieldMeta: [{ rig_id: "r", field: "photo_path", ...ai }],
        },
        new Set(["r"]),
      );
      expect(removing.rigs[0]).toMatchObject({ photo_path: null, photo_url: null, research_status: "done" });
    });
  });

  it("a rig busy with one save shows a partner's other changes (status, group, their note)", () => {
    const m = mergeFresh(
      {
        ...local,
        rigs: [rig("r", "New")],
        rigGroups: { r: "g1" },
        notes: [
          { id: "mine", rig_id: "r", author_id: "me", body: "my unsaved note", updated_at: "1" },
          { id: "theirs", rig_id: "r", author_id: "them", body: "their old note", updated_at: "1" },
        ],
      },
      {
        ...fresh,
        rigs: [rig("r", "Pass")],
        rigGroups: { r: "g2" },
        notes: [
          { id: "mine", rig_id: "r", author_id: "me", body: "my old note", updated_at: "1" },
          { id: "theirs", rig_id: "r", author_id: "them", body: "their new note", updated_at: "2" },
        ],
      },
      new Set(["r"]),
      { saving: (key) => key === "r:note", me: "me" },
    );
    expect(m.rigs[0].status).toBe("Pass");
    expect(m.rigGroups.r).toBe("g2");
    expect(m.notes.map((n) => n.body).sort()).toEqual(["my unsaved note", "their new note"]);
  });

  it("our own unsaved status and group stay", () => {
    const m = mergeFresh(
      { ...local, rigs: [rig("r", "Favorite")], rigGroups: { r: "g1" } },
      { ...fresh, rigs: [rig("r", "New")], rigGroups: { r: "g2" } },
      new Set(["r"]),
      { saving: (key) => key === "r:status" || key === "r:group" },
    );
    expect(m.rigs[0].status).toBe("Favorite");
    expect(m.rigGroups.r).toBe("g1");
  });
});
