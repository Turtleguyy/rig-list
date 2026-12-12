// Imports the old tracker (import/db-export.json + import/photos/) into one
// list, with the secret key. Server-side only; never shipped to the browser.
//
//   npm run import:old -- --list <list id> --dry-run   map and count, write nothing
//   npm run import:old -- --list <list id>             import, then verify
//   npm run import:old -- --list <list id> --verify    only compare counts
//   (--export <path> reads another export; photos come from its photos/ folder)
//
// Safe to re-run: rigs are upserted on (list_id, legacy_id). A re-run makes
// the imported rigs match the export again, so it OVERWRITES changes made to
// those rigs in the app since the last import. Run it before you start using
// the app for real, not after.
//
// The personal parts (list context, criteria, group names, the old detail
// labels) come from the gitignored import/seed.json, never from this file.
import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  IMPORT_SECTIONS,
  checkSeed,
  expectedCounts,
  mapRig,
  type Counts,
  type Mapped,
  type OldRig,
  type Seed,
} from "./import-old-map";

type Args = { list: string; exportPath: string; dryRun: boolean; verifyOnly: boolean };

function parseArgs(argv: string[]): Args {
  const get = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const list = get("--list");
  if (!list || !/^[0-9a-f-]{36}$/i.test(list)) {
    throw new Error("Usage: npm run import:old -- --list <list id> [--dry-run | --verify] [--export <path>]");
  }
  return {
    list,
    exportPath: path.resolve(get("--export") ?? "import/db-export.json"),
    dryRun: argv.includes("--dry-run"),
    verifyOnly: argv.includes("--verify"),
  };
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set (.env.local).");
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

type Res<T> = { data: T | null; error: { message: string } | null };
function must<T>(label: string, res: Res<T>): T {
  if (res.error) throw new Error(`${label}: ${res.error.message}`);
  return res.data as T;
}

function chunks<T>(rows: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

const PHOTO_BUCKET = "rig-photos";
const photoPath = (listId: string, rigId: string) => `${listId}/${rigId}.jpg`;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function loadInputs(args: Args) {
  const exported = JSON.parse(await readFile(args.exportPath, "utf8")) as {
    exported?: string;
    rigs?: Record<string, OldRig>;
  };
  if (!exported.rigs || typeof exported.rigs !== "object") throw new Error(`${args.exportPath}: no "rigs" object`);
  const seed = checkSeed(JSON.parse(await readFile(path.resolve("import/seed.json"), "utf8")));
  const mapped = Object.entries(exported.rigs).map(([id, old]) => mapRig(id, old, seed));
  return { exportedAt: exported.exported ?? "unknown date", seed, mapped, photoDir: path.join(path.dirname(args.exportPath), "photos") };
}

/** Groups and criteria by name: reuse what the list already has, add what's missing. */
async function ensureListSetup(listId: string, seed: Seed) {
  const list = must("list", await db.from("lists").select("id, name, context").eq("id", listId).maybeSingle()) as {
    id: string;
    name: string;
    context: string;
  } | null;
  if (!list) throw new Error(`No list ${listId}`);
  console.log(`List: ${list.name}`);

  if (!list.context.trim() && seed.context.trim()) {
    must("context", await db.from("lists").update({ context: seed.context.trim() }).eq("id", listId));
    console.log("  context: set from seed");
  } else {
    console.log("  context: kept (already set)");
  }

  const groups = must("groups", await db.from("groups").select("id, name, position").eq("list_id", listId)) as {
    id: string;
    name: string;
    position: number;
  }[];
  const groupIds = {} as Record<"top" | "twoBedrooms", string>;
  for (const key of ["top", "twoBedrooms"] as const) {
    const name = seed.groups[key];
    let g = groups.find((x) => sameName(x.name, name));
    if (!g) {
      const position = Math.max(-1, ...groups.map((x) => x.position)) + 1;
      g = must(`group ${key}`, await db.from("groups").insert({ list_id: listId, name, position }).select("id, name, position").single());
      groups.push(g!);
      console.log(`  group "${name}": created`);
    } else {
      console.log(`  group "${g.name}": reused`);
    }
    groupIds[key] = g!.id;
  }

  const criteria = must("criteria", await db.from("list_criteria").select("id, name, position").eq("list_id", listId)) as {
    id: string;
    name: string;
    position: number;
  }[];
  const criterionIds = {} as Record<"kidRoom" | "office", string>;
  for (const c of seed.criteria) {
    let row = criteria.find((x) => sameName(x.name, c.name));
    if (!row) {
      const position = Math.max(-1, ...criteria.map((x) => x.position)) + 1;
      row = must(
        `criterion ${c.role}`,
        await db
          .from("list_criteria")
          .insert({ list_id: listId, name: c.name, description: c.description, kind: c.kind, position })
          .select("id, name, position")
          .single(),
      );
      criteria.push(row!);
      console.log(`  criterion "${c.name}": created`);
    } else {
      console.log(`  criterion "${row.name}": reused`);
    }
    criterionIds[c.role] = row!.id;
  }
  return { groupIds, criterionIds };
}

/** Looks up groups and criteria without creating anything (for --verify). */
async function findListSetup(listId: string, seed: Seed) {
  const groups = must("groups", await db.from("groups").select("id, name").eq("list_id", listId)) as { id: string; name: string }[];
  const criteria = must("criteria", await db.from("list_criteria").select("id, name").eq("list_id", listId)) as { id: string; name: string }[];
  const g = (name: string) => groups.find((x) => sameName(x.name, name))?.id ?? null;
  const c = (role: "kidRoom" | "office") => {
    const name = seed.criteria.find((x) => x.role === role)!.name;
    return criteria.find((x) => sameName(x.name, name))?.id ?? null;
  };
  return {
    groupIds: { top: g(seed.groups.top), twoBedrooms: g(seed.groups.twoBedrooms) },
    criterionIds: { kidRoom: c("kidRoom"), office: c("office") },
  };
}

async function importRigs(
  listId: string,
  mapped: Mapped[],
  photoDir: string,
  ids: Awaited<ReturnType<typeof ensureListSetup>>,
) {
  // Rigs, upserted on the old doc id.
  const rigIds = new Map<string, string>();
  for (const batch of chunks(mapped)) {
    const rows = batch.map((m) => ({ ...m.rig, list_id: listId }));
    const saved = must(
      "rigs",
      await db.from("rigs").upsert(rows, { onConflict: "list_id,legacy_id", defaultToNull: false }).select("id, legacy_id"),
    ) as { id: string; legacy_id: string }[];
    for (const r of saved) rigIds.set(r.legacy_id, r.id);
  }
  if (rigIds.size !== mapped.length) throw new Error(`rigs: wrote ${rigIds.size} of ${mapped.length}`);
  const idOf = (m: Mapped) => rigIds.get(m.rig.legacy_id)!;
  const allIds = [...rigIds.values()];
  console.log(`  rigs: ${allIds.length} upserted`);

  // Field meta: every imported value is ours and verified.
  const meta = mapped.flatMap((m) =>
    m.fields.map((field) => ({ rig_id: idOf(m), field, origin: "user", verified: true, source_url: null, verified_by: null })),
  );
  for (const batch of chunks(meta, 500)) {
    must("rig_field_meta", await db.from("rig_field_meta").upsert(batch, { onConflict: "rig_id,field" }));
  }

  // Details: replace the import's sections on these rigs.
  for (const batch of chunks(allIds)) {
    must("rig_details (clear)", await db.from("rig_details").delete().in("rig_id", batch).in("section", [...IMPORT_SECTIONS]));
  }
  const details = mapped.flatMap((m) => m.details.map((d) => ({ ...d, rig_id: idOf(m), origin: "user", verified: true })));
  for (const batch of chunks(details, 500)) must("rig_details", await db.from("rig_details").insert(batch));
  console.log(`  details: ${details.length}`);

  // Criteria results.
  const results = mapped.flatMap((m) =>
    m.criteria.map((c) => ({
      rig_id: idOf(m),
      criterion_id: ids.criterionIds[c.role],
      result: c.result,
      note: c.note,
      source_url: null,
      origin: "user",
      verified: c.verified,
    })),
  );
  for (const batch of chunks(results, 500)) {
    must("rig_criteria", await db.from("rig_criteria").upsert(batch, { onConflict: "rig_id,criterion_id" }));
  }
  console.log(`  criteria results: ${results.length}`);

  // Notes: one imported note per rig, replaced on a re-run.
  for (const batch of chunks(allIds)) {
    must("rig_notes (clear)", await db.from("rig_notes").delete().in("rig_id", batch).eq("imported", true));
  }
  const notes = mapped
    .filter((m) => m.note !== null)
    .map((m) => ({ rig_id: idOf(m), author_id: null, body: m.note, imported: true }));
  for (const batch of chunks(notes, 500)) must("rig_notes", await db.from("rig_notes").insert(batch));
  console.log(`  notes: ${notes.length}`);

  // Groups: one per rig. A rig the export leaves ungrouped is taken out of its group.
  const filed = mapped
    .filter((m) => m.group !== null)
    .map((m) => ({ rig_id: idOf(m), group_id: ids.groupIds[m.group!], list_id: listId }));
  must("rig_groups", await db.from("rig_groups").upsert(filed, { onConflict: "rig_id" }));
  const loose = mapped.filter((m) => m.group === null).map(idOf);
  for (const batch of chunks(loose)) must("rig_groups (clear)", await db.from("rig_groups").delete().in("rig_id", batch));
  console.log(`  grouped: ${filed.length}`);

  // Photos.
  let photos = 0;
  for (const m of mapped.filter((x) => x.photo !== null)) {
    const rigId = idOf(m);
    const file = path.join(photoDir, path.basename(m.photo!.file));
    const bytes = await readFile(file);
    const key = photoPath(listId, rigId);
    must(
      `photo ${m.photo!.file}`,
      await db.storage.from(PHOTO_BUCKET).upload(key, bytes, { contentType: "image/jpeg", upsert: true }),
    );
    must(
      `photo columns ${m.photo!.file}`,
      await db.from("rigs").update({ photo_path: key, photo_source_url: m.photo!.sourceUrl }).eq("id", rigId),
    );
    const photoMeta = ["photo_path", ...(m.photo!.sourceUrl ? ["photo_source_url"] : [])].map((field) => ({
      rig_id: rigId,
      field,
      origin: "user",
      verified: true,
      source_url: null,
      verified_by: null,
    }));
    must("photo meta", await db.from("rig_field_meta").upsert(photoMeta, { onConflict: "rig_id,field" }));
    photos++;
  }
  console.log(`  photos: ${photos}`);
}

/** Counts what the database holds for this list's imported rigs. */
async function actualCounts(listId: string, ids: Awaited<ReturnType<typeof findListSetup>>, legacyIds: string[]) {
  const rigs = must(
    "rigs",
    await db.from("rigs").select("id, legacy_id, photo_path").eq("list_id", listId).not("legacy_id", "is", null).range(0, 9999),
  ) as { id: string; legacy_id: string; photo_path: string | null }[];
  const rigIds = rigs.map((r) => r.id);
  const mine = new Set(rigIds);

  const groups = must(
    "rig_groups",
    await db.from("rig_groups").select("rig_id, group_id").eq("list_id", listId).range(0, 9999),
  ) as { rig_id: string; group_id: string }[];
  const inGroup = (gid: string | null) => groups.filter((g) => g.group_id === gid && mine.has(g.rig_id)).length;

  /** Counts rows of a per-rig table whose rig is one of this list's imported rigs. */
  const count = async (table: string, eq: Record<string, string | boolean> = {}, sections = false) => {
    let total = 0;
    for (const batch of chunks(rigIds)) {
      let q = db.from(table).select("rig_id", { count: "exact", head: true }).in("rig_id", batch);
      for (const [col, val] of Object.entries(eq)) q = q.eq(col, val);
      if (sections) q = q.in("section", [...IMPORT_SECTIONS]);
      const res = await q;
      if (res.error) throw new Error(`${table}: ${res.error.message}`);
      total += res.count ?? 0;
    }
    return total;
  };

  const stored = must("photo files", await db.storage.from(PHOTO_BUCKET).list(listId, { limit: 1000 })) as { name: string }[];
  const storedRigs = new Set(stored.map((o) => o.name.replace(/\.jpg$/, "")));
  const withPhoto = rigs.filter((r) => r.photo_path && storedRigs.has(r.id)).length;

  const missing = legacyIds.filter((id) => !rigs.some((r) => r.legacy_id === id));

  const actual: Counts = {
    rigs: rigs.filter((r) => legacyIds.includes(r.legacy_id)).length,
    top: inGroup(ids.groupIds.top),
    twoBedrooms: inGroup(ids.groupIds.twoBedrooms),
    importedNotes: await count("rig_notes", { imported: true }),
    photos: withPhoto,
    details: await count("rig_details", {}, true),
    kidRoomResults: ids.criterionIds.kidRoom ? await count("rig_criteria", { criterion_id: ids.criterionIds.kidRoom }) : 0,
    officeResults: ids.criterionIds.office ? await count("rig_criteria", { criterion_id: ids.criterionIds.office }) : 0,
    fieldMeta: await count("rig_field_meta", { origin: "user" }),
  };
  return { actual, missing, extra: rigs.length - actual.rigs };
}

const LABELS: Record<keyof Counts, string> = {
  rigs: "Rigs",
  top: "In the Top group",
  twoBedrooms: "In the Two bedrooms group",
  importedNotes: "Imported notes",
  photos: "Photos (stored + linked)",
  details: "Detail lines (import sections)",
  kidRoomResults: "Kid's-room results",
  officeResults: "Office results",
  fieldMeta: "Field meta (ours, ≥)",
};

async function verify(listId: string, seed: Seed, mapped: Mapped[]): Promise<boolean> {
  const ids = await findListSetup(listId, seed);
  const expected = expectedCounts(mapped);
  const { actual, missing, extra } = await actualCounts(listId, ids, mapped.map((m) => m.rig.legacy_id));

  console.log("\nCheck                              export   database");
  let ok = true;
  for (const key of Object.keys(LABELS) as (keyof Counts)[]) {
    // Field meta can grow once we edit rigs in the app; the rest must match exactly.
    const pass = key === "fieldMeta" ? actual[key] >= expected[key] : actual[key] === expected[key];
    ok &&= pass;
    console.log(`${pass ? "✔" : "✖"} ${LABELS[key].padEnd(32)} ${String(expected[key]).padStart(6)} ${String(actual[key]).padStart(10)}`);
  }
  if (missing.length) {
    ok = false;
    console.log(`✖ Missing from the database: ${missing.join(", ")}`);
  }
  if (extra) console.log(`  (${extra} imported rig(s) in the database aren't in this export)`);
  console.log(ok ? "\nPASS: the database matches the export." : "\nFAIL: counts differ (see ✖ above).");
  return ok;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { exportedAt, seed, mapped, photoDir } = await loadInputs(args);

  console.log(`Export of ${exportedAt}: ${mapped.length} rigs.`);
  const expected = expectedCounts(mapped);
  for (const key of Object.keys(LABELS) as (keyof Counts)[]) console.log(`  ${LABELS[key]}: ${expected[key]}`);

  // Every photo the export names has to be on disk before anything is written.
  const missingPhotos: string[] = [];
  for (const m of mapped) {
    if (!m.photo) continue;
    try {
      await access(path.join(photoDir, path.basename(m.photo.file)));
    } catch {
      missingPhotos.push(m.photo.file);
    }
  }
  if (missingPhotos.length) throw new Error(`Photos missing from ${photoDir}: ${missingPhotos.join(", ")}`);
  const noTruckClass = mapped.filter((m) => m.rig.truck_class === null).length;
  if (noTruckClass) console.log(`  (${noTruckClass} rig(s) with no pickup truck class: hauler/semi; kept in Truck & payload)`);

  if (args.dryRun) {
    console.log("\nDry run: nothing written.");
    return;
  }
  if (!args.verifyOnly) {
    console.log("\nImporting…");
    const ids = await ensureListSetup(args.list, seed);
    await importRigs(args.list, mapped, photoDir, ids);
  }
  const ok = await verify(args.list, seed, mapped);
  if (!ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
