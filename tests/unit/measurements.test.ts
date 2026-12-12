import { describe, expect, it } from "vitest";
import {
  measurementLines,
  measurementPeek,
  reviewLabel,
  type Measurement,
  type MeasurementDraft,
} from "@/lib/measurements";

let n = 0;
function m(area: string, dimension: Measurement["dimension"], value_in: number, extra: Partial<Measurement> = {}): Measurement {
  n++;
  return {
    id: `m${n}`,
    rig_id: "r",
    area,
    dimension,
    value_in,
    note: null,
    source: "tape",
    origin: "user",
    verified: true,
    taken_by: null,
    taken_at: `2026-12-12T10:${String(n).padStart(2, "0")}:00Z`,
    created_at: "2026-12-12T10:00:00Z",
    ...extra,
  };
}

describe("measurementPeek", () => {
  it("leads with the most useful areas and counts every row", () => {
    const rows = [
      m("Shower", "width", 32),
      m("Bunk room", "width", 77),
      m("Bunk room", "length", 96),
      m("Desk", "width", 72),
      m("Closet", "depth", 24),
      m("Fridge", "height", 60),
      m("Fridge", "width", 30),
    ];
    expect(measurementPeek(rows)).toBe("Measured: bunk room 6′5″ × 8′, desk 6′, fridge 2′6″ · 7 total");
  });

  it("says when there are none", () => expect(measurementPeek([])).toBe("None yet"));
});

describe("measurementLines", () => {
  it("puts tape beside spec for the same area and dimension, case-insensitively", () => {
    const rows = [m("Bunk room", "width", 77), m("bunk room", "width", 80, { source: "spec", origin: "ai", verified: false })];
    const [group] = measurementLines(rows);
    expect(group.lines).toHaveLength(1);
    expect(group.lines[0].tape?.value_in).toBe(77);
    expect(group.lines[0].spec?.value_in).toBe(80);
  });

  it("keeps the newest tape value when an area is measured twice", () => {
    const rows = [m("Loft", "headroom", 33), m("Loft", "headroom", 34)];
    expect(measurementLines(rows)[0].lines[0].tape?.value_in).toBe(34);
  });

  it("orders dimensions width, length, height…", () => {
    const rows = [m("Bed", "length", 80), m("Bed", "width", 60)];
    expect(measurementLines(rows)[0].lines.map((l) => l.dimension)).toEqual(["width", "length"]);
  });
});

describe("reviewLabel", () => {
  const d = (status: MeasurementDraft["status"], rows = 0): MeasurementDraft => ({
    id: `d${++n}`,
    rig_id: "r",
    author_id: "me",
    raw_text: "x",
    status,
    parsed: status === "parsed" ? { rows: Array.from({ length: rows }, () => ({ area: "a", dimension: "width", value_in: 1, note: null })) } : null,
    created_at: "2026-12-12T10:00:00Z",
  });

  it("counts parsed rows, failures and dictations still waiting", () => {
    expect(reviewLabel([d("parsed", 3), d("parsed", 2), d("pending"), d("failed")])).toBe(
      "5 measurements to review · 1 couldn't be read · 1 waiting to be read",
    );
    expect(reviewLabel([d("parsed", 1)])).toBe("1 measurement to review");
    expect(reviewLabel([d("saved", 4)])).toBeNull();
  });
});
