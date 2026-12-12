import { describe, expect, it } from "vitest";
import { acknowledge, localChange, mergeFreshPrefs, type LoanSync } from "@/lib/loan-sync";
import type { LoanTerms } from "@/lib/loan";

const thirty: LoanTerms = { down: 30000, apr: 8.5, termYears: 10, payoffYears: 5 };
const twenty: LoanTerms = { ...thirty, down: 20000 };
const forty: LoanTerms = { ...thirty, down: 40000 };

/** Change locally, then the write lands as `version`. */
const wrote = (local: LoanSync, next: LoanTerms | null, version: number) => acknowledge(localChange(local, next), version);

describe("mergeFreshPrefs", () => {
  it("follows the server when nothing local is newer", () => {
    expect(mergeFreshPrefs({ prefs: null, since: 0 }, { prefs: twenty, version: 3 }, false)).toEqual({ prefs: twenty, since: 3 });
    expect(mergeFreshPrefs({ prefs: twenty, since: 3 }, { prefs: null, version: 4 }, false)).toEqual({ prefs: null, since: 4 });
  });

  it("keeps the same object when nothing changed (no needless re-render)", () => {
    const local: LoanSync = { prefs: { ...twenty }, since: 3 };
    expect(mergeFreshPrefs(local, { prefs: { ...twenty }, version: 3 }, false)).toBe(local);
  });

  it("keeps local while a save is pending or failed", () => {
    const local = localChange({ prefs: null, since: 0 }, twenty);
    expect(mergeFreshPrefs(local, { prefs: thirty, version: 9 }, true)).toBe(local);
  });

  it("a read from before our write landed can't undo it (the race)", () => {
    const local = wrote({ prefs: thirty, since: 4 }, twenty, 5);
    expect(mergeFreshPrefs(local, { prefs: thirty, version: 4 }, false)).toBe(local);
    expect(mergeFreshPrefs(local, { prefs: null, version: 0 }, false)).toBe(local); // read before the row existed
  });

  it("a newer write from another device comes through (never stuck)", () => {
    // Phone writes $20k (v5); the laptop then writes $40k (v6).
    const phone = wrote({ prefs: thirty, since: 4 }, twenty, 5);
    expect(mergeFreshPrefs(phone, { prefs: forty, version: 6 }, false)).toEqual({ prefs: forty, since: 6 });
  });

  it("another device's reset comes through too", () => {
    const phone = wrote({ prefs: null, since: 0 }, twenty, 5);
    expect(mergeFreshPrefs(phone, { prefs: null, version: 7 }, false)).toEqual({ prefs: null, since: 7 });
  });

  it("a stale read can't bring back numbers you just reset", () => {
    const local = wrote({ prefs: twenty, since: 5 }, null, 6);
    expect(mergeFreshPrefs(local, { prefs: twenty, version: 5 }, false)).toBe(local);
  });

  it("once a newer read is followed, an older one arriving late is ignored", () => {
    const local = mergeFreshPrefs({ prefs: thirty, since: 2 }, { prefs: forty, version: 8 }, false);
    expect(mergeFreshPrefs(local, { prefs: twenty, version: 7 }, false)).toBe(local);
  });

  it("a failed read keeps what's on screen; a later good read replaces it", () => {
    const local: LoanSync = { prefs: twenty, since: 3 };
    expect(mergeFreshPrefs(local, { prefs: undefined, version: 0 }, false)).toBe(local);
    expect(mergeFreshPrefs({ prefs: undefined, since: 0 }, { prefs: twenty, version: 3 }, false)).toEqual({ prefs: twenty, since: 3 });
  });
});

describe("acknowledge", () => {
  it("only moves forward", () => {
    const local: LoanSync = { prefs: twenty, since: 6 };
    expect(acknowledge(local, 5)).toBe(local);
    expect(acknowledge(local, 7)).toEqual({ prefs: twenty, since: 7 });
  });
});
