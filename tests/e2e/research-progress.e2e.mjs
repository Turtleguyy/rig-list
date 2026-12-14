// Research in parts, in a real browser at 375px, with no Claude calls (a run
// "progresses" and its parts "land" by writing what the job writes):
//   - a running rig lists its steps and what it's doing right now;
//   - a new progress line reaches the card live, without re-reading the list;
//   - a part that lands shows on the card while the rest still runs;
//   - the last write ends it: the steps go, the verdict shows.
import { PHONE, sleep } from "./helpers.mjs";

export default async function researchProgress(h) {
  const { check, admin, need } = h;
  if (process.env.E2E_RESEARCH === "1") {
    console.log("  SKIP  research progress (needs research turned off on the server)");
    return;
  }
  const user = await h.newUser("rprogress");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const listId = await h.listOf(user);
  const rigId = need(
    await admin.from("rigs").insert({ list_id: listId, name_raw: "2026 Progress Rig 310", research_status: "pending" }).select("id").single(),
    "rig",
  ).id;
  const claim = need(await admin.rpc("claim_research", { p_rig_id: rigId, p_daily_limit: 40 }), "claim");
  check(claim.ok === true, "the run is claimed");
  const progress = (at, steps, now) =>
    admin
      .from("rigs")
      .update({ research_progress: { at, steps, now } })
      .eq("id", rigId)
      .eq("research_status", "running")
      .eq("research_started_at", claim.started_at);
  need(await progress(Date.now(), { specs: "working", listings: "working", verdict: "waiting" }, "Looking up the specs…"), "progress");

  await page.reload();
  const card = page.locator("article:visible", { hasText: "Progress Rig" });
  await card.waitFor();
  const step = (name) => card.getByRole("listitem", { name: new RegExp(`^${name}: `) });
  check((await step("Specs").getAttribute("aria-label")) === "Specs: working", "a running rig lists its steps");
  check((await step("Verdict").getAttribute("aria-label")) === "Verdict: waiting", "…the verdict waits for the rest");
  check(await card.getByText("Looking up the specs…").isVisible(), "…and says what it's doing");

  // A new progress line arrives live, and the list isn't re-read for it.
  await sleep(1500); // live updates joined
  let rereads = 0;
  page.on("request", (req) => {
    if (req.headers()["rsc"] === "1" || req.url().includes("_rsc=")) rereads++;
  });
  need(await progress(Date.now(), { specs: "done", listings: "failed", verdict: "waiting" }, "Reading dealer.example…"), "progress 2");
  await card.getByText("Reading dealer.example…").waitFor({ timeout: 10_000 });
  check((await step("Specs").getAttribute("aria-label")) === "Specs: found", "a step that lands shows as found, live");
  check((await step("Listings").getAttribute("aria-label")) === "Listings: failed", "…and one that failed says so");
  await sleep(1000);
  check(rereads === 0, `…without re-reading the list (${rereads} re-reads)`);

  // A part lands: its values show while the run goes on.
  const part = (payload) => admin.rpc("apply_research_part", { p_rig_id: rigId, p_started_at: claim.started_at, p_payload: payload });
  need(
    await part({
      fields: { price: { value: 61234, source_url: "https://dealer.example/1" } },
      sections: ["For sale"],
      details: [{ section: "For sale", label: "Price", value: "$61,234 street", source_url: "https://dealer.example/1" }],
    }),
    "listings part",
  );
  await card.getByText("$61,234", { exact: false }).first().waitFor({ timeout: 10_000 });
  check((await card.innerText()).includes("Researching…"), "a part's values show while the rest still runs");

  // The verdict step ends it.
  need(
    await part({
      fields: { verdict: { value: "A good fit for the price.", source_url: null }, tone: { value: "win", source_url: null } },
      criteria: [],
      finish: true,
      error: null,
    }),
    "finish",
  );
  await card.getByText("A good fit for the price.").waitFor({ timeout: 10_000 });
  const done = await card.innerText();
  check(!done.includes("Researching…") && (await card.getByRole("list", { name: "Research steps" }).count()) === 0, "the last write ends it: no steps left");
  await context.close();
}
