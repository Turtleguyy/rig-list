import { describe, expect, it } from "vitest";
import { createPendingEdits } from "@/lib/pending-edits";
import { createSaveStore } from "@/lib/save-store";
import type { Rig } from "@/lib/rig-types";
import type { RigPatch } from "@/lib/rig-edit";

describe("createPendingEdits", () => {
  it("each write carries every unsaved field, newest values winning", () => {
    const edits = createPendingEdits();
    expect(edits.add("r", { price: 50000 })).toEqual({ price: 50000 });
    expect(edits.add("r", { location: "Boise", price: 51000 })).toEqual({ price: 51000, location: "Boise" });
  });

  it("a landed write forgets what it saved", () => {
    const edits = createPendingEdits();
    const all = edits.add("r", { price: 50000, location: "Boise" });
    edits.saved("r", all);
    expect(edits.get("r")).toBeUndefined();
  });

  it("a field edited again while its write was in flight keeps the newer value", () => {
    const edits = createPendingEdits();
    const first = edits.add("r", { price: 50000, location: "Boise" });
    edits.add("r", { price: 52000 }); // queued behind the first write
    edits.saved("r", first);
    expect(edits.get("r")).toEqual({ price: 52000 });
  });

  it("compares arrays by identity, so a re-edited link list isn't forgotten", () => {
    const edits = createPendingEdits();
    const first = edits.add("r", { tour_urls: ["a"] });
    edits.add("r", { tour_urls: ["a", "b"] });
    edits.saved("r", first);
    expect(edits.get("r")).toEqual({ tour_urls: ["a", "b"] });
  });

  it("keeps rigs apart, and drop forgets a deleted rig", () => {
    const edits = createPendingEdits();
    edits.add("r1", { price: 1 });
    edits.add("r2", { price: 2 });
    edits.drop("r1");
    expect(edits.get("r1")).toBeUndefined();
    expect(edits.get("r2")).toEqual({ price: 2 });
  });

  it("apply lays unsaved edits over fresh rows", () => {
    const edits = createPendingEdits();
    const rigs = [{ id: "r1", price: 1, location: "A" }, { id: "r2", price: 2, location: "B" }] as Rig[];
    expect(edits.apply(rigs)).toBe(rigs); // nothing unsaved: same array
    edits.add("r2", { location: "C" });
    expect(edits.apply(rigs)).toEqual([rigs[0], { id: "r2", price: 2, location: "C" }]);
  });
});

describe("with the save store (the bug this fixes)", () => {
  type Outcome = { error: { message: string } | null };
  const fakeServer = () => {
    const row: Record<string, unknown> = {};
    let healthy = true;
    return {
      row,
      setHealthy: (v: boolean) => (healthy = v),
      write: (patch: RigPatch) => (): Promise<Outcome> => {
        if (!healthy) return Promise.resolve({ error: { message: "offline" } });
        Object.assign(row, patch);
        return Promise.resolve({ error: null });
      },
    };
  };

  /** What updateRig does: every edit goes out with all unsaved fields under one key. */
  const editor = (store: ReturnType<typeof createSaveStore>, server: ReturnType<typeof fakeServer>) => {
    const edits = createPendingEdits();
    return (patch: RigPatch) => {
      const all = edits.add("r", patch);
      return store.save("r:edit", async () => {
        const res = await server.write(all)();
        if (!res.error) edits.saved("r", all);
        return res;
      });
    };
  };

  it("a failed edit isn't lost when a later edit of another field succeeds", async () => {
    const store = createSaveStore();
    const server = fakeServer();
    const edit = editor(store, server);
    server.setHealthy(false);
    await edit({ price: 50000 });
    expect(Object.keys(store.getSnapshot().failed)).toEqual(["r:edit"]);
    server.setHealthy(true);
    await edit({ location: "Boise" });
    expect(server.row).toEqual({ price: 50000, location: "Boise" });
    expect(store.getSnapshot().failed).toEqual({});
  });

  it("if the later edit fails too, one retry saves both", async () => {
    const store = createSaveStore();
    const server = fakeServer();
    const edit = editor(store, server);
    server.setHealthy(false);
    await edit({ price: 50000 });
    const staleRetry = store.getSnapshot().failed["r:edit"].retry;
    await edit({ location: "Boise" });
    server.setHealthy(true);
    await staleRetry(); // replaced: no-op
    expect(server.row).toEqual({});
    await store.getSnapshot().failed["r:edit"].retry();
    expect(server.row).toEqual({ price: 50000, location: "Boise" });
    expect(store.getSnapshot().failed).toEqual({});
  });
});
