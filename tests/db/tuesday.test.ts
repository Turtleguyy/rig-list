// Tuesday slice: criterion revisions, re-check and highlights functions, and
// the rig_highlights table, against the live project. A owns list L; C is
// signed in with a list of their own but isn't a member of L. No Claude calls:
// the functions get hand-made payloads.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, cleanup, createFixtureInvite, createFixtureList, createSignedInUser } from "./helpers";
import { newId } from "@/lib/uuid";

type User = { id: string; email: string; client: SupabaseClient };

let A: User;
let C: User;
let L: string;
let M: string;
const userIds: string[] = [];
const listIds: string[] = [];

async function addRig(name: string, list = L, extra: Record<string, unknown> = {}) {
  const id = newId();
  const res = await admin.from("rigs").insert({ id, list_id: list, name_raw: name, research_status: "done", ...extra });
  expect(res.error).toBeNull();
  return id;
}

async function addCriterion(name: string, kind = "must") {
  const res = await A.client.from("list_criteria").insert({ list_id: L, name, kind }).select("id, revision").single();
  expect(res.error).toBeNull();
  return res.data!.id as string;
}

async function revision(criterion: string) {
  return (await admin.from("list_criteria").select("revision").eq("id", criterion).single()).data!.revision as number;
}

async function claimRecheck(rigIds: string[], limit = 400, list = L) {
  const res = await admin.rpc("claim_recheck", { p_list_id: list, p_rig_ids: rigIds, p_daily_limit: limit });
  expect(res.error).toBeNull();
  return res.data as { ok: boolean; started_at: string; claimed: { rig_id: string; run_id: string }[]; over_budget: number };
}

async function addNote(rig: string, body: string, client: SupabaseClient = A.client) {
  const res = await client.from("rig_notes").insert({ rig_id: rig, body }).select("id").single();
  expect(res.error).toBeNull();
  return res.data!.id as string;
}

beforeAll(async () => {
  const fixture = await createFixtureList("Tuesday fixture");
  listIds.push(fixture);
  const token = await createFixtureInvite(fixture);
  A = await createSignedInUser("tua", token);
  C = await createSignedInUser("tuc", token);
  userIds.push(A.id, C.id);
  L = (await A.client.rpc("bootstrap_list")).data as string;
  M = (await C.client.rpc("bootstrap_list")).data as string;
  listIds.push(L, M);
});

afterAll(async () => {
  await cleanup(userIds, listIds);
});

describe("access", () => {
  it("members can't call the new functions or set re-check state", async () => {
    const rig = await addRig("2026 Access");
    const now = new Date().toISOString();
    for (const [fn, args] of [
      ["claim_recheck", { p_list_id: L, p_rig_ids: [rig], p_daily_limit: 400 }],
      ["apply_recheck", { p_rig_id: rig, p_started_at: now, p_payload: {} }],
      ["fail_recheck", { p_rig_id: rig, p_started_at: now, p_error: "x" }],
      ["apply_highlights", { p_note_id: newId(), p_body: "", p_texts: [] }],
    ] as const) {
      expect((await A.client.rpc(fn, args)).error, fn).not.toBeNull();
    }
    const set = await A.client.from("rigs").update({ recheck_status: "running" }).eq("id", rig);
    expect(set.error?.message).toMatch(/permission denied/);
  });
});

describe("criterion revisions", () => {
  it("bump when the wording or kind changes, not otherwise; a member can't set one", async () => {
    const crit = await addCriterion("Office");
    expect(await revision(crit)).toBe(1);
    await A.client.from("list_criteria").update({ position: 5 }).eq("id", crit);
    expect(await revision(crit)).toBe(1);
    await A.client.from("list_criteria").update({ description: "Door that closes" }).eq("id", crit);
    expect(await revision(crit)).toBe(2);
    await A.client.from("list_criteria").update({ kind: "nice" }).eq("id", crit);
    expect(await revision(crit)).toBe(3);
    await A.client.from("list_criteria").update({ name: "Office", revision: 1 }).eq("id", crit);
    expect(await revision(crit)).toBe(3);
  });

  it("each answer is stamped with the revision it answered", async () => {
    const crit = await addCriterion("Bunks");
    const rig = await addRig("2026 Stamp");
    await A.client.from("rig_criteria").upsert({ rig_id: rig, criterion_id: crit, result: "yes", origin: "user", verified: true });
    const read = async () =>
      (await admin.from("rig_criteria").select("criterion_revision").eq("rig_id", rig).eq("criterion_id", crit).single()).data!
        .criterion_revision;
    expect(await read()).toBe(1);
    await A.client.from("list_criteria").update({ name: "Bunks for two" }).eq("id", crit);
    expect(await read()).toBe(1); // the answer predates the change
    await A.client.from("rig_criteria").update({ result: "no" }).eq("rig_id", rig).eq("criterion_id", crit);
    expect(await read()).toBe(2);
  });
});

describe("claim_recheck", () => {
  it("claims the rigs, skips busy ones, and meters one run each", async () => {
    const a = await addRig("2026 Claim A");
    const b = await addRig("2026 Claim B");
    const researching = await addRig("2026 Claim C", L, { research_status: "running", research_started_at: new Date().toISOString() });
    const other = await addRig("2026 Not in L", M);
    const first = await claimRecheck([a, b, researching, other]);
    expect(first.claimed.map((c) => c.rig_id).sort()).toEqual([a, b].sort());
    expect(first.over_budget).toBe(0);
    expect((await claimRecheck([a])).claimed).toEqual([]); // already running

    const rows = (await admin.from("rigs").select("id, recheck_status, recheck_started_at").in("id", [a, b, other])).data!;
    expect(rows.find((r) => r.id === other)!.recheck_status).toBeNull();
    expect(Date.parse(rows.find((r) => r.id === a)!.recheck_started_at)).toBe(Date.parse(first.started_at));
    const runs = (await admin.from("research_runs").select("kind").in("rig_id", [a, b])).data!;
    expect(runs).toEqual([{ kind: "recheck" }, { kind: "recheck" }]);
  });

  it("claims only as many as the budget allows and says how many it left out", async () => {
    const rigs = [await addRig("2026 Budget A"), await addRig("2026 Budget B"), await addRig("2026 Budget C")];
    const used = (await admin.from("research_runs").select("id").eq("list_id", L).eq("kind", "recheck")).data!.length;
    const res = await claimRecheck(rigs, used + 1);
    expect(res.claimed).toHaveLength(1);
    expect(res.over_budget).toBe(2);
  });

  it("re-checks don't use up research's budget", async () => {
    const rig = await addRig("2026 Research after", L, { research_status: "pending" });
    const res = await admin.rpc("claim_research", { p_rig_id: rig, p_daily_limit: 1 });
    expect(res.data).toMatchObject({ ok: true });
  });

  it("research waits while the rig is being re-checked", async () => {
    const rig = await addRig("2026 Research waits", L, { research_status: "pending" });
    await claimRecheck([rig]);
    const res = await admin.rpc("claim_research", { p_rig_id: rig, p_daily_limit: 1000 });
    expect(res.data).toMatchObject({ ok: false, reason: "rechecking" });
  });

  it("times out a stuck re-check, then claims it again", async () => {
    const rig = await addRig("2026 Stuck", L, {
      recheck_status: "running",
      recheck_started_at: new Date(Date.now() - 7 * 60_000).toISOString(),
    });
    expect((await claimRecheck([rig])).claimed).toHaveLength(1);
  });
});

describe("apply_recheck", () => {
  it("writes AI answers, verdict and tone, but never ours", async () => {
    const mine = await addCriterion("Mine");
    const theirs = await addCriterion("Theirs");
    const rig = await addRig("2026 Apply", L, { verdict: "Our words", tone: "maybe" });
    await A.client.from("rig_criteria").upsert({ rig_id: rig, criterion_id: mine, result: "no", note: "We looked", origin: "user", verified: true });
    await A.client.from("rig_field_meta").upsert({ rig_id: rig, field: "verdict", origin: "user", verified: true }, { onConflict: "rig_id,field" });
    const c = await claimRecheck([rig]);

    const res = await admin.rpc("apply_recheck", {
      p_rig_id: rig,
      p_started_at: c.started_at,
      p_payload: {
        criteria: [
          { criterion_id: mine, revision: 1, result: "yes", note: "AI says yes" },
          { criterion_id: theirs, revision: 1, result: "partial", note: "6′5″ wide by tape" },
        ],
        verdict: "AI verdict",
        tone: "win",
      },
    });
    expect(res.error).toBeNull();
    expect(res.data.ok).toBe(true);

    const answers = (await admin.from("rig_criteria").select("criterion_id, result, note, origin").eq("rig_id", rig)).data!;
    expect(answers.find((a) => a.criterion_id === mine)).toMatchObject({ result: "no", note: "We looked", origin: "user" });
    expect(answers.find((a) => a.criterion_id === theirs)).toMatchObject({ result: "partial", note: "6′5″ wide by tape", origin: "ai" });
    const row = (await admin.from("rigs").select("verdict, tone, recheck_status").eq("id", rig).single()).data!;
    expect(row).toEqual({ verdict: "Our words", tone: "win", recheck_status: null });
  });

  it("drops an answer whose criterion changed during the run", async () => {
    const crit = await addCriterion("Changing");
    const rig = await addRig("2026 Race");
    const c = await claimRecheck([rig]);
    await A.client.from("list_criteria").update({ name: "Changed" }).eq("id", crit);
    await admin.rpc("apply_recheck", {
      p_rig_id: rig,
      p_started_at: c.started_at,
      p_payload: { criteria: [{ criterion_id: crit, revision: 1, result: "yes", note: "" }], verdict: "v", tone: "win" },
    });
    expect((await admin.from("rig_criteria").select("criterion_id").eq("rig_id", rig)).data).toEqual([]);
  });

  it("a superseded run writes nothing; fail_recheck marks only its own run", async () => {
    const crit = await addCriterion("Superseded");
    const rig = await addRig("2026 Superseded");
    const c = await claimRecheck([rig]);
    const old = new Date(Date.parse(c.started_at) - 1000).toISOString();
    const res = await admin.rpc("apply_recheck", {
      p_rig_id: rig,
      p_started_at: old,
      p_payload: { criteria: [{ criterion_id: crit, revision: 1, result: "yes", note: "" }], verdict: "v", tone: "win" },
    });
    expect(res.data).toMatchObject({ ok: false, reason: "superseded" });
    expect((await admin.rpc("fail_recheck", { p_rig_id: rig, p_started_at: old, p_error: "x" })).data).toBe(false);
    expect((await admin.rpc("fail_recheck", { p_rig_id: rig, p_started_at: c.started_at, p_error: "Busy" })).data).toBe(true);
    const row = (await admin.from("rigs").select("recheck_status, recheck_error").eq("id", rig).single()).data!;
    expect(row).toEqual({ recheck_status: "failed", recheck_error: "Busy" });
  });
});

describe("highlights", () => {
  it("apply_highlights replaces unpinned ones, keeps pinned and dismissed, and never repeats them", async () => {
    const rig = await addRig("2026 Highlights");
    const note = await addNote(rig, "Steep stairs. Soft spot by the door.");
    const apply = (body: string, texts: string[]) =>
      admin.rpc("apply_highlights", { p_note_id: note, p_body: body, p_texts: texts });

    expect((await apply("stale body", ["x"])).data).toMatchObject({ ok: false, reason: "changed" });
    expect((await apply("Steep stairs. Soft spot by the door.", ["Steep stairs", "Soft spot by the door", "Old"])).data).toMatchObject({ ok: true });

    const rows = async () => (await admin.from("rig_highlights").select("id, text, pinned, dismissed").eq("note_id", note).order("text")).data!;
    const first = await rows();
    expect(first.map((h) => h.text)).toEqual(["Old", "Soft spot by the door", "Steep stairs"]);
    await A.client.from("rig_highlights").update({ pinned: true }).eq("id", first.find((h) => h.text === "Steep stairs")!.id);
    await A.client.from("rig_highlights").update({ dismissed: true }).eq("id", first.find((h) => h.text === "Soft spot by the door")!.id);

    await A.client.from("rig_notes").update({ body: "New body" }).eq("id", note);
    await apply("New body", ["steep  STAIRS", "soft spot by the door", "New fact"]);
    expect((await rows()).map((h) => [h.text, h.pinned, h.dismissed])).toEqual([
      ["New fact", false, false],
      ["Soft spot by the door", false, true],
      ["Steep stairs", true, false],
    ]);
    expect((await admin.from("rig_notes").select("highlighted_body").eq("id", note).single()).data!.highlighted_body).toBe("New body");
  });

  it("members see them and can only pin or dismiss; non-members see nothing", async () => {
    const rig = await addRig("2026 Highlight RLS");
    const note = await addNote(rig, "Body");
    await admin.rpc("apply_highlights", { p_note_id: note, p_body: "Body", p_texts: ["Fact"] });
    const h = (await A.client.from("rig_highlights").select("id, text").eq("note_id", note).single()).data!;
    expect(h.text).toBe("Fact");

    expect((await A.client.from("rig_highlights").update({ text: "Edited" }).eq("id", h.id)).error?.message).toMatch(/permission denied/);
    expect((await A.client.from("rig_highlights").insert({ rig_id: rig, note_id: note, text: "Mine" })).error).not.toBeNull();
    expect((await A.client.from("rig_highlights").delete().eq("id", h.id)).error?.message ?? "").toMatch(/permission denied|^$/);
    expect((await admin.from("rig_highlights").select("id").eq("id", h.id)).data).toHaveLength(1);

    expect((await C.client.from("rig_highlights").select("id").eq("id", h.id)).data).toEqual([]);
    await C.client.from("rig_highlights").update({ dismissed: true }).eq("id", h.id);
    expect((await admin.from("rig_highlights").select("dismissed").eq("id", h.id).single()).data!.dismissed).toBe(false);
  });

  it("go away with their note", async () => {
    const rig = await addRig("2026 Highlight cascade");
    const note = await addNote(rig, "Body");
    await admin.rpc("apply_highlights", { p_note_id: note, p_body: "Body", p_texts: ["Fact"] });
    await A.client.from("rig_notes").delete().eq("id", note);
    expect((await admin.from("rig_highlights").select("id").eq("note_id", note)).data).toEqual([]);
  });
});
