// Live updates: which realtime changes concern the list on screen. The list
// re-reads itself (router.refresh) when one does; this decides when.
//
// Realtime applies RLS to inserts and updates, so those only come from lists
// you're in, but you may be in several. Deletes skip RLS and carry only the
// primary key, so they're matched against what's on screen. (Tables with a
// list_id are also filtered by it on the server; a delete on the others can
// reach any signed-in user, but carries only a random row id.) A change that
// matches what's already on screen is the echo of your own save (or nothing
// new): no re-read for it.

export const LIVE_TABLES = [
  "rigs",
  "lists",
  "list_members",
  "profiles",
  "groups",
  "list_criteria",
  "rig_groups",
  "trips",
  "trip_rigs",
  "rig_criteria",
  "rig_details",
  "rig_field_meta",
  "rig_notes",
  "rig_measurements",
  "rig_highlights",
  "user_list_prefs",
] as const;

/** Server-side filters for tables that carry the list: other lists' changes never reach the phone. */
export const LIST_FILTER: Partial<Record<(typeof LIVE_TABLES)[number], (listId: string) => string>> = {
  rigs: (id) => `list_id=eq.${id}`,
  lists: (id) => `id=eq.${id}`,
  list_members: (id) => `list_id=eq.${id}`,
  groups: (id) => `list_id=eq.${id}`,
  list_criteria: (id) => `list_id=eq.${id}`,
  rig_groups: (id) => `list_id=eq.${id}`,
  trips: (id) => `list_id=eq.${id}`,
  trip_rigs: (id) => `list_id=eq.${id}`,
  user_list_prefs: (id) => `list_id=eq.${id}`,
};

export type Change = {
  table: string;
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
  old: Record<string, unknown>;
};

type Row = Record<string, unknown>;

/** What the screen shows, for matching changes against. */
export type OnScreen = {
  listId: string;
  memberIds: ReadonlySet<string>;
  rigs: ReadonlyMap<string, Row>;
  /** rig id → group id */
  rigGroups: Readonly<Record<string, string>>;
  /** keyed by pairKey(rig_id, criterion_id) */
  rigCriteria: ReadonlyMap<string, Row>;
  /** keyed by pairKey(rig_id, field) */
  fieldMeta: ReadonlyMap<string, Row>;
  /** keyed by pairKey(rig_id, author_id) (one note per person per rig) */
  notes: ReadonlyMap<string, Row>;
  details: ReadonlyMap<string, Row>;
  measurements: ReadonlyMap<string, Row>;
  highlights: ReadonlyMap<string, Row>;
  /** Your loan numbers' newest version written or seen here. */
  prefsVersion: number;
  /** Ids of rows whose deletes carry only `id`: groups, criteria, details, notes, measurements, highlights. */
  rowIds: ReadonlySet<string>;
};

export const pairKey = (a: unknown, b: unknown) => `${String(a)}\u0000${String(b)}`;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Timestamps the card does show (research timing): compared as instants. */
const TIME_KEYS = new Set(["research_started_at"]);

function same(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (typeof a === "object" || typeof b === "object") return JSON.stringify(a) === JSON.stringify(b);
  // numeric columns can arrive as strings
  return String(a) === String(b);
}

/**
 * True when every value the screen shows equals the incoming row's.
 * Timestamps and "who" columns are skipped: their formats differ between the
 * database and what the phone wrote, and the card doesn't show them.
 */
export function matchesScreen(incoming: Row, local: Row | undefined): boolean {
  if (!local) return false;
  for (const [key, value] of Object.entries(local)) {
    if (!(key in incoming)) continue;
    if (TIME_KEYS.has(key)) {
      const [a, b] = [incoming[key], value].map((v) => (typeof v === "string" ? Date.parse(v) : v ?? null));
      if (a !== b) return false;
      continue;
    }
    if (key.endsWith("_at") || key.endsWith("_by") || key === "photo_url" || key === "id") continue;
    if (!same(incoming[key], value)) return false;
  }
  return true;
}

/**
 * A rig update that changes nothing on screen but its research progress
 * line (written every few seconds while research runs): the card takes the
 * new line as is, with no re-read of the whole list.
 */
export function progressOnly(change: Change, screen: OnScreen): boolean {
  if (change.table !== "rigs" || change.eventType !== "UPDATE") return false;
  const local = screen.rigs.get(str(change.new.id) ?? "");
  if (!local || str(change.new.list_id) !== screen.listId) return false;
  if (!("research_progress" in change.new) || same(change.new.research_progress, local.research_progress)) return false;
  const rest = { ...change.new };
  delete rest.research_progress;
  return matchesScreen(rest, local);
}

export function concernsList(change: Change, screen: OnScreen): boolean {
  const del = change.eventType === "DELETE";
  const row = del ? change.old : change.new;
  const listId = str(row.list_id);
  const rigId = str(row.rig_id);
  const id = str(row.id);
  const onRig = !!rigId && screen.rigs.has(rigId);

  switch (change.table) {
    case "lists":
      return id === screen.listId;
    case "list_members":
      return listId === screen.listId;
    case "user_list_prefs":
      // Only yours reach you (RLS); a version this screen has is its own echo.
      return !del && listId === screen.listId && Number(row.version ?? Infinity) > screen.prefsVersion;
    case "profiles":
      return !!id && screen.memberIds.has(id);
    case "trips":
    case "trip_rigs":
    case "groups":
    case "list_criteria":
      return listId !== undefined ? listId === screen.listId : !!id && screen.rowIds.has(id);
    case "rigs":
      if (del) return !!id && screen.rigs.has(id);
      if (listId !== screen.listId) return false;
      return !matchesScreen(row, screen.rigs.get(id ?? ""));
    case "rig_groups":
      if (!onRig) return false;
      // A removed filing matters only if it's the one on screen (a move is an update).
      return del ? screen.rigGroups[rigId!] === str(row.group_id) : screen.rigGroups[rigId!] !== str(row.group_id);
    case "rig_criteria":
      if (!onRig) return false;
      return del || !matchesScreen(row, screen.rigCriteria.get(pairKey(rigId, row.criterion_id)));
    case "rig_field_meta":
      if (!onRig) return false;
      return del || !matchesScreen(row, screen.fieldMeta.get(pairKey(rigId, row.field)));
    case "rig_notes":
      if (del) return !!id && screen.rowIds.has(id);
      return onRig && !matchesScreen(row, screen.notes.get(pairKey(rigId, row.author_id)));
    case "rig_details":
      if (del) return !!id && screen.rowIds.has(id);
      return onRig && !matchesScreen(row, screen.details.get(id ?? ""));
    case "rig_measurements":
      if (del) return !!id && screen.rowIds.has(id);
      return onRig && !matchesScreen(row, screen.measurements.get(id ?? ""));
    case "rig_highlights":
      if (del) return !!id && screen.rowIds.has(id);
      return onRig && !matchesScreen(row, screen.highlights.get(id ?? ""));
    default:
      return false;
  }
}
