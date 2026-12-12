// Server-side research pieces: the photo fetch guard (against a local HTTP
// server), the photo step's deadline, the photo removal order, and the
// browser's server clock.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeFetch, type Resolved } from "@/lib/research/safe-fetch";
import { attachPhoto } from "@/lib/research/photo";
import { removeRigPhoto } from "@/lib/photo-remove";
import { offsetFrom, serverNow, syncServerClock } from "@/lib/server-clock";

let server: http.Server;
let port = 0;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/page") return res.end("<html>hello</html>");
    if (req.url === "/big") return res.end("x".repeat(5000));
    if (req.url?.startsWith("/to/")) {
      res.writeHead(302, { location: decodeURIComponent(req.url.slice(4)) });
      return res.end();
    }
    if (req.url === "/loop") {
      res.writeHead(302, { location: "/loop" });
      return res.end();
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const opts = { maxBytes: 1000, timeoutMs: 3000, accept: "text/html" };
const v4 = (address: string): Resolved => ({ address, family: 4 });

describe("safeFetch", () => {
  // In these tests 127.0.0.1 stands for "a public address" (only 127.0.0.9 is
  // blocked), so the local server can play the outside world.
  const onlyNine = (a: string) => a === "127.0.0.9";

  it("connects to the address it checked: one lookup per connection", async () => {
    // DNS that answers differently the second time (rebinding). A separate
    // check-then-fetch would look up twice and connect to the blocked one.
    const answers = [v4("127.0.0.1"), v4("127.0.0.9")];
    const resolve = vi.fn(async () => [answers.shift()!]);
    const out = await safeFetch(`http://rebind.test:${port}/page`, opts, { resolve, isBlocked: onlyNine });
    expect(out.body.toString()).toBe("<html>hello</html>");
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("refuses a host that resolves to a blocked address", async () => {
    const resolve = async () => [v4("127.0.0.9")];
    await expect(safeFetch(`http://inside.test:${port}/page`, opts, { resolve, isBlocked: onlyNine })).rejects.toThrow(
      /blocked host inside\.test/,
    );
  });

  it("refuses if any of a host's addresses is blocked", async () => {
    const resolve = async () => [v4("127.0.0.1"), v4("127.0.0.9")];
    await expect(safeFetch(`http://mixed.test:${port}/page`, opts, { resolve, isBlocked: onlyNine })).rejects.toThrow(/blocked/);
  });

  it("checks every redirect hop again", async () => {
    const resolve = async (host: string) => [v4(host === "evil.test" ? "127.0.0.9" : "127.0.0.1")];
    const next = encodeURIComponent(`http://evil.test:${port}/page`);
    await expect(
      safeFetch(`http://ok.test:${port}/to/${next}`, opts, { resolve, isBlocked: onlyNine }),
    ).rejects.toThrow(/blocked host evil\.test/);
  });

  it("refuses literal private addresses with the real rules (no DNS involved)", async () => {
    await expect(safeFetch(`http://127.0.0.1:${port}/page`, opts)).rejects.toThrow(/blocked host 127\.0\.0\.1/);
    await expect(safeFetch(`http://[::1]:${port}/page`, opts)).rejects.toThrow(/blocked host ::1/);
    await expect(safeFetch("http://169.254.169.254/latest/meta-data", opts)).rejects.toThrow(/blocked/);
  });

  it("refuses a name that resolves to a private address with the real rules", async () => {
    await expect(
      safeFetch(`http://localhost:${port}/page`, opts, { resolve: async () => [v4("127.0.0.1")] }),
    ).rejects.toThrow(/blocked host localhost/);
  });

  it("refuses other protocols, credentials, too many redirects and big bodies", async () => {
    const deps = { resolve: async () => [v4("127.0.0.1")], isBlocked: onlyNine };
    await expect(safeFetch("file:///etc/passwd", opts, deps)).rejects.toThrow(/protocol/);
    await expect(safeFetch(`http://a:b@ok.test:${port}/page`, opts, deps)).rejects.toThrow(/credentials/);
    await expect(safeFetch(`http://ok.test:${port}/loop`, opts, deps)).rejects.toThrow(/redirects/);
    await expect(safeFetch(`http://ok.test:${port}/big`, opts, deps)).rejects.toThrow(/too large/);
    await expect(safeFetch(`http://ok.test:${port}/nope`, opts, deps)).rejects.toThrow(/HTTP 404/);
  });
});

/** A stand-in Supabase client that records what's called, in order. */
function fakeDb(fail: Record<string, string> = {}) {
  const calls: string[] = [];
  const result = (what: string, data: unknown) => {
    calls.push(what);
    return Promise.resolve({ data, error: fail[what] ? { message: fail[what] } : null });
  };
  const query = (table: string) => {
    let op = "select";
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      is: () => q,
      update: () => ((op = "update"), q),
      upsert: () => result(`${table}:upsert`, null),
      single: () => result(`${table}:${op}`, { photo_path: null }),
      maybeSingle: () => result(`${table}:${op}`, null),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => result(`${table}:${op}`, []).then(ok, bad),
    };
    return q;
  };
  const db = {
    from: query,
    storage: { from: () => ({ remove: () => result("storage:remove", null), upload: () => result("storage:upload", null) }) },
  } as unknown as SupabaseClient;
  return { db, calls };
}

describe("photo step", () => {
  it("stops when the job's time is up, without fetching anything", async () => {
    const { db, calls } = fakeDb();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const out = await attachPhoto(db, { id: "r", list_id: "l" }, ["https://maker.example/p"], Date.now() + 1000);
    expect(out).toBeNull();
    expect(calls).not.toContain("storage:upload");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("removing a photo", () => {
  it("records 'no photo' as ours and clears the rig before deleting the file", async () => {
    const { db, calls } = fakeDb();
    expect(await removeRigPhoto(db, "r", "l/r.jpg")).toBeNull();
    expect(calls).toEqual(["rig_field_meta:upsert", "rigs:update", "storage:remove"]);
  });

  it("keeps the file if the rig couldn't be cleared (nobody points at a deleted file)", async () => {
    const { db, calls } = fakeDb({ "rigs:update": "down" });
    expect(await removeRigPhoto(db, "r", "l/r.jpg")).toBe("Couldn't update the rig.");
    expect(calls).not.toContain("storage:remove");
  });

  it("a file that won't delete is left behind, not an error", async () => {
    const { db } = fakeDb({ "storage:remove": "nope" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await removeRigPhoto(db, "r", "l/r.jpg")).toBeNull();
    warn.mockRestore();
  });
});

describe("server clock", () => {
  it("takes the server's time as read halfway through the round trip", () => {
    expect(offsetFrom(1000, 200_000, 1200)).toBe(200_000 - 1100);
  });

  it("serverNow follows the server once synced (a phone 3 minutes fast)", async () => {
    const skew = 3 * 60_000;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json({ now: Date.now() - skew }));
    await syncServerClock();
    expect(Math.abs(serverNow() - (Date.now() - skew))).toBeLessThan(200);
    fetchSpy.mockRestore();
  });
});
