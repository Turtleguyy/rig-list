// Slice 3b: what the old-tracker import relies on, against the live project.
// The rig-photos bucket is private: a list member can sign its photos (that's
// how cards show them), anyone else can't. And a member can't forge the
// import-only columns (rigs.legacy_id, rig_notes.imported).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, cleanup, createFixtureInvite, createFixtureList, createSignedInUser } from "./helpers";
import { loadListData } from "@/lib/list-data";
import { newId } from "@/lib/uuid";

type User = { id: string; client: SupabaseClient };

let member: User;
let outsider: User;
let L: string;
let rigId: string;
let path: string;
const userIds: string[] = [];
const listIds: string[] = [];

// A 1×1 JPEG.
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

beforeAll(async () => {
  L = await createFixtureList("Import test");
  listIds.push(L);
  const token = await createFixtureInvite(L);
  const m = await createSignedInUser("imp-member", token);
  const o = await createSignedInUser("imp-outsider", token);
  member = m;
  outsider = o;
  userIds.push(m.id, o.id);
  const join = await admin.from("list_members").insert({ list_id: L, user_id: m.id, role: "owner" });
  if (join.error) throw new Error(join.error.message);

  const rig = await admin
    .from("rigs")
    .insert({ list_id: L, name_raw: "2025 Test Import 1", legacy_id: "test-import-1", research_status: "done" })
    .select("id")
    .single();
  if (rig.error) throw new Error(rig.error.message);
  rigId = rig.data.id;
  path = `${L}/${rigId}.jpg`;
  const up = await admin.storage.from("rig-photos").upload(path, JPEG, { contentType: "image/jpeg", upsert: true });
  if (up.error) throw new Error(up.error.message);
  await admin.from("rigs").update({ photo_path: path }).eq("id", rigId);
});

afterAll(async () => {
  if (path) await admin.storage.from("rig-photos").remove([path]);
  await cleanup(userIds, listIds);
});

describe("rig-photos bucket", () => {
  it("a member gets a signed URL that serves the photo, and the list data carries it", async () => {
    const signed = await member.client.storage.from("rig-photos").createSignedUrl(path, 60);
    expect(signed.error).toBeNull();
    const res = await fetch(signed.data!.signedUrl);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/jpeg");

    const data = await loadListData(member.client, L);
    expect(data.rigs.find((r) => r.id === rigId)?.photo_url).toMatch(/^https:\/\//);
  });

  it("a non-member can't sign it, and nobody can fetch it without a signature", async () => {
    const signed = await outsider.client.storage.from("rig-photos").createSignedUrl(path, 60);
    expect(signed.data?.signedUrl ?? null).toBeNull();
    const pub = admin.storage.from("rig-photos").getPublicUrl(path).data.publicUrl;
    expect((await fetch(pub)).status).not.toBe(200);
  });

  it("a member can't upload or replace photos (the server does that)", async () => {
    const up = await member.client.storage
      .from("rig-photos")
      .upload(`${L}/${newId()}.jpg`, JPEG, { contentType: "image/jpeg" });
    expect(up.error).not.toBeNull();
  });
});

describe("import-only columns", () => {
  it("a member can't set legacy_id on a new rig", async () => {
    const res = await member.client.from("rigs").insert({ list_id: L, name_raw: "Forged", legacy_id: "forged" });
    expect(res.error).not.toBeNull();
  });

  it("a member can't post an imported note, but can still write their own", async () => {
    const forged = await member.client.from("rig_notes").insert({ rig_id: rigId, author_id: member.id, body: "x", imported: true });
    expect(forged.error).not.toBeNull();
    const own = await member.client
      .from("rig_notes")
      .upsert({ rig_id: rigId, author_id: member.id, body: "mine" }, { onConflict: "rig_id,author_id" });
    expect(own.error).toBeNull();
  });

  it("an imported note must have no author", async () => {
    const res = await admin.from("rig_notes").insert({ rig_id: rigId, author_id: member.id, body: "x", imported: true });
    expect(res.error?.message).toMatch(/rig_notes_imported_no_author/);
  });
});
