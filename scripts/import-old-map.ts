// Pure mapping from the old tracker's export to Rig List rows (slice 3b).
// No I/O and no family data: the labels and names that are personal (which
// detail line is the kid-room line, what the groups are called) come from
// the gitignored import/seed.json, passed in as `Seed`.
import type { CriterionResult, Status, Tone, TruckClass } from "../lib/rig-types";

/** One rig document from import/db-export.json (only the fields we read). */
export type OldRig = {
  year?: number | null;
  make?: string;
  model?: string;
  type?: string;
  price?: number | null;
  location?: string;
  seller?: string;
  lengthFt?: number | null;
  dryWeight?: number | null;
  sleeps?: number | null;
  url?: string;
  url2?: string;
  tour?: string;
  tour2?: string;
  tourFound?: string;
  tourFound2?: string;
  kidSpace?: string;
  kidRoom?: boolean;
  truck?: string;
  ac?: string;
  slidesIn?: string;
  master?: string;
  loft?: string;
  unique?: string;
  status?: string;
  tone?: string;
  verdict?: string;
  notes?: string;
  details?: string[];
  shortlist?: boolean;
  shortlist2?: boolean;
  photo?: string;
  photoLink?: string;
  addedAt?: string;
};

export type Seed = {
  /** lists.context, set only while the list's context is still empty */
  context: string;
  groups: { top: string; twoBedrooms: string };
  criteria: { role: "kidRoom" | "office"; name: string; description: string; kind: "must" | "nice" }[];
  /** The old details[] label holding the kid-room line, e.g. "Kid" in "Kid: rear bunk room". */
  kidRoomDetailLabel: string;
  /** The old details[] label holding the office line ("Office"). */
  officeDetailLabel: string;
};

/** Sections the import owns: a re-run replaces these on imported rigs. */
export const IMPORT_SECTIONS = ["Full specs", "Truck & payload", "A/C", "Travel days · slides in"] as const;

const STATUSES: readonly Status[] = ["New", "Contacted", "Seen", "Favorite", "Pass", "Sold"];
const TONES: readonly Tone[] = ["win", "maybe", "no"];

/** The rigs columns the import writes (photo columns are set separately, after upload). */
export type RigRow = {
  legacy_id: string;
  name_raw: string;
  year: number | null;
  make: string | null;
  model: string | null;
  type: string | null;
  price: number | null;
  location: string | null;
  seller: string | null;
  listing_urls: string[];
  tour_urls: string[];
  found_tour_urls: string[];
  length_ft: number | null;
  dry_weight_lb: number | null;
  sleeps: number | null;
  truck_class: TruckClass | null;
  master: string | null;
  verdict: string | null;
  tone: Tone | null;
  status: Status;
  research_status: "done";
  created_at?: string;
};

export type DetailRow = { section: string; label: string; value: string; position: number };
export type CriterionRow = { role: "kidRoom" | "office"; result: CriterionResult; note: string | null; verified: boolean };

export type Mapped = {
  rig: RigRow;
  /** rigs columns with a value: recorded in rig_field_meta as ours (user, verified) */
  fields: string[];
  details: DetailRow[];
  criteria: CriterionRow[];
  note: string | null;
  group: "top" | "twoBedrooms" | null;
  /** file name inside import/photos/, and the page it came from */
  photo: { file: string; sourceUrl: string | null } | null;
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const urls = (...vs: unknown[]) => [...new Set(vs.map(text).filter((v): v is string => v !== null))];

/** "1-ton dually (3,240 pin)" → "1-ton dually". Anything that isn't a pickup class → null. */
export function truckClass(truck: string | undefined): TruckClass | null {
  const t = (truck ?? "").trim().toLowerCase();
  if (t.startsWith("1-ton dually")) return "1-ton dually";
  if (t.startsWith("1-ton")) return "1-ton";
  if (t.startsWith("¾-ton") || t.startsWith("3/4-ton") || t.startsWith("3/4 ton")) return "3/4";
  if (t.startsWith("half-ton") || t.startsWith("half ton") || t.startsWith("½-ton")) return "half";
  return null;
}

/** "Label: text" → { label, value }. A line without a label keeps its text under "Note". */
export function splitDetail(line: string): { label: string; value: string } {
  const i = line.indexOf(":");
  if (i <= 0) return { label: "Note", value: line.trim() };
  return { label: line.slice(0, i).trim(), value: line.slice(i + 1).trim() };
}

/** Name as typed in the new app: "2026 Grand Design Solitude 414LJMJ". */
export function nameRaw(old: OldRig): string {
  return [old.year, text(old.make), text(old.model)].filter((v) => v !== null && v !== undefined).join(" ");
}

export function mapRig(legacyId: string, old: OldRig, seed: Seed): Mapped {
  const status = STATUSES.find((s) => s === old.status) ?? "New";
  const tone = TONES.find((t) => t === old.tone) ?? null;
  const addedAt = text(old.addedAt);

  const rig: RigRow = {
    legacy_id: legacyId,
    name_raw: nameRaw(old) || legacyId,
    year: num(old.year),
    make: text(old.make),
    model: text(old.model),
    type: text(old.type),
    price: num(old.price),
    location: text(old.location),
    seller: text(old.seller),
    listing_urls: urls(old.url, old.url2),
    tour_urls: urls(old.tour, old.tour2),
    found_tour_urls: urls(old.tourFound, old.tourFound2),
    length_ft: num(old.lengthFt),
    dry_weight_lb: num(old.dryWeight),
    sleeps: num(old.sleeps),
    truck_class: truckClass(old.truck),
    master: text(old.master),
    verdict: text(old.verdict),
    tone,
    status,
    research_status: "done",
    ...(addedAt && !Number.isNaN(Date.parse(addedAt)) ? { created_at: addedAt } : {}),
  };

  // Every card value we carry over is ours, so research never overwrites it.
  const skip = new Set(["legacy_id", "status", "research_status", "created_at"]);
  const fields = Object.entries(rig)
    .filter(([k, v]) => !skip.has(k) && v !== null && !(Array.isArray(v) && v.length === 0))
    .map(([k]) => k);

  const details: DetailRow[] = [];
  const add = (section: string, label: string, value: string | null) => {
    if (value) details.push({ section, label, value, position: details.length });
  };
  const lines = (old.details ?? []).filter((l): l is string => typeof l === "string" && l.trim() !== "");
  for (const line of lines) {
    const { label, value } = splitDetail(line);
    add("Full specs", label, value);
  }
  add("Full specs", "Loft", text(old.loft));
  add("Full specs", "Unique", text(old.unique));
  add("Truck & payload", "Truck", text(old.truck));
  add("A/C", "A/C", text(old.ac));
  add("Travel days · slides in", "Slides in", text(old.slidesIn));

  // Kid's room: the old yes/no plus its short description. Office: the old
  // "Office:" line as the note, result unknown until we confirm it by hand.
  // Unknown results are ours (research won't touch them) but unverified.
  // The kid-room note is `kidSpace`, or the kid-room detail line without it.
  const labelled = (label: string) => text(lines.map(splitDetail).find((d) => d.label === label)?.value);
  const criteria: CriterionRow[] = [];
  const kidResult: CriterionResult = old.kidRoom === true ? "yes" : old.kidRoom === false ? "no" : "unknown";
  const kidNote = text(old.kidSpace) ?? labelled(seed.kidRoomDetailLabel);
  criteria.push({ role: "kidRoom", result: kidResult, note: kidNote, verified: kidResult !== "unknown" });
  const officeLine = { value: labelled(seed.officeDetailLabel) };
  if (officeLine?.value) criteria.push({ role: "office", result: "unknown", note: officeLine.value, verified: false });

  const group = old.shortlist ? "top" : old.shortlist2 ? "twoBedrooms" : null;

  const photoPath = text(old.photo);
  const photo = photoPath
    ? { file: photoPath.replace(/^photos\//, ""), sourceUrl: text(old.photoLink) }
    : null;

  return { rig, fields, details, criteria, note: text(old.notes), group, photo };
}

/** Throws on a seed that's missing what the import needs. */
export function checkSeed(seed: unknown): Seed {
  const s = seed as Partial<Seed> | null;
  const problems: string[] = [];
  if (!s || typeof s !== "object") throw new Error("seed.json: not an object");
  if (typeof s.context !== "string") problems.push("context (string)");
  if (!text(s.groups?.top) || !text(s.groups?.twoBedrooms)) problems.push("groups.top and groups.twoBedrooms");
  for (const role of ["kidRoom", "office"] as const) {
    const c = s.criteria?.find((x) => x?.role === role);
    if (!c || !text(c.name) || typeof c.description !== "string" || (c.kind !== "must" && c.kind !== "nice"))
      problems.push(`criteria[] entry with role "${role}" (name, description, kind must|nice)`);
  }
  if (!text(s.kidRoomDetailLabel)) problems.push("kidRoomDetailLabel");
  if (!text(s.officeDetailLabel)) problems.push("officeDetailLabel");
  if (problems.length) throw new Error(`seed.json is missing: ${problems.join("; ")}`);
  return s as Seed;
}

/** What the database should hold after an import of `rigs`: the slice 3b check. */
export function expectedCounts(mapped: Mapped[]) {
  return {
    rigs: mapped.length,
    top: mapped.filter((m) => m.group === "top").length,
    twoBedrooms: mapped.filter((m) => m.group === "twoBedrooms").length,
    importedNotes: mapped.filter((m) => m.note !== null).length,
    photos: mapped.filter((m) => m.photo !== null).length,
    details: mapped.reduce((n, m) => n + m.details.length, 0),
    kidRoomResults: mapped.filter((m) => m.criteria.some((c) => c.role === "kidRoom")).length,
    officeResults: mapped.filter((m) => m.criteria.some((c) => c.role === "office")).length,
    fieldMeta: mapped.reduce((n, m) => n + m.fields.length + (m.photo ? (m.photo.sourceUrl ? 2 : 1) : 0), 0),
  };
}
export type Counts = ReturnType<typeof expectedCounts>;
