// Reads with whatever client it's given (the signed-in user's, so RLS applies).
// No secrets here, which also lets the DB tests run it as different users.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  RIG_COLUMNS,
  type Criterion,
  type FieldMeta,
  type Group,
  type Highlight,
  type Member,
  type Rig,
  type RigCriterion,
  type RigDetail,
  type RigGroupMap,
  type RigNote,
} from "./rig-types";
import { orderGroups, type Trip, type TripRig } from "./sections";
import { afterPair, fetchAll, type Row } from "./fetch-all";
import { parseLoanTerms, type LoanTerms } from "./loan";
import type { FreshPrefs } from "./loan-sync";
import { withStaleRule } from "./research-status";
import type { Measurement, MeasurementDraft } from "./measurements";

export type ListData = {
  list: { id: string; name: string; context: string };
  rigs: Rig[];
  groups: Group[];
  rigGroups: RigGroupMap;
  trips?: Trip[];
  tripRigs?: TripRig[];
  criteria: Criterion[];
  rigCriteria: RigCriterion[];
  details: RigDetail[];
  fieldMeta: FieldMeta[];
  notes: RigNote[];
  measurements: Measurement[];
  /** Dictations not yet confirmed (any author; the card shows only yours). */
  drafts: MeasurementDraft[];
  /** Facts pulled from notes, dismissed ones included (the card hides them). */
  highlights: Highlight[];
  members: Member[];
  /** lists.default_loan, cleaned up */
  defaultLoan: LoanTerms;
  /**
   * Your own loan numbers (null = follow the defaults; undefined = couldn't
   * load, and the list still shows) with the row's version (0 = no row).
   */
  prefs: FreshPrefs;
  /**
   * When the server read this (epoch ms, server clock). The list's first
   * render uses it as "now" on both sides, so the server's HTML and the
   * phone's first render agree even if the phone's clock is off.
   */
  readAt: number;
  /**
   * When the server started reading (epoch ms, server clock). A save that
   * finished after this may be missing from the data (lib/stale-read.ts).
   */
  readStartedAt: number;
};

/** Signed photo URLs outlive a long day on the lot without a reload. */
const PHOTO_URL_SECONDS = 12 * 60 * 60;

function must<T>(label: string, res: { data: T | null; error: { message: string } | null }): T {
  if (res.error || res.data === null) throw new Error(`${label}: ${res.error?.message ?? "no data"}`);
  return res.data;
}

/**
 * Everything the list screen shows, read as the signed-in user (RLS decides).
 * Per-rig tables are filtered through an inner join on rigs.list_id, so a
 * member of several lists only gets this list's rows. Every multi-row read
 * pages past PostgREST's row cap (fetchAll), so a big list is never cut short.
 */
export async function loadListData(supabase: SupabaseClient, listId: string): Promise<ListData> {
  const readStartedAt = Date.now();
  const exact = { count: "exact" } as const;

  /** Every row of `table` matching `col = val`, paged by its unique `id`. */
  const allById = (table: string, columns: string, col: string, val: string) =>
    fetchAll<Row>(table, (after) => {
      let q = supabase.from(table).select(columns, exact).eq(col, val);
      if (after) q = q.gt("id", after.id as string);
      return q.order("id");
    });

  const [list, prefs, rigs, groups, rigGroups, criteria, rigCriteria, details, fieldMeta, notes, members, measurements, drafts, highlights] = await Promise.all([
    supabase.from("lists").select("id, name, context, default_loan").eq("id", listId).single(),
    // RLS shows only your own row, so this is at most one.
    supabase.from("user_list_prefs").select("down, apr, term_years, payoff_years, custom, version").eq("list_id", listId).maybeSingle(),
    allById("rigs", RIG_COLUMNS, "list_id", listId),
    allById("groups", "id, list_id, name, position, created_at", "list_id", listId),
    fetchAll<Row>("rig_groups", (after) => {
      let q = supabase.from("rig_groups").select("rig_id, group_id", exact).eq("list_id", listId);
      if (after) q = q.gt("rig_id", after.rig_id as string); // one group per rig: rig_id is unique
      return q.order("rig_id");
    }),
    allById("list_criteria", "id, list_id, name, description, kind, position, revision, created_at", "list_id", listId),
    fetchAll<Row>("rig_criteria", (after) => {
      let q = supabase
        .from("rig_criteria")
        .select("rig_id, criterion_id, result, note, origin, verified, source_url, criterion_revision, rigs!inner(list_id)", exact)
        .eq("rigs.list_id", listId);
      if (after) q = q.or(afterPair("rig_id", "criterion_id", after));
      return q.order("rig_id").order("criterion_id");
    }),
    allById(
      "rig_details",
      "id, rig_id, section, label, value, position, origin, verified, source_url, rigs!inner(list_id)",
      "rigs.list_id",
      listId,
    ),
    fetchAll<Row>("rig_field_meta", (after) => {
      let q = supabase
        .from("rig_field_meta")
        .select("rig_id, field, origin, verified, source_url, rigs!inner(list_id)", exact)
        .eq("rigs.list_id", listId);
      if (after) q = q.or(afterPair("rig_id", "field", after));
      return q.order("rig_id").order("field");
    }),
    allById("rig_notes", "id, rig_id, author_id, body, updated_at, rigs!inner(list_id)", "rigs.list_id", listId),
    fetchAll<Row>("list_members", (after) => {
      let q = supabase.from("list_members").select("user_id", exact).eq("list_id", listId);
      if (after) q = q.gt("user_id", after.user_id as string);
      return q.order("user_id");
    }),
    allById(
      "rig_measurements",
      "id, rig_id, area, dimension, value_in, note, source, origin, verified, taken_by, taken_at, created_at, rigs!inner(list_id)",
      "rigs.list_id",
      listId,
    ),
    fetchAll<Row>("measurement_drafts", (after) => {
      let q = supabase
        .from("measurement_drafts")
        .select("id, rig_id, author_id, raw_text, status, parsed, created_at, rigs!inner(list_id)", exact)
        .eq("rigs.list_id", listId)
        .neq("status", "saved");
      if (after) q = q.gt("id", after.id as string);
      return q.order("id");
    }),
    allById(
      "rig_highlights",
      "id, rig_id, note_id, text, pinned, dismissed, created_at, rigs!inner(list_id)",
      "rigs.list_id",
      listId,
    ),
  ]);

  const [trips, tripRigs] = await Promise.all([
    allById("trips", "id, list_id, name, created_at", "list_id", listId),
    allById("trip_rigs", "id, trip_id, rig_id, list_id, toured", "list_id", listId),
  ]);
  const memberIds = members.map((m) => m.user_id as string);
  const profiles = memberIds.length
    ? must("profiles", await supabase.from("profiles").select("id, display_name").in("id", memberIds))
    : [];

  // Drop the embedded rigs(list_id) that only served as a filter.
  const strip = <T extends { rigs?: unknown }>(rows: T[]) =>
    rows.map((row) => {
      const rest = { ...row };
      delete rest.rigs;
      return rest;
    });

  // Banner photos live in a private bucket; sign them as this user (the
  // storage policy checks membership). Optional: a card without its photo
  // is still a card, so a failure is logged, not fatal.
  const photoUrls = new Map<string, string>();
  const photoPaths = [...new Set((rigs as unknown as Rig[]).map((r) => r.photo_path).filter((p): p is string => !!p))];
  if (photoPaths.length) {
    const signed = await supabase.storage.from("rig-photos").createSignedUrls(photoPaths, PHOTO_URL_SECONDS);
    if (signed.error) console.error("loadListData: photos:", signed.error.message);
    for (const s of signed.data ?? []) if (s.path && s.signedUrl && !s.error) photoUrls.set(s.path, s.signedUrl);
  }

  // Optional: without them the cards use the list's defaults, so a failed
  // read is logged, not fatal.
  if (prefs.error) console.error("loadListData: user_list_prefs:", prefs.error.message);
  const { default_loan, ...listRow } = must("list", list) as ListData["list"] & { default_loan: unknown };
  const defaultLoan = parseLoanTerms(default_loan);

  const readAt = Date.now();
  return {
    readAt,
    readStartedAt,
    list: listRow,
    defaultLoan,
    prefs: prefs.error
      ? { prefs: undefined, version: 0 }
      : {
          prefs: prefs.data?.custom ? parseLoanTerms(prefs.data, defaultLoan) : null,
          version: Number(prefs.data?.version ?? 0),
        },
    // A run stuck past the time limit reads as failed (the route also marks it).
    rigs: (rigs as unknown as Rig[]).map((r) => ({
      ...withStaleRule(r, readAt),
      // numeric columns can arrive as strings
      price: r.price === null ? null : Number(r.price),
      length_ft: r.length_ft === null ? null : Number(r.length_ft),
      dry_weight_lb: r.dry_weight_lb === null ? null : Number(r.dry_weight_lb),
      gvwr_lb: r.gvwr_lb === null ? null : Number(r.gvwr_lb),
      pin_weight_lb: r.pin_weight_lb === null ? null : Number(r.pin_weight_lb),
      photo_url: r.photo_path ? (photoUrls.get(r.photo_path) ?? null) : null,
    })),
    trips: trips as Trip[],
    tripRigs: tripRigs as TripRig[],
    groups: orderGroups(groups as Group[]),
    rigGroups: Object.fromEntries(rigGroups.map((rg) => [rg.rig_id as string, rg.group_id as string])),
    criteria: orderGroups(criteria as Criterion[]), // by position (paged by id)
    rigCriteria: strip(rigCriteria) as RigCriterion[],
    details: (strip(details) as RigDetail[]).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
    fieldMeta: strip(fieldMeta) as FieldMeta[],
    notes: strip(notes) as RigNote[],
    measurements: (strip(measurements) as Measurement[]).map((m) => ({ ...m, value_in: Number(m.value_in) })),
    drafts: strip(drafts) as MeasurementDraft[],
    highlights: (strip(highlights) as Highlight[]).sort(
      (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
    ),
    members: profiles.map((p) => ({ user_id: p.id as string, display_name: (p.display_name as string) || "Member" })),
  };
}
