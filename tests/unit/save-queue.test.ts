import { describe, expect, it } from "vitest";
import { createQueues, expectRow, sequence, settle } from "@/lib/save-queue";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("createQueues", () => {
  it("runs one queue's tasks in order, even when the first is slower", async () => {
    const run = createQueues();
    const log: string[] = [];
    const slowInsert = run("rig-1", async () => {
      await sleep(30);
      log.push("insert");
    });
    const quickStatus = run("rig-1", async () => {
      log.push("status");
    });
    await Promise.all([slowInsert, quickStatus]);
    expect(log).toEqual(["insert", "status"]);
  });

  it("keeps going after a task fails", async () => {
    const run = createQueues();
    const failed = run("q", async () => {
      throw new Error("offline");
    });
    const next = run("q", async () => "ran");
    await expect(failed).rejects.toThrow("offline");
    await expect(next).resolves.toBe("ran");
  });

  it("runs different queues side by side", async () => {
    const run = createQueues();
    const log: string[] = [];
    const a = run("rig-a", async () => {
      await sleep(30);
      log.push("a");
    });
    const b = run("rig-b", async () => {
      log.push("b");
    });
    await Promise.all([a, b]);
    expect(log).toEqual(["b", "a"]);
  });

  it("a task queued later (a retry) still waits for everything ahead of it", async () => {
    const run = createQueues();
    const log: string[] = [];
    void run("q", async () => {
      await sleep(20);
      log.push("first");
    });
    await sleep(5);
    await run("q", async () => log.push("retry"));
    expect(log).toEqual(["first", "retry"]);
  });
});

describe("settle", () => {
  it("turns a throw into an error outcome", async () => {
    await expect(settle(async () => Promise.reject(new Error("boom")))).resolves.toEqual({ error: { message: "boom" } });
  });
});

describe("sequence", () => {
  it("stops at the first error", async () => {
    const ran: number[] = [];
    const out = await sequence(
      async () => (ran.push(1), { error: null }),
      async () => (ran.push(2), { error: { message: "nope" } }),
      async () => (ran.push(3), { error: null }),
    );
    expect(out).toEqual({ error: { message: "nope" } });
    expect(ran).toEqual([1, 2]);
  });
});

describe("expectRow", () => {
  it("passes when a row was written", async () => {
    await expect(expectRow(Promise.resolve({ data: [{ id: "x" }], error: null }))).resolves.toEqual({ error: null });
  });
  it("fails when the write matched no rows", async () => {
    const out = await expectRow(Promise.resolve({ data: [], error: null }));
    expect(out.error?.message).toMatch(/isn't on the server/);
  });
  it("passes database errors through", async () => {
    await expect(expectRow(Promise.resolve({ data: null, error: { message: "rls" } }))).resolves.toEqual({
      error: { message: "rls" },
    });
  });
});
