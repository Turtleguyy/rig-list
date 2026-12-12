import { describe, expect, it } from "vitest";
import { afterPair, fetchAll } from "@/lib/fetch-all";

type Row = { id: number };

/**
 * A fake keyset endpoint: rows ordered by id, `cap` rows per response, and an
 * exact count of the rows after the cursor, like PostgREST with count=exact.
 * `between` runs between requests, to change the table mid-read.
 */
function server(total: number, cap: number, between?: (table: Row[], call: number) => void) {
  const table: Row[] = Array.from({ length: total }, (_, i) => ({ id: i }));
  let calls = 0;
  const page = (after: Row | null) => {
    if (calls > 0) between?.(table, calls);
    calls++;
    const remaining = table.filter((r) => after === null || r.id > after.id);
    return Promise.resolve({ data: remaining.slice(0, cap), error: null, count: remaining.length });
  };
  return { table, page, calls: () => calls };
}

describe("fetchAll", () => {
  it("reads past the server's row cap", async () => {
    const s = server(2500, 1000);
    expect((await fetchAll("t", s.page)).map((r) => r.id)).toEqual(s.table.map((r) => r.id));
    expect(s.calls()).toBe(3);
  });

  it("works whatever the cap is", async () => {
    const s = server(1100, 300);
    expect(await fetchAll("t", s.page)).toHaveLength(1100);
  });

  it("makes one request for a small table, and handles an empty one", async () => {
    const small = server(40, 1000);
    expect(await fetchAll("t", small.page)).toHaveLength(40);
    expect(small.calls()).toBe(1);
    expect(await fetchAll("t", server(0, 1000).page)).toEqual([]);
  });

  it("doesn't skip a row when an earlier one is deleted mid-read", async () => {
    // Offset paging would lose the row that slid from index 1000 to 999.
    const s = server(2000, 1000, (table, call) => {
      if (call === 1) table.splice(5, 1); // partner deletes row 5 after page 1
    });
    const ids = (await fetchAll("t", s.page)).map((r) => r.id);
    expect(ids).toHaveLength(2000); // row 5 was already read; nothing after it is lost
    expect(new Set(ids).size).toBe(2000);
    expect(ids).toContain(1000);
  });

  it("doesn't repeat a row when one is added mid-read", async () => {
    const s = server(2000, 1000, (table, call) => {
      if (call === 1) table.unshift({ id: -1 }); // lands before the cursor
    });
    const ids = (await fetchAll("t", s.page)).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(2000);
  });

  it("fails loudly instead of returning a partial list", async () => {
    const stuck = () => Promise.resolve({ data: [], error: null, count: 5 });
    await expect(fetchAll("rig_details", stuck)).rejects.toThrow("rig_details: 5 rows remain but none came back");
    const noCount = () => Promise.resolve({ data: [{ id: 1 }], error: null, count: null });
    await expect(fetchAll("t", noCount)).rejects.toThrow(/count/);
    const failing = () => Promise.resolve({ data: null, error: { message: "boom" }, count: null });
    await expect(fetchAll("t", failing)).rejects.toThrow("t: boom");
  });
});

describe("afterPair", () => {
  it("builds the keyset filter for a two-column key", () => {
    expect(afterPair("rig_id", "criterion_id", { rig_id: "r1", criterion_id: "c9" })).toBe(
      "rig_id.gt.r1,and(rig_id.eq.r1,criterion_id.gt.c9)",
    );
  });
});
