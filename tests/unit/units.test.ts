import { describe, expect, it } from "vitest";
import { formatInches, formatLength, parseLength } from "@/lib/units";

describe("the spec's cases", () => {
  it("77 → 6′5″", () => expect(formatLength(77)).toBe("6′5″"));
  it(`"6'5\\"" → 77`, () => expect(parseLength(`6'5"`)).toBe(77));
  it(`"6 5" → 77`, () => expect(parseLength("6 5")).toBe(77));
  it(`"72.5" → 6′0.5″`, () => {
    expect(parseLength("72.5")).toBe(72.5);
    expect(formatLength(parseLength("72.5")!)).toBe("6′0.5″");
  });
});

describe("parseLength", () => {
  it.each([
    ["77", 77],
    [`77"`, 77],
    ["77″", 77],
    ["77 in", 77],
    ["77 inches", 77],
    ["6′5″", 77],
    ["6’5”", 77],
    ["6' 5\"", 77],
    ["6'5", 77],
    ["6'", 72],
    ["6 ft", 72],
    ["6 ft 5 in", 77],
    ["6ft5in", 77],
    ["6 feet 5", 77],
    ["6-5", 77],
    [`6'0.5"`, 72.5],
    [".5", 0.5],
    ["  34  ", 34],
    ["1,200", 1200],
  ])("%s → %d", (raw, inches) => expect(parseLength(raw)).toBe(inches));

  it.each(["", "abc", "6 15", "6'13\"", "0", "-5", "6 5 4", "77 by 96", "1e3"])("refuses %j", (raw) =>
    expect(parseLength(raw)).toBeNull(),
  );
});

describe("formatLength", () => {
  it.each([
    [96, "8′"],
    [72, "6′"],
    [9, "9″"],
    [0.5, "0.5″"],
    [143.999, "12′"],
    [80.25, "6′8.25″"],
  ])("%d → %s", (inches, text) => expect(formatLength(inches)).toBe(text));

  it("plain inches", () => {
    expect(formatInches(77)).toBe("77″");
    expect(formatInches(72.5)).toBe("72.5″");
  });
});
