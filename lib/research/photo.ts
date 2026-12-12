import "server-only";
// The banner photo step: no AI. Reads the share image of the best page the
// research used, resizes it and stores it privately. Every failure is silent
// to the job (it's logged and the card simply has no photo).
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeFetch } from "./safe-fetch";
import { extractShareImage } from "./net";

const PAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const BUCKET = "rig-photos";

/** Leave a photo try that can't finish in this much time. */
const MIN_TRY_MS = 3000;

/**
 * Finds a banner photo on the first page that has one. `deadline` (epoch ms)
 * keeps the whole step inside the route's time limit: what's left after the
 * research call, not a fixed time per page.
 */
export async function attachPhoto(
  db: SupabaseClient,
  rig: { id: string; list_id: string },
  pages: string[],
  deadline: number,
): Promise<string | null> {
  try {
    // Never over a photo we have, and never after we removed one ourselves.
    const [current, meta] = await Promise.all([
      db.from("rigs").select("photo_path").eq("id", rig.id).single(),
      db.from("rig_field_meta").select("origin").eq("rig_id", rig.id).eq("field", "photo_path").maybeSingle(),
    ]);
    if (current.error || current.data.photo_path || meta.data?.origin === "user") return null;
    if (!pages.length) console.log(`research ${rig.id}: photo: no pages to try`);

    for (const page of pages) {
      if (deadline - Date.now() < MIN_TRY_MS) {
        console.log(`research ${rig.id}: photo: out of time`);
        return null;
      }
      const jpeg = await photoFromPage(page, deadline).catch((err) => {
        console.log(`research ${rig.id}: photo: ${page}: ${err instanceof Error ? err.message : err}`);
        return null;
      });
      if (jpeg) {
        const path = await storePhoto(db, rig, jpeg, page);
        console.log(`research ${rig.id}: photo: ${path ? `stored from ${page}` : "not stored (a photo was set or removed meanwhile)"}`);
        return path;
      }
    }
  } catch (err) {
    console.warn(`research ${rig.id}: photo: ${err instanceof Error ? err.message : err}`);
  }
  return null;
}

/**
 * Stores the photo and points the rig at it, unless the rig got a photo (or
 * we removed one) meanwhile. Each photo gets its own file name, so this never
 * overwrites a file another photo is using; a file that isn't used is removed.
 */
export async function storePhoto(
  db: SupabaseClient,
  rig: { id: string; list_id: string },
  jpeg: Buffer,
  sourceUrl: string,
): Promise<string | null> {
  const path = `${rig.list_id}/${rig.id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.jpg`;
  const up = await db.storage.from(BUCKET).upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
  if (up.error) throw new Error(`upload: ${up.error.message}`);
  const discard = async () => {
    const rm = await db.storage.from(BUCKET).remove([path]);
    if (rm.error) console.warn(`research photo: couldn't remove unused ${path}: ${rm.error.message}`);
  };

  const ours = await db
    .from("rig_field_meta")
    .select("origin")
    .eq("rig_id", rig.id)
    .eq("field", "photo_path")
    .maybeSingle();
  if (ours.data?.origin === "user") {
    await discard(); // we removed the photo while this one was on its way
    return null;
  }
  const set = await db
    .from("rigs")
    .update({ photo_path: path, photo_source_url: sourceUrl })
    .eq("id", rig.id)
    .is("photo_path", null)
    .select("id");
  if (set.error || !set.data.length) {
    await discard(); // someone set one meanwhile, or the write failed
    if (set.error) throw new Error(`rig: ${set.error.message}`);
    return null;
  }
  const m = await db
    .from("rig_field_meta")
    .upsert(
      { rig_id: rig.id, field: "photo_path", origin: "ai", source_url: sourceUrl, verified: false },
      { onConflict: "rig_id,field" },
    );
  if (m.error) throw new Error(`meta: ${m.error.message}`);
  return path;
}

const left = (deadline: number, cap: number) => Math.max(1, Math.min(cap, deadline - Date.now()));

async function photoFromPage(page: string, deadline: number): Promise<Buffer> {
  const html = await safeFetch(page, { maxBytes: PAGE_MAX_BYTES, timeoutMs: left(deadline, 8000), accept: "text/html" });
  if (!/html/i.test(html.contentType)) throw new Error(`not a page (${html.contentType || "no type"})`);
  const imageUrl = extractShareImage(html.body.toString("utf8"), html.url);
  if (!imageUrl) throw new Error("no share image");
  const img = await safeFetch(imageUrl, { maxBytes: IMAGE_MAX_BYTES, timeoutMs: left(deadline, 10000), accept: "image/*" });
  if (!/^image\/(jpeg|png|webp|avif|gif)/i.test(img.contentType)) throw new Error(`not a photo (${img.contentType || "no type"})`);
  return sharp(img.body, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 1200, withoutEnlargement: true })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
}
