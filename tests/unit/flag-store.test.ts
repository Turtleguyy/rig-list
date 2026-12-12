import { describe, expect, it, vi } from "vitest";
import { createFlagStore, parseFlags } from "@/lib/flag-store";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

const blocked = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("createFlagStore", () => {
  it("remembers flags in storage and tells subscribers", () => {
    const storage = memoryStorage();
    const store = createFlagStore(() => storage);
    const listener = vi.fn();
    store.subscribe(listener);

    store.setFlag("sections", "closed", true);
    store.setFlag("sections", "ungrouped", false);

    expect(parseFlags(store.read("sections"))).toEqual({ closed: true, ungrouped: false });
    expect(parseFlags(storage.data.get("sections") ?? null)).toEqual({ closed: true, ungrouped: false });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("still toggles when storage throws on read and write", () => {
    const store = createFlagStore(() => blocked);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(store.read("sections")).toBeNull();
    store.setFlag("sections", "closed", true);
    expect(parseFlags(store.read("sections"))).toEqual({ closed: true });
    store.setFlag("sections", "closed", false);
    expect(parseFlags(store.read("sections"))).toEqual({ closed: false });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("still toggles when even reaching storage throws", () => {
    const store = createFlagStore(() => {
      throw new Error("localStorage is not available");
    });
    store.setFlag("s", "a", true);
    expect(parseFlags(store.read("s"))).toEqual({ a: true });
  });

  it("re-reads storage after another tab changes it", () => {
    const storage = memoryStorage();
    const store = createFlagStore(() => storage);
    store.setFlag("s", "a", true);
    storage.data.set("s", JSON.stringify({ a: false }));
    store.externalChange("s");
    expect(parseFlags(store.read("s"))).toEqual({ a: false });
  });

  it("returns the same string until something changes (no render loops)", () => {
    const store = createFlagStore(() => memoryStorage());
    store.setFlag("s", "a", true);
    expect(store.read("s")).toBe(store.read("s"));
  });
});

describe("parseFlags", () => {
  it("ignores junk", () => {
    expect(parseFlags("not json")).toEqual({});
    expect(parseFlags("[1,2]")).toEqual({});
    expect(parseFlags('{"a":true,"b":"yes"}')).toEqual({ a: true });
  });
});
