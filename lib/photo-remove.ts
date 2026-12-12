import "server-only";
// "Wrong photo · remove", after the caller has checked access. The rig stops
// pointing at the photo and "no photo" is recorded as ours (so research never
// puts one back) before the file goes: if a step fails, nobody is left
// pointing at a deleted file, and a leftover file is harmless.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function removeRigPhoto(db: SupabaseClient, rigId: string, path: string | null): Promise<string | null> {
  const meta = await db
    .from("rig_field_meta")
    .upsert(
      { rig_id: rigId, field: "photo_path", origin: "user", verified: true, source_url: null },
      { onConflict: "rig_id,field" },
    );
  if (meta.error) return "Couldn't save the change.";
  const cleared = await db.from("rigs").update({ photo_path: null, photo_source_url: null }).eq("id", rigId);
  if (cleared.error) return "Couldn't update the rig.";
  if (path) {
    const removed = await db.storage.from("rig-photos").remove([path]);
    if (removed.error) console.warn(`remove photo ${rigId}: file left behind: ${removed.error.message}`);
  }
  return null;
}
