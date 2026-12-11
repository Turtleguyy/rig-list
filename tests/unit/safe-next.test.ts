import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it.each([
    ["/", "/"],
    ["/invite/abc", "/invite/abc"],
    ["/?list=123#top", "/?list=123#top"],
    ["/a/../b", "/b"],
  ])("keeps the same-site path %s", (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });

  it.each([
    ["empty", ""],
    ["null", null],
    ["undefined", undefined],
    ["relative", "evil.com"],
    ["absolute", "https://evil.com/"],
    ["protocol-relative", "//evil.com"],
    ["backslash", "/\\evil.com"],
    ["tab then slash (URL parser strips the tab)", "/\t/evil.com"],
    ["newline then slash", "/\n/evil.com"],
    ["carriage return then slash", "/\r/evil.com"],
    ["space", "/ /evil.com"],
    ["NUL", "/\u0000/evil.com"],
    ["javascript:", "javascript:alert(1)"],
  ])("rejects %s", (_name, input) => {
    expect(safeNext(input)).toBe("/");
  });

  it("uses the given fallback", () => {
    expect(safeNext("//evil.com", "/login")).toBe("/login");
  });

  it("never yields a URL that resolves off-site", () => {
    const hostile = ["/%09/evil.com", "/\t/evil.com", "/.//evil.com", "/%2F/evil.com", "/..//evil.com"];
    for (const input of hostile) {
      const resolved = new URL(safeNext(input), "https://app.example");
      expect(resolved.origin, input).toBe("https://app.example");
    }
  });
});
