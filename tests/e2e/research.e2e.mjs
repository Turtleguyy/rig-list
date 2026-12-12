// Slice 5's check, end to end at 375px on a throwaway list: quick add a rig,
// research runs on the server (real Claude call, ~$0.20, up to ~4 minutes),
// realtime brings the result to the card, AI values show as unverified with
// sources, and Confirm makes one ours. Prints the card's values with their
// sources for the by-hand comparison against the manufacturer page.
//
// Costs money, so it only runs when asked:
//   E2E_RESEARCH=1 npm run test:e2e -- research
import { join } from "node:path";
import { PHONE, sleep } from "./helpers.mjs";

const RIG = "2026 Grand Design Solitude 414LJMJ";

export default async function research(h) {
  const { check, admin, need } = h;
  if (process.env.E2E_RESEARCH !== "1") {
    console.log("  SKIP  real research run (set E2E_RESEARCH=1)");
    return;
  }

  const user = await h.newUser("research");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const shot = (name) => page.screenshot({ path: join(h.artifacts, `research-${name}.png`), fullPage: true });
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  const listId = await h.listOf(user);

  // Generic test criteria (no real family data).
  need(
    await admin
      .from("lists")
      .update({ context: "Test list: a retired couple travelling part-time with a large dog; they cook outdoors most nights." })
      .eq("id", listId),
    "context",
  );
  need(
    await admin.from("list_criteria").insert([
      { list_id: listId, name: "Dog space", description: "Room for a large crate out of the walkway", kind: "must", position: 0 },
      { list_id: listId, name: "Outdoor kitchen", description: "A built-in outdoor kitchen, or at least an outside grill hookup", kind: "nice", position: 1 },
    ]),
    "criteria",
  );
  await page.reload();
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();

  // ---- quick add: the card appears at once, researching ----
  const t0 = Date.now();
  await page.getByRole("button", { name: "Add a rig" }).click();
  await page.getByLabel("Full name").fill(RIG);
  await page.getByRole("button", { name: "Add rig" }).click();
  const card = page.locator("article", { hasText: "Solitude" });
  await card.waitFor();
  check((await card.innerText()).includes("Researching…"), "the card appears at once with Researching…");
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/research"), { timeout: 20_000 });
  const res = await answered;
  check(res.status() === 202 && Date.now() - t0 < 10_000, `the route answers 202 right away (${res.status()})`);
  await shot("1-researching");

  // ---- the result arrives without a reload (realtime / refresh) ----
  const deadline = Date.now() + 330_000;
  let text = "";
  while (Date.now() < deadline) {
    text = (await card.innerText()).replace(/\s+/g, " ");
    if (!text.includes("Researching…")) break;
    await sleep(3000);
  }
  const seconds = Math.round((Date.now() - t0) / 1000);
  let rig = need(await admin.from("rigs").select("*").eq("list_id", listId).single(), "rig");
  // The photo step runs after the result is saved (up to the job's deadline):
  // wait for it to settle, or the check below would race it.
  for (let i = 0; i < 30 && rig.research_status === "done" && !rig.photo_path; i++) {
    await sleep(1000);
    rig = need(await admin.from("rigs").select("*").eq("list_id", listId).single(), "rig");
  }
  check(rig.research_status === "done", `research finished: ${rig.research_status}${rig.research_error ? ` (${rig.research_error})` : ""} in ${seconds}s`);
  if (rig.research_status !== "done") {
    await shot("2-failed");
    return;
  }
  check(!text.includes("Researching…") && /unverified/i.test(text), "the card updated by itself, with unverified tags");

  const meta = need(await admin.from("rig_field_meta").select("field, origin, verified, source_url").eq("rig_id", rig.id), "meta");
  const ai = meta.filter((m) => m.origin === "ai");
  check(ai.length >= 5 && ai.every((m) => m.verified === false), `${ai.length} AI values, all unverified`);
  check(
    ai.filter((m) => !["verdict", "tone"].includes(m.field)).every((m) => /^https?:\/\//.test(m.source_url ?? "")),
    "every AI card value has a source link",
  );
  const nameMeta = meta.find((m) => m.field === "name_raw");
  check(nameMeta?.origin === "user" && rig.name_raw === RIG, "what we typed stays ours");
  const crit = need(await admin.from("rig_criteria").select("result, note, origin").eq("rig_id", rig.id), "criteria");
  check(crit.length === 2 && crit.every((c) => c.origin === "ai"), `both criteria judged (${crit.map((c) => c.result).join(", ")})`);
  const details = need(await admin.from("rig_details").select("section, label").eq("rig_id", rig.id), "details");
  check(details.length >= 8, `${details.length} detail lines`);
  const runs = need(await admin.from("research_runs").select("input_tokens, output_tokens, searches").eq("rig_id", rig.id), "runs");
  check(runs.length === 1 && runs[0].output_tokens > 0, `one run metered: ${JSON.stringify(runs[0])}`);

  // ---- banner photo ----
  if (rig.photo_path) {
    // The photo lands a moment after the result and arrives by realtime;
    // then the image itself downloads. Wait for both, not just the element.
    const img = card.locator("img").first();
    await img.waitFor({ timeout: 15_000 }).catch(() => {});
    let loaded = false;
    for (let i = 0; i < 30 && !loaded; i++) {
      loaded = await img.evaluate((el) => el.complete && el.naturalWidth > 0).catch(() => false);
      if (!loaded) await sleep(500);
    }
    check(loaded, `banner photo shows (${rig.photo_source_url})`);
    check((await card.innerText()).includes("Wrong photo · remove"), "an AI photo offers Wrong photo · remove");
  } else {
    console.log("  NOTE  no photo found for this run (silent by design)");
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("2-done");

  // ---- tap an unverified value: source, then Confirm ----
  const price = card.getByRole("button", { name: /\$[\d,]+\s*unverified/i }).first();
  if (await price.count()) {
    await price.click();
    const sheet = page.getByRole("dialog");
    await sheet.waitFor();
    check(await sheet.getByRole("link", { name: /Source:/ }).count() > 0, "the sheet shows the source link");
    await shot("3-source");
    await sheet.getByRole("button", { name: "Confirm" }).click();
    await sleep(1500);
    const after = need(await admin.from("rig_field_meta").select("origin, verified").eq("rig_id", rig.id).eq("field", "price").single(), "price meta");
    check(after.origin === "user" && after.verified, "Confirm makes the price ours (research won't overwrite it)");
  } else {
    console.log("  NOTE  no AI price on this run to confirm");
  }

  // ---- no horizontal scroll at 375px ----
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, `no horizontal scroll (${overflow}px)`);

  // ---- the values for the by-hand comparison ----
  console.log("\n  Card values (compare against the manufacturer page):");
  for (const f of ["year", "make", "model", "type", "price", "location", "seller", "length_ft", "dry_weight_lb", "gvwr_lb", "pin_weight_lb", "sleeps", "truck_class", "master"]) {
    const m = meta.find((x) => x.field === f);
    console.log(`    ${f.padEnd(14)} ${String(rig[f] ?? "—").padEnd(30)} ${m?.source_url ?? ""}`);
  }
  console.log(`    verdict        ${rig.verdict} [${rig.tone}]`);
  for (const c of crit) console.log(`    criterion      ${c.result}: ${c.note}`);
  await context.close();
}
