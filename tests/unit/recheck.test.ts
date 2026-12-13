import { describe, expect, it } from "vitest";
import {
  RECHECK_STALE_MS,
  answerView,
  buildRecheckPayload,
  needsRecheck,
  recheckPrompt,
  recheckView,
  type RecheckInput,
  type StampedAnswer,
} from "@/lib/recheck/rules";

const room = { id: "crit-room", kind: "must" as const, name: "Second bedroom", description: "A real room with a door", revision: 2 };
const desk = { id: "crit-desk", kind: "nice" as const, name: "Desk", description: "", revision: 1 };

const ai = (over: Partial<StampedAnswer> = {}): StampedAnswer => ({
  result: "yes",
  note: "Bunk room with a door",
  origin: "ai",
  verified: false,
  source_url: null,
  criterion_revision: 2,
  ...over,
});

describe("answerView", () => {
  it("no answer reads ?", () => {
    expect(answerView(room, undefined)).toEqual({ result: "unknown", note: null, stale: false, unverified: false });
  });
  it("an AI answer to the current version shows, unverified", () => {
    expect(answerView(room, ai())).toMatchObject({ result: "yes", stale: false, unverified: true });
  });
  it("an AI answer to an older version reads ? until re-checked", () => {
    const view = answerView(room, ai({ criterion_revision: 1 }));
    expect(view).toMatchObject({ result: "unknown", stale: true, unverified: false });
    expect(view.note).toMatch(/re-check/);
  });
  it("our own answer always stands, whatever the revision", () => {
    expect(answerView(room, ai({ origin: "user", verified: true, criterion_revision: 1, result: "no" }))).toMatchObject({
      result: "no",
      stale: false,
      unverified: false,
    });
  });
  it("an answer with no stamp (read before revisions) counts as current", () => {
    expect(answerView(room, ai({ criterion_revision: null }))).toMatchObject({ result: "yes", stale: false });
  });
  it("a criterion with no revision counts as revision 1", () => {
    expect(answerView({ ...desk, revision: undefined }, ai({ criterion_revision: 1 }))).toMatchObject({ stale: false });
  });
});

describe("needsRecheck", () => {
  const rig = { id: "r1", status: "New" as const };
  const answers = (entries: [string, StampedAnswer][]) => new Map(entries);

  it("a criterion with no answer needs one", () => {
    expect(needsRecheck(rig, [room, desk], answers([["crit-room", ai()]]), true)).toBe(true);
  });
  it("an AI answer to an older version needs one", () => {
    expect(needsRecheck(rig, [room], answers([["crit-room", ai({ criterion_revision: 1 })]]), true)).toBe(true);
  });
  it("up to date: no", () => {
    expect(needsRecheck(rig, [room, desk], answers([["crit-room", ai()], ["crit-desk", ai({ criterion_revision: 1 })]]), true)).toBe(false);
  });
  it("our own answers never need one", () => {
    expect(needsRecheck(rig, [room], answers([["crit-room", ai({ origin: "user", criterion_revision: 1 })]]), true)).toBe(false);
  });
  it("nothing to judge from (no details, no measurements): no", () => {
    expect(needsRecheck(rig, [room], answers([]), false)).toBe(false);
  });
  it("passed and sold rigs: no", () => {
    expect(needsRecheck({ id: "r1", status: "Pass" }, [room], answers([]), true)).toBe(false);
    expect(needsRecheck({ id: "r1", status: "Sold" }, [room], answers([]), true)).toBe(false);
  });
  it("a list with no criteria: no", () => {
    expect(needsRecheck(rig, [], answers([]), true)).toBe(false);
  });
});

describe("recheckView", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  it("running is busy, until it's stale", () => {
    expect(recheckView({ recheck_status: "running", recheck_error: null, recheck_started_at: "2026-12-15T11:59:00Z" }, now).kind).toBe("busy");
    const old = new Date(now - RECHECK_STALE_MS - 1000).toISOString();
    expect(recheckView({ recheck_status: "running", recheck_error: null, recheck_started_at: old }, now)).toEqual({
      kind: "failed",
      error: "Re-check timed out",
    });
  });
  it("failed shows its error", () => {
    expect(recheckView({ recheck_status: "failed", recheck_error: "Busy", recheck_started_at: null }, now)).toEqual({ kind: "failed", error: "Busy" });
  });
  it("nothing going on", () => {
    expect(recheckView({ recheck_status: null, recheck_error: null, recheck_started_at: null }, now).kind).toBe("none");
  });
});

describe("buildRecheckPayload", () => {
  const criteria = [
    { ...room, shortId: "c1" },
    { ...desk, shortId: "c2" },
  ];
  it("maps short ids back with each criterion's revision", () => {
    const payload = buildRecheckPayload(
      {
        criteria: [
          { criterion_id: "c1", result: "partial", note: " 6′5″ wide by tape " },
          { criterion_id: "c2", result: "yes", note: "Dinette" },
        ],
        verdict: " Fits. ",
        tone: "maybe",
      },
      criteria,
      new Set(),
    );
    expect(payload).toEqual({
      criteria: [
        { criterion_id: "crit-room", revision: 2, result: "partial", note: "6′5″ wide by tape" },
        { criterion_id: "crit-desk", revision: 1, result: "yes", note: "Dinette" },
      ],
      verdict: "Fits.",
      tone: "maybe",
    });
  });
  it("a criterion the AI left out still gets an answer (unknown), so the rig stops asking", () => {
    const payload = buildRecheckPayload(
      { criteria: [{ criterion_id: "c1", result: "yes", note: "Door" }], verdict: "v", tone: "maybe" },
      criteria,
      new Set(),
    );
    expect(payload.criteria).toEqual([
      { criterion_id: "crit-room", revision: 2, result: "yes", note: "Door" },
      { criterion_id: "crit-desk", revision: 1, result: "unknown", note: "Not enough detail to say" },
    ]);
  });
  it("drops unknown ids, repeats, and criteria we decided ourselves", () => {
    const payload = buildRecheckPayload(
      {
        criteria: [
          { criterion_id: "c9", result: "yes", note: "" },
          { criterion_id: "c2", result: "yes", note: "first" },
          { criterion_id: "c2", result: "no", note: "second" },
          { criterion_id: "c1", result: "no", note: "ours" },
        ],
        verdict: "v",
        tone: "no",
      },
      criteria,
      new Set(["crit-room"]),
    );
    expect(payload.criteria).toEqual([{ criterion_id: "crit-desk", revision: 1, result: "yes", note: "first" }]);
  });
});

describe("recheckPrompt", () => {
  const input: RecheckInput = {
    rig: {
      name_raw: "2026 Testline Ridge 395",
      year: 2026,
      make: "Testline",
      model: "Ridge 395",
      type: "Fifth wheel",
      price: 66995,
      length_ft: 41.5,
      dry_weight_lb: 14200,
      gvwr_lb: null,
      pin_weight_lb: null,
      sleeps: 6,
      master: "Front, king",
      truck_class: "1-ton",
    },
    context: "Two adults, one works remotely.",
    criteria: [
      { ...room, shortId: "c1" },
      { ...desk, shortId: "c2" },
    ],
    decided: new Map([["crit-desk", { result: "yes" as const, note: "Dinette works" }]]),
    details: [
      { section: "Full specs", label: "Rooms", value: "Rear bunk room with door" },
      { section: "Full specs", label: "Tanks", value: "Fresh 87 gal" },
      { section: "A/C", label: "", value: "Two units" },
    ],
    measurements: [
      { area: "Bunk room", dimension: "width", value_in: 77, note: null, source: "tape" },
      { area: "Bunk room", dimension: "width", value_in: 80, note: null, source: "spec" },
    ],
    highlights: ["Stairs to the loft are steep"],
  };
  const text = recheckPrompt(input);

  it("lists criteria with short ids, and what the shoppers decided", () => {
    expect(text).toContain("- id c1 · MUST-HAVE · Second bedroom: A real room with a door");
    expect(text).toContain("DECIDED by the shoppers: yes (Dinette works)");
    expect(text).not.toContain("crit-room");
  });
  it("gives tape measurements apart from brochure specs, in feet and inches", () => {
    expect(text).toMatch(/Tape measurements \(taken in person\):\n- Bunk room width: 6′5″ \(77″\)/);
    expect(text).toMatch(/Spec measurements \(brochure\):\n- Bunk room width: 6′8″ \(80″\)/);
  });
  it("includes card values, detail sections and notes' highlights", () => {
    expect(text).toContain("Rig: 2026 Testline Ridge 395");
    expect(text).toContain("Dry weight: 14,200 lb (loaded est. 15,700 lb)");
    expect(text).toContain("[Full specs]\n- Rooms: Rear bunk room with door\n- Tanks: Fresh 87 gal\n[A/C]\n- Two units");
    expect(text).toContain("- Stairs to the loft are steep");
    expect(text).toContain("Two adults, one works remotely.");
  });
  it("says so when there's nothing", () => {
    const empty = recheckPrompt({ ...input, details: [], measurements: [], highlights: [], context: "" });
    expect(empty).toContain("Detail lines:\n(none)");
    expect(empty).toContain("Tape measurements (taken in person):\n(none)");
    expect(empty).toContain("(none given)");
  });
});
