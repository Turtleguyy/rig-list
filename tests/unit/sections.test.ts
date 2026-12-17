import { describe, expect, it } from "vitest";
import { activeRigsPerGroup, buildSections, compareRigs, reorder, summarize } from "@/lib/sections";
import type { Group, Status } from "@/lib/rig-types";

function rig(id: string, price: number | null, status: Status = "New") {
  return { id, price, status, name_raw: id };
}
function group(id: string, position: number, created_at = "2026-01-01"): Group {
  return { id, list_id: "L", name: id.toUpperCase(), position, created_at };
}

describe("compareRigs", () => {
  it("puts favorites first, then cheapest, then no price last", () => {
    const rigs = [rig("ask", null), rig("b", 80_000), rig("fav", 99_000, "Favorite"), rig("a", 60_000), rig("favAsk", null, "Favorite")];
    expect(rigs.sort(compareRigs).map((r) => r.id)).toEqual(["fav", "favAsk", "a", "b", "ask"]);
  });
});

describe("buildSections", () => {
  const groups = [group("two", 1), group("top", 0)];
  const rigs = [
    rig("r1", 70_000),
    rig("r2", 50_000),
    rig("r3", 40_000, "Pass"),
    rig("r4", 30_000),
    rig("r5", null, "Sold"),
    rig("r6", 20_000),
  ];
  const rigGroups = { r1: "top", r2: "top", r3: "top", r4: "two", r6: "deleted-group" };

  const sections = buildSections(rigs, groups, rigGroups);

  it("orders groups by position, then Everything else, then Passed & sold", () => {
    expect(sections.map((s) => s.title)).toEqual(["TOP", "TWO", "Everything else", "Passed & sold"]);
  });
  it("sorts within a section and sends Pass/Sold to the end whatever their group", () => {
    expect(sections.map((s) => s.rigs.map((r) => r.id))).toEqual([["r2", "r1"], ["r4"], ["r6"], ["r3", "r5"]]);
  });
  it("keeps empty groups so they can be filed into", () => {
    const empty = buildSections([], groups, {});
    expect(empty.map((s) => s.rigs.length)).toEqual([0, 0, 0, 0]);
  });
  it("breaks position ties by creation order", () => {
    const tied = buildSections([], [group("b", 0, "2026-02-01"), group("a", 0, "2026-01-01")], {});
    expect(tied.slice(0, 2).map((s) => s.title)).toEqual(["A", "B"]);
  });
});

describe("summarize", () => {
  it("counts totals, active, lowest active price, favorites and active per group", () => {
    const rigs = [rig("a", 70_000, "Favorite"), rig("b", 10_000, "Sold"), rig("c", null), rig("d", 55_000, "Pass")];
    const s = summarize(rigs, [group("top", 0)], { a: "top", d: "top" });
    expect(s).toEqual({
      total: 4,
      active: 2,
      lowestActivePrice: 70_000,
      favorites: 1,
      perGroup: [{ groupId: "top", name: "TOP", count: 1 }],
    });
  });
  it("has no lowest price when no active rig is priced", () => {
    expect(summarize([rig("a", null)], [], {}).lowestActivePrice).toBeNull();
  });
});

describe("reorder", () => {
  const items = [
    { id: "a", position: 0 },
    { id: "b", position: 1 },
    { id: "c", position: 2 },
  ];
  it("swaps with a neighbour in two writes", () => {
    const { order, writes } = reorder(items, 2, -1);
    expect(order.map((i) => i.id)).toEqual(["a", "c", "b"]);
    expect(writes).toEqual([
      { id: "c", position: 1 },
      { id: "b", position: 2 },
    ]);
  });
  it("does nothing past either end", () => {
    expect(reorder(items, 0, -1).writes).toEqual([]);
    expect(reorder(items, 2, 1).writes).toEqual([]);
  });
  it("repairs duplicate positions", () => {
    const dupes = items.map((i) => ({ ...i, position: 0 }));
    const { order, writes } = reorder(dupes, 0, 1);
    expect(order.map((i) => [i.id, i.position])).toEqual([
      ["b", 0],
      ["a", 1],
      ["c", 2],
    ]);
    expect(writes).toEqual([
      { id: "a", position: 1 },
      { id: "c", position: 2 },
    ]);
  });
});

describe("activeRigsPerGroup", () => {
  it("counts only rigs that would move to Everything else (not Pass/Sold)", () => {
    expect(
      activeRigsPerGroup([
        { group_id: "g", status: "New" },
        { group_id: "g", status: "Favorite" },
        { group_id: "g", status: "Pass" },
        { group_id: "g", status: "Sold" },
        { group_id: "g", status: "Pass" },
        { group_id: "h", status: "Sold" },
      ]),
    ).toEqual({ g: 2 });
  });
});


it("shows the same rig in trips and its regular group without changing summary totals", () => {
  const rigs = [rig("r", 50000), rig("s", 10000, "Sold")];
  const groups = [group("top", 0)];
  const trip = { id: "t", list_id: "L", name: "Visit", created_at: "2026-01-01" };
  const member = (id: string) => ({ id, list_id: "L", trip_id: "t", rig_id: id, toured: false });
  const sections = buildSections(rigs, groups, { r: "top" }, [trip], [member("r"), member("s")]);
  expect(sections.map(s => s.kind)).toEqual(["trip","group","ungrouped","closed"]);
  expect(sections[0].rigs.map(r => r.id)).toEqual(["s","r"]);
  expect(sections[1].rigs.map(r => r.id)).toEqual(["r"]);
  expect(summarize(rigs, groups, {r:"top"}).total).toBe(2);
});
