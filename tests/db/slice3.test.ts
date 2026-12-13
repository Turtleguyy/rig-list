// Slice 3: the writes the list and settings screens make, run exactly as the
// UI makes them (same upserts and conflict targets), against the live project.
// A owns list L; B is a member of L (via invite) and of their own list M;
// C is signed in but not a member of L.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, cleanup, createFixtureInvite, createFixtureList, createSignedInUser } from "./helpers";
import { loadListData } from "@/lib/list-data";
import { newId } from "@/lib/uuid";
import { expectRow } from "@/lib/save-queue";

type User = { id: string; email: string; client: SupabaseClient };

let A: User;
let B: User;
let C: User;
let L: string; // A's list, B joins
let M: string; // B's own list
let groupTop: string;
let groupTwo: string;
let groupM: string;
let criterion: string;
let rigM: string;
const rigId = newId(); // client-made id, as quick add does
const userIds: string[] = [];
const listIds: string[] = [];

/** Quick add's insert: client id, upsert-ignore so a retry can't duplicate. */
function quickAdd(client: SupabaseClient, listId: string, id: string, name: string, price: number | null) {
  return client
    .from("rigs")
    .upsert(
      { id, list_id: listId, name_raw: name, year: 2026, price, tour_urls: [], research_status: "pending" },
      { onConflict: "id", ignoreDuplicates: true },
    );
}

function fileUnder(client: SupabaseClient, rig: string, group: string, listId: string) {
  return client.from("rig_groups").upsert({ rig_id: rig, group_id: group, list_id: listId }, { onConflict: "rig_id" });
}

beforeAll(async () => {
  const fixture = await createFixtureList("Slice 3 fixture");
  listIds.push(fixture);
  const token = await createFixtureInvite(fixture);
  A = await createSignedInUser("s3a", token);
  B = await createSignedInUser("s3b", token);
  C = await createSignedInUser("s3c", token);
  userIds.push(A.id, B.id, C.id);

  L = (await A.client.rpc("bootstrap_list")).data as string;
  M = (await B.client.rpc("bootstrap_list")).data as string;
  listIds.push(L, M);
  expect((await C.client.rpc("bootstrap_list")).error).toBeNull();
  listIds.push((await admin.from("list_members").select("list_id").eq("user_id", C.id).single()).data!.list_id);

  const invite = await A.client.from("list_invites").insert({ list_id: L }).select("token").single();
  expect((await B.client.rpc("accept_invite", { p_token: invite.data!.token })).data).toBe(L);

  const gm = await B.client.from("groups").insert({ list_id: M, name: "B's group" }).select("id").single();
  groupM = gm.data!.id;
  rigM = newId();
  expect((await quickAdd(B.client, M, rigM, "2025 Other List Rig", 1)).error).toBeNull();
  expect(
    (await B.client.from("rig_notes").upsert({ rig_id: rigM, author_id: B.id, body: "M note" }, { onConflict: "rig_id,author_id" })).error,
  ).toBeNull();
});

afterAll(async () => {
  await cleanup(userIds, listIds);
});

describe("list settings (member)", () => {
  it("adds groups and a criterion with client ids, and a retry doesn't duplicate", async () => {
    groupTop = newId();
    groupTwo = newId();
    const groups = [
      { id: groupTop, list_id: L, name: "Top list", position: 0 },
      { id: groupTwo, list_id: L, name: "Two bedrooms", position: 1 },
    ];
    for (const g of groups) {
      for (let attempt = 0; attempt < 2; attempt++) {
        expect((await B.client.from("groups").upsert(g, { onConflict: "id", ignoreDuplicates: true })).error).toBeNull();
      }
    }
    criterion = newId();
    const c = { id: criterion, list_id: L, name: "Test criterion", description: "", kind: "must", position: 0 };
    expect((await A.client.from("list_criteria").upsert(c, { onConflict: "id", ignoreDuplicates: true })).error).toBeNull();

    const { data } = await A.client.from("groups").select("id").eq("list_id", L);
    expect(data).toHaveLength(2);
  });

  it("renames, reorders and edits criteria", async () => {
    expect((await B.client.from("lists").update({ name: "Renamed", context: "Test context" }).eq("id", L)).error).toBeNull();
    expect((await A.client.from("groups").update({ position: 1 }).eq("id", groupTop)).error).toBeNull();
    expect((await A.client.from("groups").update({ position: 0 }).eq("id", groupTwo)).error).toBeNull();
    expect(
      (await B.client.from("list_criteria").update({ kind: "nice", description: "A door" }).eq("id", criterion)).error,
    ).toBeNull();

    const { data } = await A.client.from("groups").select("id, position").eq("list_id", L).order("position");
    expect(data!.map((g) => g.id)).toEqual([groupTwo, groupTop]);
  });
});

describe("rigs (member)", () => {
  it("quick add inserts with a client id; a retry is a no-op", async () => {
    expect((await quickAdd(A.client, L, rigId, "2026 Test Solitude 414", 66995)).error).toBeNull();
    expect((await quickAdd(A.client, L, rigId, "2026 Test Solitude 414", 66995)).error).toBeNull();
    const meta = [
      { rig_id: rigId, field: "name_raw", origin: "user", verified: true },
      { rig_id: rigId, field: "price", origin: "user", verified: true },
    ];
    expect((await A.client.from("rig_field_meta").upsert(meta, { onConflict: "rig_id,field" })).error).toBeNull();

    const { data } = await admin.from("rigs").select("id, created_by, research_status").eq("list_id", L);
    expect(data).toEqual([{ id: rigId, created_by: A.id, research_status: "pending" }]);
  });

  it("files a rig under a group, re-files it, and unfiles it", async () => {
    expect((await fileUnder(B.client, rigId, groupTop, L)).error).toBeNull();
    expect((await fileUnder(B.client, rigId, groupTwo, L)).error).toBeNull();
    let rows = (await A.client.from("rig_groups").select("group_id").eq("rig_id", rigId)).data;
    expect(rows).toEqual([{ group_id: groupTwo }]);

    expect((await A.client.from("rig_groups").delete().eq("rig_id", rigId)).error).toBeNull();
    rows = (await A.client.from("rig_groups").select("group_id").eq("rig_id", rigId)).data;
    expect(rows).toEqual([]);
    expect((await fileUnder(A.client, rigId, groupTop, L)).error).toBeNull();
  });

  it("never files a rig under another list's group, even for a member of both", async () => {
    expect((await fileUnder(B.client, rigId, groupM, L)).error).not.toBeNull();
    expect((await fileUnder(B.client, rigId, groupM, M)).error).not.toBeNull();
    const rows = (await admin.from("rig_groups").select("group_id").eq("rig_id", rigId)).data;
    expect(rows).toEqual([{ group_id: groupTop }]);
  });

  it("sets status, answers a criterion and edits fields as ours", async () => {
    expect((await B.client.from("rigs").update({ status: "Favorite" }).eq("id", rigId)).error).toBeNull();

    for (const result of ["partial", "yes"]) {
      const { error } = await B.client
        .from("rig_criteria")
        .upsert(
          { rig_id: rigId, criterion_id: criterion, result, note: "Bunk room with a door", origin: "user", verified: true, source_url: null },
          { onConflict: "rig_id,criterion_id" },
        );
      expect(error).toBeNull();
    }

    const patch = { price: 64000, verdict: "Strong pick.", truck_class: "1-ton" };
    expect((await B.client.from("rigs").update(patch).eq("id", rigId)).error).toBeNull();
    const meta = Object.keys(patch).map((field) => ({
      rig_id: rigId,
      field,
      origin: "user",
      verified: true,
      source_url: null,
    }));
    expect((await B.client.from("rig_field_meta").upsert(meta, { onConflict: "rig_id,field" })).error).toBeNull();

    const rc = (await admin.from("rig_criteria").select("result, origin, verified").eq("rig_id", rigId)).data;
    expect(rc).toEqual([{ result: "yes", origin: "user", verified: true }]);
    const fm = (await admin.from("rig_field_meta").select("field, origin, verified_by").eq("rig_id", rigId).order("field")).data;
    expect(fm).toEqual([
      { field: "name_raw", origin: "user", verified_by: A.id },
      // Already verified by A at quick add; the first verifier is kept.
      { field: "price", origin: "user", verified_by: A.id },
      { field: "truck_class", origin: "user", verified_by: B.id },
      { field: "verdict", origin: "user", verified_by: B.id },
    ]);
  });

  it("keeps one note per person, and only the author can change it", async () => {
    for (const body of ["first", "second"]) {
      const { error } = await A.client
        .from("rig_notes")
        .upsert({ rig_id: rigId, author_id: A.id, body }, { onConflict: "rig_id,author_id" });
      expect(error).toBeNull();
    }
    expect(
      (await B.client.from("rig_notes").upsert({ rig_id: rigId, author_id: B.id, body: "B's" }, { onConflict: "rig_id,author_id" })).error,
    ).toBeNull();
    // B can't overwrite A's note, by update or by upserting as A.
    await B.client.from("rig_notes").update({ body: "hijack" }).eq("rig_id", rigId).eq("author_id", A.id);
    expect(
      (await B.client.from("rig_notes").upsert({ rig_id: rigId, author_id: A.id, body: "hijack" }, { onConflict: "rig_id,author_id" })).error,
    ).not.toBeNull();

    const notes = (await admin.from("rig_notes").select("author_id, body").eq("rig_id", rigId).order("body")).data;
    expect(notes).toEqual([
      { author_id: B.id, body: "B's" },
      { author_id: A.id, body: "second" },
    ]);
  });
});

describe("writes to a row that isn't there", () => {
  // Why the UI queues a rig's edits behind its insert and checks updates with
  // expectRow: Postgres reports success for an UPDATE or DELETE that matches
  // nothing, so an edit that overtakes the insert would be lost silently.
  it("an update before the insert 'succeeds' with no rows; expectRow calls it a failure", async () => {
    const notYet = newId();
    const raw = await A.client.from("rigs").update({ status: "Favorite" }).eq("id", notYet).select("id");
    expect(raw.error).toBeNull();
    expect(raw.data).toEqual([]);

    const checked = await expectRow(A.client.from("rigs").update({ status: "Favorite" }).eq("id", notYet).select("id"));
    expect(checked.error?.message).toMatch(/isn't on the server/);
  });

  it("expectRow passes a real update, and a non-member's update counts as a failure", async () => {
    const ok = await expectRow(B.client.from("rigs").update({ status: "Favorite" }).eq("id", rigId).select("id"));
    expect(ok.error).toBeNull();
    const denied = await expectRow(C.client.from("rigs").update({ status: "Pass" }).eq("id", rigId).select("id"));
    expect(denied.error).not.toBeNull();
  });
});

describe("loadListData", () => {
  it("gives a member of two lists only this list's rows", async () => {
    const data = await loadListData(B.client, L);
    expect(data.list).toMatchObject({ id: L, name: "Renamed", context: "Test context" });
    expect(data.rigs.map((r) => r.id)).toEqual([rigId]);
    expect(data.rigs[0]).toMatchObject({ price: 64000, status: "Favorite", truck_class: "1-ton" });
    expect(typeof data.rigs[0].price).toBe("number");
    // In position order (Two bedrooms was moved above Top list), so the card's
    // group menu matches the sections.
    expect(data.groups.map((g) => g.id)).toEqual([groupTwo, groupTop]);
    expect(data.rigGroups).toEqual({ [rigId]: groupTop });
    expect(data.criteria).toEqual([expect.objectContaining({ id: criterion, kind: "nice" })]);
    expect(data.rigCriteria).toEqual([
      {
        rig_id: rigId,
        criterion_id: criterion,
        result: "yes",
        note: "Bunk room with a door",
        origin: "user",
        verified: true,
        source_url: null,
        criterion_revision: expect.any(Number),
      },
    ]);
    expect(data.notes.map((n) => n.body).sort()).toEqual(["B's", "second"]);
    expect(data.notes.every((n) => !("rigs" in n))).toBe(true);
    expect(data.members.map((m) => m.user_id).sort()).toEqual([A.id, B.id].sort());
  });

  it("returns every row past PostgREST's 1000-row cap", async () => {
    // ~25 detail rows per rig × 45 rigs is already past the cap.
    const rows = Array.from({ length: 1150 }, (_, i) => ({
      rig_id: rigId,
      section: "Full specs",
      label: `Line ${i}`,
      value: String(i),
      position: i,
    }));
    expect((await admin.from("rig_details").insert(rows)).error).toBeNull();
    try {
      // Guard: this project really caps responses (else this test proves nothing).
      const plain = await B.client.from("rig_details").select("id").eq("rig_id", rigId);
      expect(plain.data!.length).toBeLessThan(1150);

      const data = await loadListData(B.client, L);
      expect(data.details).toHaveLength(1150);
      // Still in position order across pages.
      expect(data.details.map((d) => d.position)).toEqual(rows.map((r) => r.position));
    } finally {
      await admin.from("rig_details").delete().eq("rig_id", rigId);
    }
  });

  it("refuses a non-member", async () => {
    await expect(loadListData(C.client, L)).rejects.toThrow();
  });

  it("reads the list's default loan and only your own prefs", async () => {
    const before = await loadListData(B.client, L);
    expect(before.defaultLoan).toEqual({ down: 30000, apr: 8.5, termYears: 10, payoffYears: 5 });
    expect(before.prefs).toEqual({ prefs: null, version: 0 }); // no row: follow the defaults

    const mine = { list_id: L, down: 20000, apr: 6.75, term_years: 12, payoff_years: 7 };
    expect((await B.client.from("user_list_prefs").upsert(mine, { onConflict: "user_id,list_id" })).error).toBeNull();
    try {
      const after = await loadListData(B.client, L);
      expect(after.prefs.prefs).toEqual({ down: 20000, apr: 6.75, termYears: 12, payoffYears: 7 });
      expect(after.prefs.version).toBeGreaterThan(0);
      // A shares the list but not B's numbers.
      expect((await loadListData(A.client, L)).prefs).toEqual({ prefs: null, version: 0 });
      // B's prefs for L don't leak into B's other list.
      expect((await loadListData(B.client, M)).prefs.prefs).toBeNull();

      // Reset = custom false: back to the defaults, with a newer version.
      const reset = await B.client
        .from("user_list_prefs")
        .upsert({ ...mine, custom: false }, { onConflict: "user_id,list_id" })
        .select("version")
        .single();
      expect(reset.error).toBeNull();
      const back = await loadListData(B.client, L);
      expect(back.prefs).toEqual({ prefs: null, version: Number(reset.data!.version) });
      expect(back.prefs.version).toBeGreaterThan(after.prefs.version);
    } finally {
      await B.client.from("user_list_prefs").delete().eq("list_id", L);
    }
  });

  it("still loads the list when the prefs read fails", async () => {
    // Same client, but the prefs query hits a table that doesn't exist.
    const broken = new Proxy(B.client, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => target.from(table === "user_list_prefs" ? "user_list_prefs_missing" : table);
      },
    }) as SupabaseClient;
    const data = await loadListData(broken, L);
    expect(data.rigs.map((r) => r.id)).toEqual([rigId]);
    expect(data.prefs.prefs).toBeUndefined(); // "couldn't load", not "never changed"
    expect(data.defaultLoan.down).toBe(30000);
  });
});

describe("user_list_prefs.version", () => {
  const row = { down: 10000, apr: 5, term_years: 7, payoff_years: 0 };
  const versionOf = async (client: SupabaseClient, list: string) =>
    Number((await client.from("user_list_prefs").select("version").eq("list_id", list).single()).data!.version);

  afterAll(async () => {
    await B.client.from("user_list_prefs").delete().in("list_id", [L, M]);
  });

  it("is stamped by the database on insert, ignoring any value sent", async () => {
    const res = await B.client.from("user_list_prefs").insert({ ...row, list_id: M, version: 999999999 }).select("version").single();
    expect(res.error).toBeNull();
    expect(Number(res.data!.version)).not.toBe(999999999);
  });

  it("grows on every write, across rows (one sequence)", async () => {
    const first = await versionOf(B.client, M);
    await B.client.from("user_list_prefs").upsert({ ...row, list_id: L }, { onConflict: "user_id,list_id" });
    const other = await versionOf(B.client, L);
    await B.client.from("user_list_prefs").update({ apr: 6 }).eq("list_id", M);
    const second = await versionOf(B.client, M);
    expect(other).toBeGreaterThan(first);
    expect(second).toBeGreaterThan(other);
  });

  it("grows again when a row is deleted and made anew", async () => {
    const before = await versionOf(B.client, M);
    await B.client.from("user_list_prefs").delete().eq("list_id", M);
    await B.client.from("user_list_prefs").insert({ ...row, list_id: M });
    expect(await versionOf(B.client, M)).toBeGreaterThan(before);
  });

  it("can't be set by a client", async () => {
    const res = await B.client.from("user_list_prefs").update({ version: 1 }).eq("list_id", M).select("version");
    expect(res.error).not.toBeNull(); // no update grant on the column
  });
});

describe("a non-member (C)", () => {
  it("can't add, edit, file, answer or delete anything in the list", async () => {
    expect((await quickAdd(C.client, L, newId(), "Sneaky rig", 1)).error).not.toBeNull();
    expect((await fileUnder(C.client, rigId, groupTwo, L)).error).not.toBeNull();
    expect(
      (await C.client.from("rig_criteria").upsert({ rig_id: rigId, criterion_id: criterion, result: "no" }, { onConflict: "rig_id,criterion_id" })).error,
    ).not.toBeNull();
    expect((await C.client.from("groups").insert({ list_id: L, name: "Sneaky" })).error).not.toBeNull();
    // Updates and deletes outside RLS match no rows rather than erroring.
    await C.client.from("rigs").update({ status: "Pass" }).eq("id", rigId);
    await C.client.from("lists").update({ name: "Hijacked" }).eq("id", L);
    await C.client.from("groups").delete().eq("id", groupTop);
    await C.client.from("rigs").delete().eq("id", rigId);

    const rig = (await admin.from("rigs").select("status").eq("id", rigId).single()).data;
    expect(rig).toEqual({ status: "Favorite" });
    expect((await admin.from("lists").select("name").eq("id", L).single()).data).toEqual({ name: "Renamed" });
    expect((await admin.from("groups").select("id").eq("list_id", L)).data).toHaveLength(2);
    expect((await admin.from("rig_criteria").select("result").eq("rig_id", rigId)).data).toEqual([{ result: "yes" }]);
  });
});

describe("deleting (member)", () => {
  it("deleting a group moves its rigs to Everything else, deleting a criterion drops its answers", async () => {
    expect((await B.client.from("groups").delete().eq("id", groupTop)).error).toBeNull();
    expect((await admin.from("rig_groups").select("*").eq("rig_id", rigId)).data).toEqual([]);
    expect((await admin.from("rigs").select("id").eq("id", rigId)).data).toHaveLength(1);

    expect((await A.client.from("list_criteria").delete().eq("id", criterion)).error).toBeNull();
    expect((await admin.from("rig_criteria").select("*").eq("rig_id", rigId)).data).toEqual([]);
  });

  it("any member can delete a rig, and it takes its rows with it", async () => {
    expect((await B.client.from("rigs").delete().eq("id", rigId)).error).toBeNull();
    expect((await admin.from("rigs").select("id").eq("id", rigId)).data).toEqual([]);
    expect((await admin.from("rig_notes").select("id").eq("rig_id", rigId)).data).toEqual([]);
    expect((await admin.from("rig_field_meta").select("rig_id").eq("rig_id", rigId)).data).toEqual([]);
  });
});
