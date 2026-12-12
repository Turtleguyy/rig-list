import { describe, expect, it } from "vitest";
import { formatMoney, formatShortMoney, parseNumberInput, parseUrlLines } from "@/lib/format";

describe("parseNumberInput", () => {
  it("reads prices and measures typed on a phone", () => {
    expect(parseNumberInput("$66,995")).toBe(66995);
    expect(parseNumberInput(" 41.5 ft")).toBe(41.5);
    expect(parseNumberInput("14,200 lb")).toBe(14200);
    expect(parseNumberInput(".5")).toBe(0.5);
  });
  it("treats blank as no value", () => {
    expect(parseNumberInput("  ")).toBeNull();
  });
  it("flags anything that isn't one number", () => {
    expect(parseNumberInput("ask")).toBeNaN();
    expect(parseNumberInput("1.2.3")).toBeNaN();
    expect(parseNumberInput("-5")).toBeNaN();
  });
});

describe("money", () => {
  it("formats whole dollars", () => {
    expect(formatMoney(66995)).toBe("$66,995");
    expect(formatShortMoney(66995)).toBe("$67k");
    expect(formatShortMoney(74500)).toBe("$74.5k");
  });
  it("switches to millions at the rounding edge, never '$1,000k'", () => {
    expect(formatShortMoney(999)).toBe("$999");
    expect(formatShortMoney(999_949)).toBe("$999.9k");
    expect(formatShortMoney(999_950)).toBe("$1M");
    expect(formatShortMoney(999_999)).toBe("$1M");
    expect(formatShortMoney(1_250_000)).toBe("$1.3M");
  });
});

describe("parseUrlLines", () => {
  it("splits lines, trims, adds https and de-duplicates", () => {
    expect(parseUrlLines(" youtube.com/a \n\nhttps://x.com/b\r\nyoutube.com/a")).toEqual([
      "https://youtube.com/a",
      "https://x.com/b",
    ]);
  });
  it("never splits a URL on a comma", () => {
    expect(parseUrlLines("https://dealer.com/search?ids=1,2,3")).toEqual(["https://dealer.com/search?ids=1,2,3"]);
  });
});
