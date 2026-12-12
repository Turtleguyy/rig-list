import { describe, expect, it, vi } from "vitest";
import { busyIds, createSaveStore } from "@/lib/save-store";

type Outcome = { error: { message: string } | null };
const ok = (): Promise<Outcome> => Promise.resolve({ error: null });
const fail = (message = "offline"): Promise<Outcome> => Promise.resolve({ error: { message } });

/** A write that resolves when the test says so. */
function deferred() {
  let resolve!: (o: Outcome) => void;
  const promise = new Promise<Outcome>((r) => (resolve = r));
  return { write: () => promise, resolve };
}

describe("createSaveStore", () => {
  it("tracks a save as pending until it finishes", async () => {
    const store = createSaveStore();
    const d = deferred();
    const done = store.save("rig1:status", d.write);
    expect(store.getSnapshot().pending).toEqual({ "rig1:status": 1 });
    d.resolve({ error: null });
    await expect(done).resolves.toBe(true);
    expect(store.getSnapshot()).toEqual({ pending: {}, failed: {} });
  });

  it("records a failure with a retry, and a successful retry clears it", async () => {
    const store = createSaveStore();
    let attempts = 0;
    await store.save("rig1:edit", () => (++attempts === 1 ? fail("network") : ok()));
    expect(store.getSnapshot().failed["rig1:edit"].message).toBe("network");
    await expect(store.getSnapshot().failed["rig1:edit"].retry()).resolves.toBe(true);
    expect(store.getSnapshot().failed).toEqual({});
    expect(attempts).toBe(2);
  });

  it("reports failures that happen after the screen that started them is gone", async () => {
    // Nothing here is tied to a component: the store outlives any screen.
    const onError = vi.fn();
    const store = createSaveStore(onError);
    const listener = vi.fn();
    store.subscribe(listener);
    const d = deferred();
    void store.save("list:context", d.write);
    // (the Settings screen unmounts here)
    d.resolve({ error: { message: "rls" } });
    await vi.waitFor(() => expect(Object.keys(store.getSnapshot().failed)).toEqual(["list:context"]));
    expect(onError).toHaveBeenCalledWith("list:context", "rls");
    expect(listener).toHaveBeenCalled();
  });

  it("runs one queue in order, so an edit waits for the insert", async () => {
    const store = createSaveStore();
    const log: string[] = [];
    const insert = deferred();
    const a = store.save("r:insert", () => insert.write().then((o) => (log.push("insert"), o)), "r");
    const b = store.save("r:status", () => (log.push("status"), ok()), "r");
    expect(log).toEqual([]);
    insert.resolve({ error: null });
    await Promise.all([a, b]);
    expect(log).toEqual(["insert", "status"]);
  });

  it("retryAll goes oldest first", async () => {
    const store = createSaveStore();
    const log: string[] = [];
    let healthy = false;
    const write = (name: string) => () => (healthy ? (log.push(name), ok()) : fail());
    await store.save("r:insert", write("insert"), "r");
    await store.save("r:status", write("status"), "r");
    healthy = true;
    await store.retryAll();
    expect(log).toEqual(["insert", "status"]);
    expect(store.getSnapshot().failed).toEqual({});
  });

  it("discard drops failures and pending retries for a prefix", async () => {
    const store = createSaveStore();
    const write = vi.fn(fail);
    await store.save("r1:status", write);
    await store.save("r2:status", fail);
    const staleRetry = store.getSnapshot().failed["r1:status"].retry;
    store.discard("r1:");
    expect(Object.keys(store.getSnapshot().failed)).toEqual(["r2:status"]);
    // A retry already handed out for the discarded key does nothing.
    write.mockClear();
    await expect(staleRetry()).resolves.toBe(true);
    expect(write).not.toHaveBeenCalled();
    expect(Object.keys(store.getSnapshot().failed)).toEqual(["r2:status"]);
  });

  it("keeps the snapshot object stable while nothing changes", () => {
    const store = createSaveStore();
    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });
});

describe("busyIds", () => {
  it("collects ids from pending and failed keys", () => {
    expect(
      busyIds({
        pending: { "rig-a:status": 1 },
        failed: { "rig-b:insert": { message: "x", retry: () => Promise.resolve(true) } },
      }),
    ).toEqual(new Set(["rig-a", "rig-b"]));
  });
});
