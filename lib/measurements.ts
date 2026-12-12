// Measurements on a card: the Measurements section's summary line, tape next
// to spec for the same area and dimension, and what's waiting for review.
import type { Origin } from "./rig-types";
import { formatLength } from "./units";

export const DIMENSIONS = ["width", "length", "height", "depth", "headroom", "other"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export type Measurement = {
  id: string;
  rig_id: string;
  area: string;
  dimension: Dimension;
  value_in: number;
  note: string | null;
  source: "tape" | "spec";
  origin: Origin;
  verified: boolean;
  taken_by: string | null;
  taken_at: string | null;
  created_at: string;
};

/** One row the parser (or the manual picker) proposes, before Confirm. */
export type ParsedRow = { area: string; dimension: Dimension; value_in: number; note: string | null };

export type DraftStatus = "pending" | "parsed" | "saved" | "failed";

export type MeasurementDraft = {
  id: string;
  rig_id: string;
  author_id: string | null;
  raw_text: string;
  status: DraftStatus;
  /** { rows } once parsed, { error } when parsing failed */
  parsed: { rows?: ParsedRow[]; error?: string } | null;
  created_at: string;
};

/** The quick-pick areas of the manual fallback, with the dimensions each usually needs. */
export const QUICK_AREAS: { area: string; dims: Dimension[] }[] = [
  { area: "Main bedroom", dims: ["width", "length"] },
  { area: "Second bedroom / bunk room", dims: ["width", "length"] },
  { area: "Loft headroom", dims: ["headroom"] },
  { area: "Ceiling", dims: ["height"] },
  { area: "Dinette/desk", dims: ["width", "depth"] },
  { area: "Closet", dims: ["width", "depth"] },
  { area: "Shower", dims: ["width", "depth"] },
  { area: "Hallway with slides in", dims: ["width"] },
  { area: "Fridge opening", dims: ["width", "height"] },
];

const areaKey = (area: string) => area.trim().toLowerCase().replace(/\s+/g, " ");
const when = (m: Measurement) => m.taken_at ?? m.created_at;
const newestFirst = (a: Measurement, b: Measurement) => when(b).localeCompare(when(a));

/** One line per area and dimension: the newest tape value, and the spec value if any. */
export type MeasurementLine = {
  key: string;
  area: string;
  dimension: Dimension;
  tape: Measurement | null;
  spec: Measurement | null;
};

export type AreaLines = { area: string; lines: MeasurementLine[] };

/** Rows grouped by area (newest area first), each dimension once, tape beside spec. */
export function measurementLines(rows: Measurement[]): AreaLines[] {
  const byArea = new Map<string, { area: string; latest: string; lines: Map<string, MeasurementLine> }>();
  for (const m of [...rows].sort(newestFirst)) {
    const ak = areaKey(m.area);
    let group = byArea.get(ak);
    if (!group) {
      group = { area: m.area.trim(), latest: when(m), lines: new Map() };
      byArea.set(ak, group);
    }
    const dk = `${ak}\u0000${m.dimension}${m.dimension === "other" ? `\u0000${m.id}` : ""}`;
    let line = group.lines.get(dk);
    if (!line) {
      line = { key: dk, area: group.area, dimension: m.dimension, tape: null, spec: null };
      group.lines.set(dk, line);
    }
    // Sorted newest first: the first of each source wins.
    if (m.source === "tape" && !line.tape) line.tape = m;
    if (m.source === "spec" && !line.spec) line.spec = m;
  }
  const order = DIMENSIONS as readonly string[];
  return [...byArea.values()].map((g) => ({
    area: g.area,
    lines: [...g.lines.values()].sort((a, b) => order.indexOf(a.dimension) - order.indexOf(b.dimension)),
  }));
}

/** Areas people ask about first: where the kid sleeps, the loft, beds, the desk. */
function usefulness(area: string): number {
  const a = area.toLowerCase();
  if (/bunk|kid|second bed/.test(a)) return 0;
  if (/loft/.test(a)) return 1;
  if (/bed|master/.test(a)) return 2;
  if (/desk|office|dinette/.test(a)) return 3;
  return 4;
}

/** "6′5″ × 8′" for width and length, else the first value. Tape wins over spec. */
function areaValue(lines: MeasurementLine[]): string | null {
  const value = (l: MeasurementLine | undefined) => {
    const m = l?.tape ?? l?.spec;
    return m ? formatLength(m.value_in) : null;
  };
  const w = value(lines.find((l) => l.dimension === "width"));
  const len = value(lines.find((l) => l.dimension === "length"));
  if (w && len) return `${w} × ${len}`;
  return value(lines[0]);
}

/** The section's summary: "Measured: bunk room 6′5″ × 8′, desk 6′ · 7 total". */
export function measurementPeek(rows: Measurement[], max = 3): string {
  if (!rows.length) return "None yet";
  const areas = measurementLines(rows)
    .map((g, i) => ({ ...g, i }))
    .sort((a, b) => usefulness(a.area) - usefulness(b.area) || a.i - b.i)
    .slice(0, max)
    .map((g) => `${g.area.toLowerCase()} ${areaValue(g.lines)}`);
  return `Measured: ${areas.join(", ")} · ${rows.length} total`;
}

/** Your drafts on a rig not yet confirmed: parsed rows to review, and dictations still waiting. */
export function reviewCounts(drafts: MeasurementDraft[]) {
  let rows = 0;
  let waiting = 0;
  let failed = 0;
  for (const d of drafts) {
    if (d.status === "parsed") rows += d.parsed?.rows?.length ?? 0;
    else if (d.status === "pending") waiting += 1;
    else if (d.status === "failed") failed += 1;
  }
  return { rows, waiting, failed, total: rows + waiting + failed };
}

/** "5 measurements to review · 1 waiting for signal", or null when nothing waits. */
export function reviewLabel(drafts: MeasurementDraft[]): string | null {
  const c = reviewCounts(drafts);
  const parts: string[] = [];
  if (c.rows) parts.push(`${c.rows} measurement${c.rows === 1 ? "" : "s"} to review`);
  if (c.failed) parts.push(`${c.failed} couldn't be read`);
  if (c.waiting) parts.push(`${c.waiting} waiting to be read`);
  return parts.length ? parts.join(" · ") : null;
}
