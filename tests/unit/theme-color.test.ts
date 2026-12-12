// The phone's status/toolbar color (viewport themeColor) must match the page
// background (--sunken), or the browser bar shows a different-colored strip.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
const layout = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");

function sunken(block: string) {
  return block.match(/--sunken:\s*(#[0-9a-f]{6})/i)?.[1].toLowerCase();
}

describe("theme color", () => {
  const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
  const light = sunken(css.slice(0, darkStart));
  const dark = sunken(css.slice(darkStart));
  const themed = (scheme: string) =>
    layout.match(new RegExp(`prefers-color-scheme: ${scheme}\\)",\\s*color:\\s*"(#[0-9a-f]{6})"`, "i"))?.[1].toLowerCase();

  it("light matches the light page background", () => {
    expect(light).toBeDefined();
    expect(themed("light")).toBe(light);
  });
  it("dark matches the dark page background", () => {
    expect(dark).toBeDefined();
    expect(themed("dark")).toBe(dark);
  });
});
