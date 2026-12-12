import { describe, expect, it } from "vitest";
import { contentVersion } from "@/lib/content-version";

describe("contentVersion", () => {
  const data = { list: { id: "l", name: "Our rigs" }, groups: [{ id: "g", name: "Top", position: 0 }] };

  it("is the same for equal content (no needless remount)", () => {
    expect(contentVersion(structuredClone(data))).toBe(contentVersion(data));
  });
  it("changes when anything in the content changes (fresh data remounts)", () => {
    const renamed = structuredClone(data);
    renamed.groups[0].name = "Top list";
    const moved = structuredClone(data);
    moved.groups[0].position = 1;
    expect(contentVersion(renamed)).not.toBe(contentVersion(data));
    expect(contentVersion(moved)).not.toBe(contentVersion(data));
  });
});
