"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { removeRigPhoto } from "@/lib/photo-remove";

/**
 * "Wrong photo · remove": records "no photo" as ours, so research never puts
 * one back, then deletes the stored photo. Storage is written only by the
 * server, so this checks access as the user, then acts with the secret key.
 * Returns an error message, or null.
 */
export async function removePhoto(rigId: string): Promise<string | null> {
  if (typeof rigId !== "string" || !/^[0-9a-f-]{36}$/i.test(rigId)) return "Which rig?";
  const supabase = await createClient();
  const rig = await supabase.from("rigs").select("id, photo_path").eq("id", rigId).maybeSingle();
  if (rig.error) return "Couldn't check the rig.";
  if (!rig.data) return "That rig isn't in your list.";

  return removeRigPhoto(createAdminClient(), rigId, rig.data.photo_path);
}
