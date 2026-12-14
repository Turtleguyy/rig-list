// Row shapes the list screens use. Hand-written to match the migrations
// (no generated types yet); only the columns the UI reads.

export const STATUSES = ["New", "Contacted", "Seen", "Favorite", "Pass", "Sold"] as const;
export type Status = (typeof STATUSES)[number];

export const TRUCK_CLASSES = ["half", "3/4", "1-ton", "1-ton dually"] as const;
export type TruckClass = (typeof TRUCK_CLASSES)[number];

export const TONES = ["win", "maybe", "no"] as const;
export type Tone = (typeof TONES)[number];

export const RESULTS = ["yes", "partial", "no", "unknown"] as const;
export type CriterionResult = (typeof RESULTS)[number];

export type ResearchStatus = "pending" | "running" | "done" | "failed";

export type Rig = {
  id: string;
  list_id: string;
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
  gvwr_lb: number | null;
  pin_weight_lb: number | null;
  sleeps: number | null;
  truck_class: TruckClass | null;
  photo_path: string | null;
  photo_source_url: string | null;
  /** A short-lived signed URL for photo_path (set by loadListData, not a column). */
  photo_url: string | null;
  master: string | null;
  verdict: string | null;
  tone: Tone | null;
  status: Status;
  research_status: ResearchStatus;
  research_error: string | null;
  research_started_at: string | null;
  /** What a running research run is doing (lib/research/progress.ts); null otherwise. */
  research_progress: unknown;
  /** The re-check job (server-only, like research_*). */
  recheck_status: "running" | "failed" | null;
  recheck_error: string | null;
  recheck_started_at: string | null;
  created_at: string;
};

export type Origin = "ai" | "user";

/** Where a card-face value came from (rig_field_meta). No row = typed by us before meta existed. */
export type FieldMeta = {
  rig_id: string;
  field: string;
  origin: Origin;
  verified: boolean;
  source_url: string | null;
};

export type Group = { id: string; list_id: string; name: string; position: number; created_at: string };

export type Criterion = {
  id: string;
  list_id: string;
  name: string;
  description: string;
  kind: "must" | "nice";
  position: number;
  /** Goes up when the name, description or kind changes (not the position). */
  revision: number;
  created_at: string;
};

export type RigCriterion = {
  rig_id: string;
  criterion_id: string;
  result: CriterionResult;
  note: string | null;
  origin: Origin;
  verified: boolean;
  source_url: string | null;
  /** The criterion's revision this answer was given against (stamped by the database). */
  criterion_revision?: number | null;
};

export type RigDetail = {
  id: string;
  rig_id: string;
  section: string;
  label: string;
  value: string;
  position: number;
  origin: Origin;
  verified: boolean;
  source_url: string | null;
};

export type RigNote = {
  id: string;
  rig_id: string;
  author_id: string | null;
  body: string;
  updated_at: string;
};

/** A short fact the AI pulled from a note (rig_highlights). Members pin or dismiss it. */
export type Highlight = {
  id: string;
  rig_id: string;
  note_id: string;
  text: string;
  pinned: boolean;
  dismissed: boolean;
  created_at: string;
};

export type Member = { user_id: string; display_name: string };

/** rig id → group id */
export type RigGroupMap = Record<string, string>;

export const RIG_COLUMNS =
  "id, list_id, name_raw, year, make, model, type, price, location, seller, listing_urls, tour_urls, found_tour_urls, length_ft, dry_weight_lb, gvwr_lb, pin_weight_lb, sleeps, truck_class, photo_path, photo_source_url, master, verdict, tone, status, research_status, research_error, research_started_at, research_progress, recheck_status, recheck_error, recheck_started_at, created_at";
