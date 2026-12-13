import { describe, expect, it } from "vitest";
import { mayPredateWrite } from "@/lib/stale-read";

describe("mayPredateWrite", () => {
  it("no writes yet: never stale", () => expect(mayPredateWrite(1000, 0, 0)).toBe(false));
  it("a read that started well after the write is fresh", () => expect(mayPredateWrite(10_000, 5_000, 0)).toBe(false));
  it("a read that started before (or around) the write may be stale", () => {
    expect(mayPredateWrite(10_000, 10_500, 0)).toBe(true);
    expect(mayPredateWrite(10_000, 9_500, 0)).toBe(true); // within the clock margin
  });
  it("uses the server clock offset", () => {
    // Phone clock 5 s behind the server: a write at phone 6 000 is server 11 000.
    expect(mayPredateWrite(10_000, 6_000, 5_000)).toBe(true);
    expect(mayPredateWrite(10_000, 3_000, 5_000)).toBe(false);
  });
});
