// Saving a detail line we confirmed or edited. Research replaces its AI lines
// with new rows (new ids), so the row we tapped may be gone by the time the
// save runs, or by the time a failed save is retried. Then the line is found
// again by section and label, as research matches lines, or written anew:
// what we saw and confirmed is what's saved, either way.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Outcome } from "./save-queue";
import type { RigDetail } from "./rig-types";

export type DetailLine = Pick<RigDetail, "id" | "rig_id" | "section" | "label" | "value">;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function saveDetailLine(db: SupabaseClient, line: DetailLine): Promise<Outcome> {
  const ours = { value: line.value, origin: "user", verified: true };

  const byId = await db.from("rig_details").update(ours).eq("id", line.id).select("id");
  if (byId.error) return { error: byId.error };
  if (byId.data?.length) return { error: null };

  const rows = await db.from("rig_details").select("id, section, label, position").eq("rig_id", line.rig_id);
  if (rows.error) return { error: rows.error };
  const match = rows.data.find((r) => same(r.section, line.section) && same(r.label, line.label));
  if (match) {
    const res = await db.from("rig_details").update(ours).eq("id", match.id).select("id");
    if (res.error) return { error: res.error };
    if (res.data?.length) return { error: null };
  }

  const position = rows.data.reduce((max, r) => Math.max(max, r.position + 1), 0);
  const res = await db
    .from("rig_details")
    .insert({ rig_id: line.rig_id, section: line.section, label: line.label, position, ...ours });
  return { error: res.error };
}
