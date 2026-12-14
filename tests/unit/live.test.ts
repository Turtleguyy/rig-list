import { describe, expect, it } from "vitest";
import { concernsList, matchesScreen, pairKey, progressOnly, type Change, type OnScreen } from "@/lib/live";

const rig = { id: "r1", list_id: "L", status: "New", price: 66995, tour_urls: ["a"], research_status: "done", photo_url: "x" };
const screen: OnScreen = {
  listId: "L",
  memberIds: new Set(["me", "them"]),
  rigs: new Map([["r1", rig]]),
  rigGroups: { r1: "g1" },
  rigCriteria: new Map([[pairKey("r1", "c1"), { rig_id: "r1", criterion_id: "c1", result: "yes", note: null }]]),
  fieldMeta: new Map([[pairKey("r1", "price"), { rig_id: "r1", field: "price", origin: "user", verified: true }]]),
  notes: new Map([[pairKey("r1", "me"), { id: "n1", rig_id: "r1", author_id: "me", body: "mine", updated_at: "2026-12-12T10:00:00.000Z" }]]),
  details: new Map([["d1", { id: "d1", rig_id: "r1", value: "87 gal", origin: "ai", verified: false }]]),
  measurements: new Map([["m1", { id: "m1", rig_id: "r1", value_in: 30 }]]),
  highlights: new Map([["h1", { id: "h1", rig_id: "r1", note_id: "n1", text: "Steep stairs", pinned: false, dismissed: false }]]),
  prefsVersion: 3,
  rowIds: new Set(["g1", "c1", "d1", "n1", "m1"]),
};
const change = (table: string, eventType: Change["eventType"], row: Record<string, unknown>): Change => ({
  table,
  eventType,
  new: eventType === "DELETE" ? {} : row,
  old: eventType === "DELETE" ? row : {},
});

describe("concernsList", () => {
  it("re-reads for another person's change to a rig here, not elsewhere", () => {
    expect(concernsList(change("rigs", "UPDATE", { ...rig, status: "Favorite" }), screen)).toBe(true);
    expect(concernsList(change("rigs", "INSERT", { id: "r9", list_id: "L", status: "New" }), screen)).toBe(true);
    expect(concernsList(change("rigs", "UPDATE", { id: "x", list_id: "other" }), screen)).toBe(false);
  });

  it("skips the echo of your own save (same values, string numbers and new timestamps included)", () => {
    const echo = { ...rig, price: "66995", updated_at: "2026-12-12T10:00:01+00:00", created_by: "me" };
    expect(concernsList(change("rigs", "UPDATE", echo), screen)).toBe(false);
    expect(concernsList(change("rig_groups", "INSERT", { rig_id: "r1", group_id: "g1", list_id: "L" }), screen)).toBe(false);
    expect(concernsList(change("rig_groups", "UPDATE", { rig_id: "r1", group_id: "g2", list_id: "L" }), screen)).toBe(true);
    expect(concernsList(change("rig_criteria", "UPDATE", { rig_id: "r1", criterion_id: "c1", result: "yes", note: null }), screen)).toBe(false);
    expect(concernsList(change("rig_criteria", "UPDATE", { rig_id: "r1", criterion_id: "c1", result: "no", note: null }), screen)).toBe(true);
    expect(concernsList(change("rig_field_meta", "UPDATE", { rig_id: "r1", field: "price", origin: "user", verified: true }), screen)).toBe(false);
    expect(concernsList(change("rig_measurements", "INSERT", { id: "m1", rig_id: "r1", value_in: 30 }), screen)).toBe(false);
    expect(concernsList(change("rig_measurements", "UPDATE", { id: "m1", rig_id: "r1", value_in: 32 }), screen)).toBe(true);
    expect(concernsList(change("user_list_prefs", "UPDATE", { list_id: "L", version: 3 }), screen)).toBe(false);
    expect(concernsList(change("user_list_prefs", "UPDATE", { list_id: "L", version: 4 }), screen)).toBe(true);
    expect(concernsList(change("rig_measurements", "INSERT", { id: "m2", rig_id: "r1" }), screen)).toBe(true);
  });

  it("notes: your echo is skipped (whatever its server id), your edit from another device isn't", () => {
    const echo = { id: "server-id", rig_id: "r1", author_id: "me", body: "mine", updated_at: "2026-12-12T10:00:02+00:00" };
    expect(concernsList(change("rig_notes", "INSERT", echo), screen)).toBe(false);
    expect(concernsList(change("rig_notes", "UPDATE", { ...echo, body: "edited on the laptop" }), screen)).toBe(true);
    expect(concernsList(change("rig_notes", "INSERT", { id: "n2", rig_id: "r1", author_id: "them", body: "hi" }), screen)).toBe(true);
  });

  it("matches deletes (primary key only) against what's on screen", () => {
    expect(concernsList(change("rigs", "DELETE", { id: "r1" }), screen)).toBe(true);
    expect(concernsList(change("rigs", "DELETE", { id: "r7" }), screen)).toBe(false);
    expect(concernsList(change("rig_notes", "DELETE", { id: "n1" }), screen)).toBe(true);
    expect(concernsList(change("rig_measurements", "DELETE", { id: "nope" }), screen)).toBe(false);
    expect(concernsList(change("groups", "DELETE", { id: "g1" }), screen)).toBe(true);
    expect(concernsList(change("rig_groups", "DELETE", { rig_id: "r1", group_id: "g1" }), screen)).toBe(true);
    expect(concernsList(change("rig_groups", "DELETE", { rig_id: "r1", group_id: "old" }), screen)).toBe(false);
    expect(concernsList(change("rig_criteria", "DELETE", { rig_id: "r1", criterion_id: "c1" }), screen)).toBe(true);
    expect(concernsList(change("list_members", "DELETE", { list_id: "L", user_id: "u" }), screen)).toBe(true);
  });

  it("list-level changes and names of people in the list", () => {
    expect(concernsList(change("lists", "UPDATE", { id: "L" }), screen)).toBe(true);
    expect(concernsList(change("lists", "UPDATE", { id: "other" }), screen)).toBe(false);
    expect(concernsList(change("groups", "INSERT", { id: "g2", list_id: "L" }), screen)).toBe(true);
    expect(concernsList(change("profiles", "UPDATE", { id: "them", display_name: "T" }), screen)).toBe(true);
    expect(concernsList(change("profiles", "UPDATE", { id: "stranger" }), screen)).toBe(false);
  });

  it("a research restart (only its start time changes) re-reads; the same instant in another format doesn't", () => {
    const running = { ...rig, research_status: "running", research_started_at: "2026-12-12T10:00:00.000Z" };
    const screen2 = { ...screen, rigs: new Map([["r1", running]]) };
    expect(concernsList(change("rigs", "UPDATE", { ...running, research_started_at: "2026-12-12T10:00:00+00:00" }), screen2)).toBe(false);
    expect(concernsList(change("rigs", "UPDATE", { ...running, research_started_at: "2026-12-12T10:07:00+00:00" }), screen2)).toBe(true);
  });

  it("ignores tables it doesn't know", () => {
    expect(concernsList(change("measurement_drafts", "INSERT", { rig_id: "r1" }), screen)).toBe(false);
  });
});

describe("matchesScreen", () => {
  it("compares arrays and nulls", () => {
    expect(matchesScreen({ tour_urls: ["a"], note: null }, { tour_urls: ["a"], note: undefined })).toBe(true);
    expect(matchesScreen({ tour_urls: ["a", "b"] }, { tour_urls: ["a"] })).toBe(false);
    expect(matchesScreen({}, undefined)).toBe(false);
  });
});

describe("progressOnly", () => {
  const running = { ...rig, research_status: "running", research_progress: { at: 1, now: "Searching for listings…" } };
  const on: OnScreen = { ...screen, rigs: new Map([["r1", running]]) };
  const next = { at: 2, now: "Reading grandesignrv.com…" };

  it("a research progress line alone is patched in, not a re-read of the list", () => {
    const c = change("rigs", "UPDATE", { ...running, research_progress: next, updated_at: "2026-12-14T10:00:00+00:00" });
    expect(progressOnly(c, on)).toBe(true);
  });

  it("a part landing (new values) is a re-read, progress or not", () => {
    expect(progressOnly(change("rigs", "UPDATE", { ...running, research_progress: next, price: 1 }), on)).toBe(false);
    expect(concernsList(change("rigs", "UPDATE", { ...running, research_progress: next, price: 1 }), on)).toBe(true);
  });

  it("not for the same progress again, another list, an unknown rig or other tables", () => {
    expect(progressOnly(change("rigs", "UPDATE", running), on)).toBe(false);
    expect(progressOnly(change("rigs", "UPDATE", { ...running, list_id: "other", research_progress: next }), on)).toBe(false);
    expect(progressOnly(change("rigs", "UPDATE", { ...running, id: "r9", research_progress: next }), on)).toBe(false);
    expect(progressOnly(change("rig_details", "UPDATE", { id: "d1", rig_id: "r1", research_progress: next }), on)).toBe(false);
  });
});
