// Required test (SPEC "Access"): user B cannot read or write user A's list
// until B accepts an invite, and can afterwards. Runs against the live project.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  admin,
  anonClient,
  cleanup,
  createFixtureInvite,
  createFixtureList,
  createSignedInUser,
} from "./helpers";
import { listPath, resolveCurrentList } from "@/lib/lists";

type User = { id: string; email: string; client: SupabaseClient };

let A: User;
let B: User;
let fixtureListId: string;
let fixtureCriterionId: string;
let fixtureGroupId: string;
let listA: string;
let rigA: string;
let groupA: string;
let criterionA: string;
let noteA: string;
let inviteToken: string;
const userIds: string[] = [];
const listIds: string[] = [];

/** Rows of `table` in list A as seen by `client` (RLS applied). */
async function visible(client: SupabaseClient, table: string, column = "list_id", value = listA) {
  const { data, error } = await client.from(table).select("*").eq(column, value);
  expect(error, `${table} select error`).toBeNull();
  return data ?? [];
}

beforeAll(async () => {
  // A throwaway list (not A's or B's) whose invite token lets the test users
  // past the sign-up hook, plus a criterion and group for cross-list checks.
  fixtureListId = await createFixtureList("RLS test fixture");
  listIds.push(fixtureListId);
  const fixtureToken = await createFixtureInvite(fixtureListId);
  const crit = await admin
    .from("list_criteria")
    .insert({ list_id: fixtureListId, name: "Fixture criterion", kind: "must" })
    .select("id")
    .single();
  fixtureCriterionId = crit.data!.id;
  const grp = await admin
    .from("groups")
    .insert({ list_id: fixtureListId, name: "Fixture group" })
    .select("id")
    .single();
  fixtureGroupId = grp.data!.id;

  A = await createSignedInUser("a", fixtureToken);
  userIds.push(A.id);
  B = await createSignedInUser("b", fixtureToken);
  userIds.push(B.id);
});

afterAll(async () => {
  await cleanup(userIds, listIds);
});

describe("anonymous visitors", () => {
  it("cannot read any list data", async () => {
    const anon = anonClient();
    for (const table of ["lists", "rigs", "list_members", "list_invites", "profiles"]) {
      const { data } = await anon.from(table).select("*").limit(1);
      expect(data ?? [], table).toHaveLength(0);
    }
  });
});

describe("user A sets up a list", () => {
  it("bootstraps 'Our rigs' with A as owner, idempotently", async () => {
    const first = await A.client.rpc("bootstrap_list");
    expect(first.error).toBeNull();
    listA = first.data as string;
    listIds.push(listA);

    const again = await A.client.rpc("bootstrap_list");
    expect(again.data).toBe(listA);

    const { data: list } = await A.client.from("lists").select("name").eq("id", listA).single();
    expect(list?.name).toBe("Our rigs");
    const members = await visible(A.client, "list_members");
    expect(members).toEqual([expect.objectContaining({ user_id: A.id, role: "owner" })]);
  });

  it("adds a group, criterion, rig, rig criterion, note and loan prefs", async () => {
    const g = await A.client.from("groups").insert({ list_id: listA, name: "Top list" }).select("id").single();
    expect(g.error).toBeNull();
    groupA = g.data!.id;

    const c = await A.client
      .from("list_criteria")
      .insert({ list_id: listA, name: "Second bedroom", kind: "must" })
      .select("id")
      .single();
    expect(c.error).toBeNull();
    criterionA = c.data!.id;

    const r = await A.client
      .from("rigs")
      .insert({ list_id: listA, name_raw: "2026 Test Rig 100" })
      .select("id")
      .single();
    expect(r.error).toBeNull();
    rigA = r.data!.id;

    expect((await A.client.from("rig_groups").insert({ rig_id: rigA, group_id: groupA, list_id: listA })).error).toBeNull();
    expect(
      (await A.client.from("rig_criteria").insert({ rig_id: rigA, criterion_id: criterionA, result: "yes" })).error,
    ).toBeNull();

    const n = await A.client.from("rig_notes").insert({ rig_id: rigA, body: "A's note" }).select("id").single();
    expect(n.error).toBeNull();
    noteA = n.data!.id;

    const p = await A.client
      .from("user_list_prefs")
      .insert({ list_id: listA, down: 30000, apr: 8.5, term_years: 10, payoff_years: 5 });
    expect(p.error).toBeNull();
  });

  it("creates an invite as owner", async () => {
    const inv = await A.client.from("list_invites").insert({ list_id: listA }).select("token").single();
    expect(inv.error).toBeNull();
    inviteToken = inv.data!.token;
    expect(inviteToken.length).toBeGreaterThanOrEqual(40);
  });
});

describe("before accepting the invite, user B", () => {
  it("cannot read anything in A's list", async () => {
    expect(await visible(B.client, "lists", "id")).toHaveLength(0);
    for (const table of ["list_members", "list_invites", "groups", "list_criteria", "rigs", "rig_groups", "user_list_prefs"]) {
      expect(await visible(B.client, table), table).toHaveLength(0);
    }
    for (const table of ["rig_notes", "rig_criteria", "rig_details", "rig_field_meta"]) {
      expect(await visible(B.client, table, "rig_id", rigA), table).toHaveLength(0);
    }
    expect(await visible(B.client, "profiles", "id", A.id)).toHaveLength(0);
  });

  it("cannot insert into A's list", async () => {
    const attempts = {
      rigs: B.client.from("rigs").insert({ list_id: listA, name_raw: "Intruder rig" }),
      groups: B.client.from("groups").insert({ list_id: listA, name: "Intruder group" }),
      list_criteria: B.client.from("list_criteria").insert({ list_id: listA, name: "x", kind: "nice" }),
      list_members: B.client.from("list_members").insert({ list_id: listA, user_id: B.id, role: "owner" }),
      list_invites: B.client.from("list_invites").insert({ list_id: listA }),
      rig_notes: B.client.from("rig_notes").insert({ rig_id: rigA, body: "intruder" }),
      rig_details: B.client.from("rig_details").insert({ rig_id: rigA, section: "x", label: "x" }),
      user_list_prefs: B.client
        .from("user_list_prefs")
        .insert({ list_id: listA, down: 0, apr: 0, term_years: 10 }),
    };
    for (const [table, attempt] of Object.entries(attempts)) {
      const { error } = await attempt;
      expect(error, table).not.toBeNull();
    }
  });

  it("cannot update or delete A's rows (0 rows affected, data unchanged)", async () => {
    const upd = await B.client.from("rigs").update({ name_raw: "hacked" }).eq("id", rigA).select();
    expect(upd.data ?? []).toHaveLength(0);
    const ren = await B.client.from("lists").update({ name: "hacked" }).eq("id", listA).select();
    expect(ren.data ?? []).toHaveLength(0);
    const del = await B.client.from("rigs").delete().eq("id", rigA).select();
    expect(del.data ?? []).toHaveLength(0);
    const delGroup = await B.client.from("groups").delete().eq("id", groupA).select();
    expect(delGroup.data ?? []).toHaveLength(0);

    const { data: rig } = await admin.from("rigs").select("name_raw").eq("id", rigA).single();
    expect(rig?.name_raw).toBe("2026 Test Rig 100");
    const { data: list } = await admin.from("lists").select("name").eq("id", listA).single();
    expect(list?.name).toBe("Our rigs");
    const { count } = await admin.from("groups").select("*", { count: "exact", head: true }).eq("id", groupA);
    expect(count).toBe(1);
  });

  it("cannot join with a bad, revoked or expired token", async () => {
    const revoked = await createFixtureInvite(listA, { revoked: true });
    const expired = await createFixtureInvite(listA, { expired: true });
    for (const token of ["not-a-real-token", revoked, expired]) {
      const { error } = await B.client.rpc("accept_invite", { p_token: token });
      expect(error, token).not.toBeNull();
    }
    expect(await visible(B.client, "lists", "id")).toHaveLength(0);
  });
});

describe("after accepting the invite, user B", () => {
  it("joins A's list as editor", async () => {
    const { data, error } = await B.client.rpc("accept_invite", { p_token: inviteToken });
    expect(error).toBeNull();
    expect(data).toBe(listA);
    const members = await visible(B.client, "list_members");
    expect(members).toHaveLength(2);
    expect(members).toContainEqual(expect.objectContaining({ user_id: B.id, role: "editor" }));
  });

  it("can read the shared list", async () => {
    expect(await visible(B.client, "lists", "id")).toHaveLength(1);
    expect(await visible(B.client, "rigs")).toHaveLength(1);
    expect(await visible(B.client, "groups")).toHaveLength(1);
    expect(await visible(B.client, "list_criteria")).toHaveLength(1);
    expect(await visible(B.client, "rig_groups")).toHaveLength(1);
    expect(await visible(B.client, "rig_criteria", "rig_id", rigA)).toHaveLength(1);
    expect(await visible(B.client, "rig_notes", "rig_id", rigA)).toHaveLength(1);
    expect(await visible(B.client, "profiles", "id", A.id)).toHaveLength(1);
  });

  it("can write shared content: rigs, groups, criteria, notes, prefs", async () => {
    const r = await B.client.from("rigs").insert({ list_id: listA, name_raw: "2025 B's Rig 200" }).select("id").single();
    expect(r.error).toBeNull();
    const upd = await B.client.from("rigs").update({ status: "Seen" }).eq("id", rigA).select();
    expect(upd.data).toHaveLength(1);
    expect((await B.client.from("groups").insert({ list_id: listA, name: "Two bedrooms" })).error).toBeNull();
    expect((await B.client.from("lists").update({ context: "Test context" }).eq("id", listA).select()).data).toHaveLength(1);
    expect((await B.client.from("rig_notes").insert({ rig_id: rigA, body: "B's note" })).error).toBeNull();
    expect(
      (await B.client.from("user_list_prefs").insert({ list_id: listA, down: 10000, apr: 7, term_years: 15 })).error,
    ).toBeNull();
    // Members may delete rigs (the UI asks for confirmation).
    const del = await B.client.from("rigs").delete().eq("id", r.data!.id).select();
    expect(del.data).toHaveLength(1);
  });

  it("still cannot touch invites, members, A's note or A's prefs", async () => {
    expect(await visible(B.client, "list_invites")).toHaveLength(0);
    expect((await B.client.from("list_invites").insert({ list_id: listA })).error).not.toBeNull();

    const promote = await B.client.from("list_members").update({ role: "owner" }).eq("list_id", listA).select();
    expect(promote.data ?? []).toHaveLength(0);
    const kick = await B.client.from("list_members").delete().eq("list_id", listA).eq("user_id", A.id).select();
    expect(kick.data ?? []).toHaveLength(0);

    const editNote = await B.client.from("rig_notes").update({ body: "edited by B" }).eq("id", noteA).select();
    expect(editNote.data ?? []).toHaveLength(0);
    const delNote = await B.client.from("rig_notes").delete().eq("id", noteA).select();
    expect(delNote.data ?? []).toHaveLength(0);
    const { data: note } = await admin.from("rig_notes").select("body").eq("id", noteA).single();
    expect(note?.body).toBe("A's note");

    const prefs = await visible(B.client, "user_list_prefs");
    expect(prefs.map((p) => p.user_id)).toEqual([B.id]);
    const aSees = await visible(A.client, "user_list_prefs");
    expect(aSees.map((p) => p.user_id)).toEqual([A.id]);
  });

  it("cannot file rigs or criteria results across lists", async () => {
    const crossGroup = await B.client
      .from("rig_groups")
      .update({ group_id: fixtureGroupId })
      .eq("rig_id", rigA)
      .select();
    expect(crossGroup.error ?? (crossGroup.data?.length === 0 ? "blocked" : null)).not.toBeNull();
    const crossCriterion = await B.client
      .from("rig_criteria")
      .insert({ rig_id: rigA, criterion_id: fixtureCriterionId, result: "no" });
    expect(crossCriterion.error).not.toBeNull();
  });

  it("cannot rewrite a rig's list or creator, or move details between rigs", async () => {
    const { data: bRig } = await B.client
      .from("rigs")
      .insert({ list_id: listA, name_raw: "2024 Column Test 300" })
      .select("id")
      .single();
    const { data: otherRig } = await admin
      .from("rigs")
      .insert({ list_id: fixtureListId, name_raw: "Fixture rig" })
      .select("id")
      .single();

    const forgeCreator = await B.client.from("rigs").update({ created_by: A.id }).eq("id", bRig!.id);
    expect(forgeCreator.error?.message).toMatch(/permission denied/i);
    const moveList = await B.client.from("rigs").update({ list_id: fixtureListId }).eq("id", bRig!.id);
    expect(moveList.error?.message).toMatch(/permission denied/i);
    const changeId = await B.client.from("rigs").update({ id: otherRig!.id }).eq("id", bRig!.id);
    expect(changeId.error?.message).toMatch(/permission denied/i);

    const { data: detail } = await B.client
      .from("rig_details")
      .insert({ rig_id: rigA, section: "Full specs", label: "Beds", value: "2" })
      .select("id")
      .single();
    const moveDetail = await B.client.from("rig_details").update({ rig_id: bRig!.id }).eq("id", detail!.id);
    expect(moveDetail.error?.message).toMatch(/permission denied/i);

    const { data: after } = await admin.from("rigs").select("list_id, created_by").eq("id", bRig!.id).single();
    expect(after).toEqual({ list_id: listA, created_by: B.id });
    // Ordinary edits still work.
    const edit = await B.client.from("rigs").update({ price: 64995, status: "Favorite" }).eq("id", bRig!.id).select();
    expect(edit.data).toHaveLength(1);
  });

  it("can still upsert their own note and loan prefs, but not onto someone else", async () => {
    const note = await B.client
      .from("rig_notes")
      .upsert({ rig_id: rigA, author_id: B.id, body: "B's note, edited" }, { onConflict: "rig_id,author_id" })
      .select("body");
    expect(note.error).toBeNull();
    expect(note.data).toEqual([{ body: "B's note, edited" }]);

    const prefs = await B.client
      .from("user_list_prefs")
      .upsert({ user_id: B.id, list_id: listA, down: 20000, apr: 6.9, term_years: 12 }, { onConflict: "user_id,list_id" })
      .select("down");
    expect(prefs.error).toBeNull();
    expect(prefs.data).toEqual([{ down: 20000 }]);

    // Key columns are updatable for upserts, but RLS pins them to B.
    const steal = await B.client
      .from("rig_notes")
      .upsert({ rig_id: rigA, author_id: A.id, body: "overwritten by B" }, { onConflict: "rig_id,author_id" });
    expect(steal.error).not.toBeNull();
    const { data: aNote } = await admin.from("rig_notes").select("body").eq("id", noteA).single();
    expect(aNote?.body).toBe("A's note");
  });

  it("cannot credit someone else with a measurement", async () => {
    // Insert claiming A took it: stored as B (the signed-in user).
    const { data: m, error } = await B.client
      .from("rig_measurements")
      .insert({ rig_id: rigA, area: "Bunk room", dimension: "width", value_in: 77, source: "tape", origin: "user", verified: true, taken_by: A.id })
      .select("id, taken_by")
      .single();
    expect(error).toBeNull();
    expect(m!.taken_by).toBe(B.id);

    // Rewriting taken_by later is ignored; other edits still apply.
    const upd = await B.client
      .from("rig_measurements")
      .update({ taken_by: A.id, value_in: 78 })
      .eq("id", m!.id)
      .select("taken_by, value_in");
    expect(upd.data).toEqual([{ taken_by: B.id, value_in: 78 }]);
    // Same for A editing B's measurement: it stays B's.
    const byA = await A.client.from("rig_measurements").update({ note: "rechecked" }).eq("id", m!.id).select("taken_by");
    expect(byA.data).toEqual([{ taken_by: B.id }]);
  });

  it("cannot credit someone else with verifying a value", async () => {
    // Verify while claiming A did it: stored as B.
    const ins = await B.client
      .from("rig_field_meta")
      .insert({ rig_id: rigA, field: "price", origin: "ai", verified: true, verified_by: A.id })
      .select("verified_by")
      .single();
    expect(ins.error).toBeNull();
    expect(ins.data!.verified_by).toBe(B.id);

    // While it stays verified, nobody can rewrite who verified it…
    const forge = await A.client
      .from("rig_field_meta")
      .update({ verified_by: A.id, source_url: "https://example.com/spec" })
      .eq("rig_id", rigA)
      .eq("field", "price")
      .select("verified_by, source_url");
    expect(forge.data).toEqual([{ verified_by: B.id, source_url: "https://example.com/spec" }]);
    // …including through an upsert.
    const upsert = await A.client
      .from("rig_field_meta")
      .upsert({ rig_id: rigA, field: "price", origin: "ai", verified: true, verified_by: A.id }, { onConflict: "rig_id,field" })
      .select("verified_by");
    expect(upsert.data).toEqual([{ verified_by: B.id }]);

    // Unverifying clears it; re-verifying credits whoever does it.
    const unverify = await A.client
      .from("rig_field_meta")
      .update({ verified: false })
      .eq("rig_id", rigA)
      .eq("field", "price")
      .select("verified_by");
    expect(unverify.data).toEqual([{ verified_by: null }]);
    const reverify = await A.client
      .from("rig_field_meta")
      .update({ verified: true, verified_by: B.id })
      .eq("rig_id", rigA)
      .eq("field", "price")
      .select("verified_by");
    expect(reverify.data).toEqual([{ verified_by: A.id }]);
  });

  it("server jobs (secret key) can still set attribution explicitly", async () => {
    const { data, error } = await admin
      .from("rig_measurements")
      .insert({ rig_id: rigA, area: "Loft", dimension: "headroom", value_in: 34, source: "tape", origin: "user", verified: true, taken_by: A.id })
      .select("taken_by")
      .single();
    expect(error).toBeNull();
    expect(data!.taken_by).toBe(A.id);
  });

  it("A, the owner, can see invites and cannot remove themselves", async () => {
    expect((await visible(A.client, "list_invites")).length).toBeGreaterThanOrEqual(1);
    const self = await A.client.from("list_members").delete().eq("list_id", listA).eq("user_id", A.id).select();
    expect(self.data ?? []).toHaveLength(0);
  });
});

describe("an existing user who accepts an invite", () => {
  it("lands on the list they just joined, and keeps their own", async () => {
    // A already owns listA. Invite A to the fixture list.
    const token = await createFixtureInvite(fixtureListId);
    const { data: joined, error } = await A.client.rpc("accept_invite", { p_token: token });
    expect(error).toBeNull();
    expect(joined).toBe(fixtureListId);

    // The confirm route and the Join button redirect to listPath(joined)…
    expect(listPath(joined as string)).toBe(`/?list=${fixtureListId}`);
    // …and the home page shows that list, not A's older one.
    expect((await resolveCurrentList(A.client, joined as string)).id).toBe(fixtureListId);

    // Without a request (or with one A can't see), A still gets their own list.
    expect((await resolveCurrentList(A.client)).id).toBe(listA);
    expect((await resolveCurrentList(A.client, "00000000-0000-4000-8000-000000000000")).id).toBe(listA);
    expect((await resolveCurrentList(A.client, "not-a-uuid")).id).toBe(listA);

    // Accepting didn't downgrade A's ownership of listA.
    const { data: own } = await A.client
      .from("list_members")
      .select("role")
      .eq("list_id", listA)
      .eq("user_id", A.id)
      .single();
    expect(own?.role).toBe("owner");
  });

  it("can't use ?list= to open a list they aren't in", async () => {
    const { data: strangerList } = await admin.from("lists").insert({ name: "Not B's list" }).select("id").single();
    listIds.push(strangerList!.id);
    const current = await resolveCurrentList(B.client, strangerList!.id);
    expect(current.id).toBe(listA);
  });
});
