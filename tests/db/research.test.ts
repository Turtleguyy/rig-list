// Slice 5: the research functions, against the live project. A owns list L
// (with a criterion); C is signed in but not a member. No Claude calls here:
// apply_research gets a hand-made payload.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, cleanup, createFixtureInvite, createFixtureList, createSignedInUser } from "./helpers";
import { loadListData } from "@/lib/list-data";
import { newId } from "@/lib/uuid";
import { editWrites, userFieldMeta } from "@/lib/rig-edit";
import { saveDetailLine } from "@/lib/detail-save";
import { confirmCriterionWrite, confirmFieldWrites } from "@/lib/confirm";
import { storePhoto } from "@/lib/research/photo";
import { removeRigPhoto } from "@/lib/photo-remove";
import type { Rig, RigCriterion } from "@/lib/rig-types";

type User = { id: string; email: string; client: SupabaseClient };

let A: User;
let C: User;
let L: string;
let criterion: string;
let otherCriterion: string; // in C's list
const userIds: string[] = [];
const listIds: string[] = [];

async function addRig(name: string, extra: Record<string, unknown> = {}) {
  const id = newId();
  const res = await A.client
    .from("rigs")
    .insert({ id, list_id: L, name_raw: name, research_status: "pending", ...extra });
  expect(res.error).toBeNull();
  return id;
}

async function claim(rigId: string, limit = 40) {
  const res = await admin.rpc("claim_research", { p_rig_id: rigId, p_daily_limit: limit });
  expect(res.error).toBeNull();
  return res.data as { ok: boolean; reason?: string; started_at?: string; run_id?: string };
}

beforeAll(async () => {
  const fixture = await createFixtureList("Research fixture");
  listIds.push(fixture);
  const token = await createFixtureInvite(fixture);
  A = await createSignedInUser("r5a", token);
  C = await createSignedInUser("r5c", token);
  userIds.push(A.id, C.id);
  L = (await A.client.rpc("bootstrap_list")).data as string;
  const M = (await C.client.rpc("bootstrap_list")).data as string;
  listIds.push(L, M);

  const c1 = await A.client.from("list_criteria").insert({ list_id: L, name: "Room", kind: "must" }).select("id").single();
  criterion = c1.data!.id;
  const c2 = await C.client.from("list_criteria").insert({ list_id: M, name: "Other", kind: "nice" }).select("id").single();
  otherCriterion = c2.data!.id;
});

afterAll(async () => {
  await cleanup(userIds, listIds);
});

describe("access", () => {
  it("members can't call the research functions or set research state themselves", async () => {
    const rig = await addRig("2026 Access Test");
    expect((await A.client.rpc("claim_research", { p_rig_id: rig, p_daily_limit: 40 })).error).not.toBeNull();
    expect(
      (await A.client.rpc("apply_research", { p_rig_id: rig, p_started_at: new Date().toISOString(), p_payload: {} })).error,
    ).not.toBeNull();
    expect(
      (await A.client.rpc("apply_research_part", { p_rig_id: rig, p_started_at: new Date().toISOString(), p_payload: {} })).error,
    ).not.toBeNull();
    const set = await A.client.from("rigs").update({ research_status: "done" }).eq("id", rig);
    expect(set.error?.message).toMatch(/permission denied/);
    const progress = await A.client.from("rigs").update({ research_progress: { at: 1 } }).eq("id", rig);
    expect(progress.error?.message).toMatch(/permission denied/);
  });

  it("a non-member can't see the rig (the route's access check)", async () => {
    const rig = await addRig("2026 Hidden");
    const seen = await C.client.from("rigs").select("id").eq("id", rig).maybeSingle();
    expect(seen.data).toBeNull();
  });
});

describe("claim_research", () => {
  it("claims once; a second claim while running is refused", async () => {
    const rig = await addRig("2026 Claim Test");
    const first = await claim(rig);
    expect(first.ok).toBe(true);
    expect(await claim(rig)).toMatchObject({ ok: false, reason: "running" });
    const row = (await admin.from("rigs").select("research_status, research_started_at").eq("id", rig).single()).data!;
    expect(row.research_status).toBe("running");
    expect(Date.parse(row.research_started_at)).toBe(Date.parse(first.started_at!));
    const runs = await admin.from("research_runs").select("id").eq("rig_id", rig);
    expect(runs.data).toHaveLength(1);
  });

  it("times out a run stuck for over 6 minutes, then claims it again", async () => {
    const rig = await addRig("2026 Stale Test");
    await admin
      .from("rigs")
      .update({ research_status: "running", research_started_at: new Date(Date.now() - 7 * 60_000).toISOString() })
      .eq("id", rig);
    // The list read already shows it as failed.
    const data = await loadListData(A.client, L);
    expect(data.rigs.find((r) => r.id === rig)).toMatchObject({ research_status: "failed", research_error: "Research timed out" });
    // And the route's claim marks it, then starts a fresh run.
    expect((await claim(rig)).ok).toBe(true);
  });

  it("refuses past the list's daily budget", async () => {
    const rig = await addRig("2026 Budget Test");
    const used = (await admin.from("research_runs").select("id").eq("list_id", L)).data!.length;
    expect(await claim(rig, used)).toMatchObject({ ok: false, reason: "budget" });
    const row = (await admin.from("rigs").select("research_status").eq("id", rig).single()).data!;
    expect(row.research_status).toBe("pending");
  });
});

describe("apply_research", () => {
  it("never overwrites what we entered, writes the rest as unverified AI values", async () => {
    // We typed the name and the price; A also wrote a Tanks line and answered the criterion.
    const rig = await addRig("2026 Apply Test", { price: 50000 });
    await A.client.from("rig_field_meta").upsert(
      ["name_raw", "price"].map((field) => ({ rig_id: rig, field, origin: "user", verified: true })),
      { onConflict: "rig_id,field" },
    );
    await A.client
      .from("rig_details")
      .insert({ rig_id: rig, section: "Full specs", label: "Tanks", value: "ours", origin: "user", verified: true });
    const c = await claim(rig);

    const payload = {
      fields: {
        price: { value: 139998, source_url: "https://dealer.example/1" },
        dry_weight_lb: { value: 19000, source_url: "https://maker.example/1" },
        truck_class: { value: "1-ton dually", source_url: "https://maker.example/1" },
        verdict: { value: "Solid.", source_url: null },
        tone: { value: "win", source_url: null },
        listing_urls: { value: ["https://dealer.example/1"], source_url: "https://dealer.example/1" },
        name_raw: { value: "hijacked", source_url: null }, // not a research field
      },
      criteria: [
        { criterion_id: criterion, result: "yes", note: "Bunk room w/ door", source_url: "https://maker.example/1" },
        { criterion_id: otherCriterion, result: "no", note: "wrong list", source_url: null },
      ],
      details: [
        { section: "Full specs", label: "Tanks", value: "AI tanks", source_url: "https://maker.example/1" },
        { section: "Full specs", label: "Power", value: "50 amp", source_url: "https://maker.example/1" },
      ],
    };
    const res = await admin.rpc("apply_research", { p_rig_id: rig, p_started_at: c.started_at, p_payload: payload });
    expect(res.error).toBeNull();
    expect(res.data.ok).toBe(true);

    const row = (await admin.from("rigs").select("*").eq("id", rig).single()).data!;
    expect(Number(row.price)).toBe(50000); // ours
    expect(row.name_raw).toBe("2026 Apply Test");
    expect(Number(row.dry_weight_lb)).toBe(19000);
    expect(row.truck_class).toBe("1-ton dually");
    expect(row.listing_urls).toEqual(["https://dealer.example/1"]);
    expect(row.research_status).toBe("done");
    expect(row.researched_at).not.toBeNull();

    const meta = (await admin.from("rig_field_meta").select("field, origin, verified, source_url").eq("rig_id", rig)).data!;
    const byField = Object.fromEntries(meta.map((m) => [m.field, m]));
    expect(byField.price).toMatchObject({ origin: "user", verified: true });
    expect(byField.dry_weight_lb).toMatchObject({ origin: "ai", verified: false, source_url: "https://maker.example/1" });

    const crit = (await admin.from("rig_criteria").select("criterion_id, result, origin").eq("rig_id", rig)).data!;
    expect(crit).toEqual([{ criterion_id: criterion, result: "yes", origin: "ai" }]);

    const details = (await admin.from("rig_details").select("label, value, origin").eq("rig_id", rig).order("position")).data!;
    expect(details).toEqual([
      { label: "Tanks", value: "ours", origin: "user" },
      { label: "Power", value: "50 amp", origin: "ai" },
    ]);
  });

  it("a re-run replaces earlier AI values but not ones we confirmed or edited", async () => {
    const rig = await addRig("2026 Rerun Test");
    const first = await claim(rig);
    const payload = (weight: number, tanks: string, result: string) => ({
      fields: { dry_weight_lb: { value: weight, source_url: "https://m.example" }, gvwr_lb: { value: 20000, source_url: "https://m.example" } },
      criteria: [{ criterion_id: criterion, result, note: "", source_url: null }],
      details: [{ section: "Full specs", label: "Tanks", value: tanks, source_url: null }],
    });
    await admin.rpc("apply_research", { p_rig_id: rig, p_started_at: first.started_at, p_payload: payload(15000, "old", "partial") });

    // We confirm the GVWR (Confirm makes it ours) and answer the criterion.
    await A.client.from("rig_field_meta").upsert({ rig_id: rig, field: "gvwr_lb", origin: "user", verified: true }, { onConflict: "rig_id,field" });
    await A.client
      .from("rig_criteria")
      .update({ origin: "user", verified: true, result: "no" })
      .eq("rig_id", rig)
      .eq("criterion_id", criterion);

    const second = await claim(rig);
    const again = { ...payload(19000, "new", "yes") };
    again.fields.gvwr_lb = { value: 99999, source_url: "https://m.example" };
    await admin.rpc("apply_research", { p_rig_id: rig, p_started_at: second.started_at, p_payload: again });

    const row = (await admin.from("rigs").select("dry_weight_lb, gvwr_lb").eq("id", rig).single()).data!;
    expect(Number(row.dry_weight_lb)).toBe(19000);
    expect(Number(row.gvwr_lb)).toBe(20000);
    const gvwr = (await admin.from("rig_field_meta").select("source_url, origin").eq("rig_id", rig).eq("field", "gvwr_lb").single()).data!;
    expect(gvwr).toEqual({ source_url: "https://m.example", origin: "user" });
    const crit = (await admin.from("rig_criteria").select("result").eq("rig_id", rig).single()).data!;
    expect(crit.result).toBe("no");
    const details = (await admin.from("rig_details").select("value").eq("rig_id", rig)).data!;
    expect(details).toEqual([{ value: "new" }]);
  });

  it("a superseded run (timed out and retried) writes nothing", async () => {
    const rig = await addRig("2026 Superseded Test");
    const old = await claim(rig);
    await admin
      .from("rigs")
      .update({ research_started_at: new Date(Date.now() - 7 * 60_000).toISOString() })
      .eq("id", rig);
    const fresh = await claim(rig);
    expect(fresh.ok).toBe(true);

    const late = await admin.rpc("apply_research", {
      p_rig_id: rig,
      p_started_at: old.started_at,
      p_payload: { fields: { master: { value: "late", source_url: "https://x.example" } } },
    });
    expect(late.data).toMatchObject({ ok: false, reason: "superseded" });
    expect((await admin.rpc("fail_research", { p_rig_id: rig, p_started_at: old.started_at, p_error: "x" })).data).toBe(false);
    const row = (await admin.from("rigs").select("master, research_status").eq("id", rig).single()).data!;
    expect(row).toEqual({ master: null, research_status: "running" });

    expect((await admin.rpc("fail_research", { p_rig_id: rig, p_started_at: fresh.started_at, p_error: "Boom" })).data).toBe(true);
    const failed = (await admin.from("rigs").select("research_status, research_error").eq("id", rig).single()).data!;
    expect(failed).toEqual({ research_status: "failed", research_error: "Boom" });
  });
});

describe("apply_research_part (research in parts)", () => {
  const part = (rig: string, startedAt: string | undefined, payload: Record<string, unknown>) =>
    admin.rpc("apply_research_part", { p_rig_id: rig, p_started_at: startedAt, p_payload: payload });

  it("each part lands while the run is still running, in any order, without undoing the others", async () => {
    const rig = await addRig("2026 Parts Test");
    const c = await claim(rig);

    // Listings first: price and the For sale lines.
    const listings = await part(rig, c.started_at, {
      fields: { price: { value: 66995, source_url: "https://dealer.example/1" } },
      sections: ["For sale"],
      details: [
        { section: "For sale", label: "Price", value: "$66,995 street", source_url: "https://dealer.example/1" },
        { section: "Full specs", label: "Tanks", value: "not this part's section", source_url: null },
      ],
    });
    expect(listings.error).toBeNull();
    expect(listings.data.ok).toBe(true);
    const row = (await admin.from("rigs").select("price, research_status").eq("id", rig).single()).data!;
    expect({ ...row, price: Number(row.price) }).toEqual({ price: 66995, research_status: "running" });

    // Then the specs: their own sections, and an answer.
    await part(rig, c.started_at, {
      fields: { dry_weight_lb: { value: 14995, source_url: "https://maker.example/1" } },
      criteria: [{ criterion_id: criterion, result: "yes", note: "Bunk room w/ door", source_url: "https://maker.example/1" }],
      sections: ["Full specs", "Truck & payload", "A/C"],
      details: [{ section: "Full specs", label: "Tanks", value: "Fresh 87 gal", source_url: "https://maker.example/1" }],
    });
    const lines = (await admin.from("rig_details").select("section, label, value").eq("rig_id", rig).order("position")).data!;
    expect(lines).toEqual([
      { section: "For sale", label: "Price", value: "$66,995 street" },
      { section: "Full specs", label: "Tanks", value: "Fresh 87 gal" },
    ]);
    const meta = (await admin.from("rig_field_meta").select("field, origin, verified").eq("rig_id", rig).order("field")).data!;
    expect(meta).toEqual([
      { field: "dry_weight_lb", origin: "ai", verified: false },
      { field: "price", origin: "ai", verified: false },
    ]);

    // The verdict step ends it, and clears the progress line.
    await admin.from("rigs").update({ research_progress: { at: 1, steps: {}, now: "Reading x" } }).eq("id", rig);
    const done = await part(rig, c.started_at, {
      fields: { verdict: { value: "Solid.", source_url: null }, tone: { value: "win", source_url: null } },
      criteria: [{ criterion_id: criterion, result: "yes", note: "Bunk room w/ door", source_url: "https://maker.example/1" }],
      finish: true,
      error: null,
    });
    expect(done.data.ok).toBe(true);
    const end = (await admin.from("rigs").select("verdict, tone, research_status, research_error, researched_at, research_progress").eq("id", rig).single()).data!;
    expect(end).toMatchObject({ verdict: "Solid.", tone: "win", research_status: "done", research_error: null, research_progress: null });
    expect(end.researched_at).not.toBeNull();
    // Nothing writes once it's done.
    expect((await part(rig, c.started_at, { fields: { master: { value: "late", source_url: "https://x.example" } } })).data).toMatchObject({
      ok: false,
      reason: "superseded",
    });
  });

  it("never over what's ours; a re-run replaces only that part's AI lines; the last write drops answers it didn't give", async () => {
    const rig = await addRig("2026 Parts Rerun", { price: 50000 });
    await A.client.from("rig_field_meta").upsert({ rig_id: rig, field: "price", origin: "user", verified: true }, { onConflict: "rig_id,field" });
    await A.client.from("rig_details").insert({ rig_id: rig, section: "For sale", label: "Price", value: "ours", origin: "user", verified: true });
    const first = await claim(rig);
    await part(rig, first.started_at, {
      sections: ["Full specs"],
      details: [{ section: "Full specs", label: "Tanks", value: "old tanks", source_url: null }],
      criteria: [{ criterion_id: criterion, result: "partial", note: "", source_url: null }],
    });
    await part(rig, first.started_at, {
      sections: ["For sale"],
      details: [{ section: "For sale", label: "Dealer · Mesa, AZ", value: "$1", source_url: null }],
      finish: true,
    });

    const second = await claim(rig);
    await part(rig, second.started_at, {
      fields: { price: { value: 99999, source_url: "https://dealer.example/2" } },
      sections: ["For sale"],
      details: [
        { section: "for sale", label: "Price", value: "AI price line", source_url: null }, // we have one: skipped
        { section: "For sale", label: "Private · Reno, NV", value: "$2", source_url: null },
      ],
    });
    // A line an older run wrote under a section of its own: the last write clears it.
    const extra = await admin.from("rig_details").insert({ rig_id: rig, section: "Extras", label: "", value: "stale", origin: "ai", verified: false, position: 99 });
    expect(extra.error).toBeNull();
    await part(rig, second.started_at, {
      fields: { verdict: { value: "v", source_url: null } },
      criteria: [],
      finish: true,
      keep_sections: ["Full specs", "Truck & payload", "A/C", "For sale"],
      error: "Found the specs, but the price search failed",
    });

    const row = (await admin.from("rigs").select("price, research_status, research_error").eq("id", rig).single()).data!;
    expect({ ...row, price: Number(row.price) }).toEqual({
      price: 50000,
      research_status: "failed",
      research_error: "Found the specs, but the price search failed",
    });
    const lines = (await admin.from("rig_details").select("section, label, value, origin").eq("rig_id", rig).order("section").order("position")).data!;
    expect(lines).toEqual([
      { section: "For sale", label: "Price", value: "ours", origin: "user" },
      { section: "For sale", label: "Private · Reno, NV", value: "$2", origin: "ai" },
      { section: "Full specs", label: "Tanks", value: "old tanks", origin: "ai" }, // the specs part didn't land this time
    ]);
    // The last write gave no answer for the criterion: the old AI answer goes.
    expect((await admin.from("rig_criteria").select("result").eq("rig_id", rig)).data).toEqual([]);
  });

  it("a superseded run (timed out and retried) writes no part", async () => {
    const rig = await addRig("2026 Parts Superseded");
    const old = await claim(rig);
    await admin.from("rigs").update({ research_started_at: new Date(Date.now() - 7 * 60_000).toISOString() }).eq("id", rig);
    const fresh = await claim(rig);
    expect(fresh.ok).toBe(true);
    const late = await part(rig, old.started_at, {
      fields: { master: { value: "late", source_url: "https://x.example" } },
      sections: ["Full specs"],
      details: [{ section: "Full specs", label: "Tanks", value: "late", source_url: null }],
    });
    expect(late.data).toMatchObject({ ok: false, reason: "superseded" });
    const row = (await admin.from("rigs").select("master, research_status").eq("id", rig).single()).data!;
    expect(row).toEqual({ master: null, research_status: "running" });
    expect((await admin.from("rig_details").select("id").eq("rig_id", rig)).data).toEqual([]);
  });

  it("the progress line is written only to the live run (the job's guard)", async () => {
    const rig = await addRig("2026 Progress Guard");
    const c = await claim(rig);
    const write = (startedAt: string | undefined) =>
      admin
        .from("rigs")
        .update({ research_progress: { at: 2, now: "Reading x" } })
        .eq("id", rig)
        .eq("research_status", "running")
        .eq("research_started_at", startedAt)
        .select("id");
    expect((await write(new Date(Date.now() - 60_000).toISOString())).data).toEqual([]);
    expect((await write(c.started_at)).data).toEqual([{ id: rig }]);
    // The members' phones read it with the rig.
    const seen = (await A.client.from("rigs").select("research_progress").eq("id", rig).single()).data!;
    expect(seen.research_progress).toEqual({ at: 2, now: "Reading x" });
  });
});

describe("review fixes", () => {
  const apply = (rig: string, startedAt: string | undefined, payload: unknown) =>
    admin.rpc("apply_research", { p_rig_id: rig, p_started_at: startedAt, p_payload: payload });

  it("a re-run drops earlier AI answers it didn't give, but never ours", async () => {
    const second = await A.client.from("list_criteria").insert({ list_id: L, name: "Desk", kind: "nice" }).select("id").single();
    const desk = second.data!.id;
    const rig = await addRig("2026 Criteria Rerun");
    const first = await claim(rig);
    await apply(rig, first.started_at, {
      criteria: [
        { criterion_id: criterion, result: "no", note: "", source_url: null },
        { criterion_id: desk, result: "yes", note: "", source_url: null },
      ],
    });
    // We answer Desk ourselves; run 2 answers only Room, then run 3 answers nothing.
    await A.client.from("rig_criteria").update({ origin: "user", verified: true }).eq("rig_id", rig).eq("criterion_id", desk);
    const run2 = await claim(rig);
    await apply(rig, run2.started_at, { criteria: [{ criterion_id: criterion, result: "partial", note: "", source_url: null }] });
    const rows = (await admin.from("rig_criteria").select("criterion_id, result, origin").eq("rig_id", rig).order("result")).data!;
    expect(rows).toEqual(
      expect.arrayContaining([
        { criterion_id: criterion, result: "partial", origin: "ai" },
        { criterion_id: desk, result: "yes", origin: "user" },
      ]),
    );
    const run3 = await claim(rig);
    await apply(rig, run3.started_at, { criteria: [] });
    const left = (await admin.from("rig_criteria").select("criterion_id, origin").eq("rig_id", rig)).data!;
    expect(left).toEqual([{ criterion_id: desk, origin: "user" }]);
  });

  it("an edit made while research lands keeps our value, marked ours", async () => {
    const rig = await addRig("2026 Edit Race");
    const c = await claim(rig);
    // The edit's two writes, with the research result landing between them.
    const [markOurs, writeValue] = editWrites(A.client, rig, { make: "Ours" }, userFieldMeta(rig, ["make"]));
    expect((await markOurs()).error).toBeNull();
    await apply(rig, c.started_at, { fields: { make: { value: "AI make", source_url: "https://m.example" } } });
    expect((await writeValue()).error).toBeNull();

    const row = (await admin.from("rigs").select("make, research_status").eq("id", rig).single()).data!;
    expect(row).toEqual({ make: "Ours", research_status: "done" });
    const meta = (await admin.from("rig_field_meta").select("origin, verified").eq("rig_id", rig).eq("field", "make").single()).data!;
    expect(meta).toEqual({ origin: "user", verified: true });
  });

  it("confirming a detail line still saves after a re-run replaced its row", async () => {
    const rig = await addRig("2026 Detail Replaced");
    const run1 = await claim(rig);
    const lines = (value: string) => ({ details: [{ section: "Full specs", label: "Tanks", value, source_url: null }] });
    await apply(rig, run1.started_at, lines("87 gal"));
    const seen = (await A.client.from("rig_details").select("id, rig_id, section, label, value").eq("rig_id", rig).single()).data!;

    const run2 = await claim(rig);
    await apply(rig, run2.started_at, lines("90 gal")); // the row we tapped is gone
    const confirmed = await saveDetailLine(A.client, seen);
    expect(confirmed.error).toBeNull();
    const after = (await admin.from("rig_details").select("label, value, origin, verified").eq("rig_id", rig)).data!;
    // What we saw is what's ours; one line, not two.
    expect(after).toEqual([{ label: "Tanks", value: "87 gal", origin: "user", verified: true }]);
  });

  it("a detail line research dropped altogether is written back when we confirm it", async () => {
    const rig = await addRig("2026 Detail Dropped");
    const run1 = await claim(rig);
    await apply(rig, run1.started_at, { details: [{ section: "A/C", label: "Units", value: "2", source_url: null }] });
    const seen = (await A.client.from("rig_details").select("id, rig_id, section, label, value").eq("rig_id", rig).single()).data!;
    const run2 = await claim(rig);
    await apply(rig, run2.started_at, { details: [] });

    expect((await saveDetailLine(A.client, { ...seen, value: "3" })).error).toBeNull();
    const after = (await admin.from("rig_details").select("section, label, value, origin").eq("rig_id", rig)).data!;
    expect(after).toEqual([{ section: "A/C", label: "Units", value: "3", origin: "user" }]);
  });
});

describe("review fixes, round 2", () => {
  const apply = (rig: string, startedAt: string | undefined, payload: unknown) =>
    admin.rpc("apply_research", { p_rig_id: rig, p_started_at: startedAt, p_payload: payload });
  const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const files = async (rig: string) =>
    ((await admin.storage.from("rig-photos").list(L, { search: rig })).data ?? []).map((f) => `${L}/${f.name}`);
  const filesToRemove: string[] = [];
  afterAll(async () => {
    if (filesToRemove.length) await admin.storage.from("rig-photos").remove(filesToRemove);
  });

  it("a criterion answered twice in one payload saves the first answer instead of failing", async () => {
    const rig = await addRig("2026 Duplicate Criterion");
    const c = await claim(rig);
    const res = await apply(rig, c.started_at, {
      fields: { master: { value: "Front", source_url: "https://m.example" } },
      criteria: [
        { criterion_id: criterion, result: "no", note: "first", source_url: null },
        { criterion_id: criterion, result: "yes", note: "second", source_url: null },
      ],
    });
    expect(res.error).toBeNull();
    expect(res.data.ok).toBe(true);
    const row = (await admin.from("rig_criteria").select("result, note").eq("rig_id", rig).single()).data!;
    expect(row).toEqual({ result: "no", note: "first" });
  });

  it("Confirm saves the value we saw, even after a re-run changed it", async () => {
    const rig = await addRig("2026 Confirm Seen");
    const run1 = await claim(rig);
    await apply(rig, run1.started_at, {
      fields: { price: { value: 59995, source_url: "https://d.example/1" } },
      criteria: [{ criterion_id: criterion, result: "yes", note: "door", source_url: null }],
    });
    // The card was drawn now: this is what we see.
    const seenRig = (await A.client.from("rigs").select("*").eq("id", rig).single()).data as Rig;
    const seenAnswer = (await A.client.from("rig_criteria").select("*").eq("rig_id", rig).single()).data as RigCriterion;

    // A partner's Retry lands before we tap Confirm.
    const run2 = await claim(rig);
    await apply(rig, run2.started_at, {
      fields: { price: { value: 64995, source_url: "https://d.example/2" } },
      criteria: [{ criterion_id: criterion, result: "no", note: "curtain", source_url: null }],
    });

    const [mark, write] = confirmFieldWrites(A.client, seenRig, ["price"]);
    expect((await mark()).error).toBeNull();
    expect((await write()).error).toBeNull();
    expect((await confirmCriterionWrite(A.client, seenAnswer)).error).toBeNull();

    const row = (await admin.from("rigs").select("price").eq("id", rig).single()).data!;
    expect(Number(row.price)).toBe(59995);
    const meta = (await admin.from("rig_field_meta").select("origin, verified").eq("rig_id", rig).eq("field", "price").single()).data!;
    expect(meta).toEqual({ origin: "user", verified: true });
    const answer = (await admin.from("rig_criteria").select("result, note, origin").eq("rig_id", rig).single()).data!;
    expect(answer).toEqual({ result: "yes", note: "door", origin: "user" });
  });

  it("an AI photo never overwrites a photo set meanwhile, and leaves no stray file", async () => {
    const rig = await addRig("2026 Photo Race");
    // Someone (the importer, or another run) set a photo while this run was fetching.
    const theirs = `${L}/${rig}.jpg`;
    filesToRemove.push(theirs);
    const original = Buffer.from("ffd8ff00aa", "hex");
    expect((await admin.storage.from("rig-photos").upload(theirs, original, { contentType: "image/jpeg" })).error).toBeNull();
    await admin.from("rigs").update({ photo_path: theirs, photo_source_url: "https://theirs.example" }).eq("id", rig);

    expect(await storePhoto(admin, { id: rig, list_id: L }, JPEG, "https://ai.example/p")).toBeNull();

    const kept = await admin.storage.from("rig-photos").download(theirs);
    expect(Buffer.from(await kept.data!.arrayBuffer()).equals(original)).toBe(true);
    expect(await files(rig)).toEqual([theirs]);
    const row = (await admin.from("rigs").select("photo_path, photo_source_url").eq("id", rig).single()).data!;
    expect(row).toEqual({ photo_path: theirs, photo_source_url: "https://theirs.example" });
  });

  it("an AI photo gets its own file and an unverified mark; removing it records 'no photo' as ours", async () => {
    const rig = await addRig("2026 Photo Stored");
    const path = await storePhoto(admin, { id: rig, list_id: L }, JPEG, "https://ai.example/p");
    expect(path).toMatch(new RegExp(`^${L}/${rig}-[a-z0-9]+\\.jpg$`));
    filesToRemove.push(path!);
    const meta = (await admin.from("rig_field_meta").select("origin, verified").eq("rig_id", rig).eq("field", "photo_path").single()).data!;
    expect(meta).toEqual({ origin: "ai", verified: false });

    expect(await removeRigPhoto(admin, rig, path)).toBeNull();
    expect(await files(rig)).toEqual([]);
    const row = (await admin.from("rigs").select("photo_path").eq("id", rig).single()).data!;
    expect(row.photo_path).toBeNull();
    const ours = (await admin.from("rig_field_meta").select("origin").eq("rig_id", rig).eq("field", "photo_path").single()).data!;
    expect(ours.origin).toBe("user");

    // A photo arriving after the removal is dropped, file and all.
    expect(await storePhoto(admin, { id: rig, list_id: L }, JPEG, "https://ai.example/p")).toBeNull();
    expect(await files(rig)).toEqual([]);
  });
});

