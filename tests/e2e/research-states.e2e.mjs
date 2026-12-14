// Research states from code review, in a real browser at 375px, with no
// Claude calls (the e2e server runs with research turned off, and a result
// "lands" by calling the database functions the job uses):
//   - a refused start shows its reason, and still does after a reload;
//   - a rig whose research never started reads "Not researched yet";
//   - research landing on a rig with a failed save still shows its results;
//   - an unverified verdict says so while folded; AI detail lines keep a
//     valid term/definition list;
//   - "Wrong photo · remove" clears the rig, records it, deletes the file;
//   - a phone clock that's off doesn't change what research state shows.
import { PHONE, fail500, sleep } from "./helpers.mjs";

export default async function researchStates(h) {
  const { check, admin, need } = h;
  if (process.env.E2E_RESEARCH === "1") {
    console.log("  SKIP  research states (needs research turned off on the server)");
    return;
  }
  const user = await h.newUser("rstates");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const listId = await h.listOf(user);
  const card = (text) => page.locator("article:visible", { hasText: text });
  const rigRow = async (name, columns) =>
    need(await admin.from("rigs").select(columns).eq("list_id", listId).eq("name_raw", name).single(), name);

  // A rig from before research existed: pending, never started.
  need(
    await admin.from("rigs").insert({
      list_id: listId,
      name_raw: "2025 Old Pending 100",
      research_status: "pending",
      created_at: "2026-11-01T10:00:00Z",
    }),
    "old rig",
  );
  await page.reload();
  await card("Old Pending").waitFor();
  const old = await card("Old Pending").innerText();
  check(old.includes("Not researched yet") && !old.includes("Researching…"), "a never-started rig reads Not researched yet");
  check(
    (await card("Old Pending").getByRole("button", { name: "Research this rig" }).count()) === 1,
    "…with a button to start it",
  );

  // Quick add: the server refuses (research is off). The reason shows, and
  // survives a reload instead of turning back into "Researching…".
  await page.getByRole("button", { name: "Add a rig" }).click();
  await page.getByPlaceholder("2026 Grand Design").fill("2026 Refused Start 200");
  await page.getByRole("button", { name: "Add rig" }).click();
  const refused = card("Refused Start");
  await refused.getByText(/Research failed: Research is turned off/).waitFor({ timeout: 10_000 });
  check(true, "a refused start shows its reason");
  check((await rigRow("2026 Refused Start 200", "research_status")).research_status === "failed", "…saved on the rig");
  await page.reload();
  await refused.waitFor();
  const afterReload = await refused.innerText();
  check(
    afterReload.includes("Research is turned off") && !afterReload.includes("Researching…"),
    "…and still shown after a reload",
  );

  // A save on that rig fails, then research lands. The card shows the result
  // and still keeps our unsaved status and its chip.
  const rigId = (await rigRow("2026 Refused Start 200", "id")).id;
  const pattern = `**/rest/v1/rigs?**`;
  await page.route(pattern, (route) => (route.request().method() === "PATCH" ? fail500(route) : route.continue()));
  await refused.getByLabel("Status").selectOption("Favorite");
  await refused.getByRole("button", { name: /Not saved/ }).waitFor();

  const claim = need(await admin.rpc("claim_research", { p_rig_id: rigId, p_daily_limit: 1000 }), "claim");
  need(
    await admin.rpc("apply_research_part", {
      p_rig_id: rigId,
      p_started_at: claim.started_at,
      p_payload: {
        finish: true,
        sections: ["Full specs"],
        fields: {
          verdict: { value: "Landed while a save was failing on this very rig. The rest of this verdict is folded away under more.", source_url: null },
          tone: { value: "maybe", source_url: null },
          master: { value: "Front, queen", source_url: "https://maker.example/200" },
        },
        details: [
          { section: "Full specs", label: "Tanks", value: "Fresh 87 gal", source_url: "https://maker.example/200" },
        ],
      },
    }),
    "apply",
  );
  let landed = "";
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    landed = await refused.innerText();
    if (landed.includes("Landed while a save was failing")) break;
  }
  check(landed.includes("Landed while a save was failing"), "research shows on a rig with a failed save (realtime)");
  check(landed.includes("Front, queen"), "…with its values");
  check(!/Research failed|Researching…/.test(landed), "…and no stale research state");
  check(
    (await refused.getByLabel("Status").inputValue()) === "Favorite" &&
      (await refused.getByRole("button", { name: /Not saved/ }).count()) === 1,
    "our unsaved status and its chip stay",
  );

  // Folded verdict: the unverified tag shows before it's expanded.
  const summary = refused.locator("summary", { hasText: "Landed while a save was failing" });
  check(/unverified/i.test(await summary.innerText()), "a folded AI verdict shows its unverified tag");

  // AI detail lines: buttons live inside <dd>, never loose in the <dl>.
  check((await refused.locator("dl > button").count()) === 0, "no loose buttons in a detail list");
  check((await refused.locator("dl dd button", { hasText: "Fresh 87 gal" }).count()) === 1, "the AI line is a term and a definition");

  // Retry saves the status.
  await page.unroute(pattern);
  await refused.getByRole("button", { name: /Not saved/ }).click();
  await sleep(1500);
  check((await rigRow("2026 Refused Start 200", "status")).status === "Favorite", "Retry saves the status");

  // "Wrong photo · remove": the rig stops pointing at the photo, "no photo"
  // is ours, and the file is gone.
  const photoRig = need(
    await admin.from("rigs").insert({ list_id: listId, name_raw: "2026 Wrong Photo 300", research_status: "done" }).select("id").single(),
    "photo rig",
  ).id;
  const photoPath = `${listId}/${photoRig}-e2e.jpg`;
  const jpeg = await page.screenshot({ type: "jpeg", clip: { x: 0, y: 0, width: 40, height: 30 } });
  need(await admin.storage.from("rig-photos").upload(photoPath, jpeg, { contentType: "image/jpeg" }), "upload");
  need(await admin.from("rigs").update({ photo_path: photoPath, photo_source_url: "https://maker.example/300" }).eq("id", photoRig), "photo");
  need(
    await admin.from("rig_field_meta").insert({ rig_id: photoRig, field: "photo_path", origin: "ai", verified: false, source_url: "https://maker.example/300" }),
    "photo meta",
  );
  await page.reload();
  const banner = card("Wrong Photo").locator("img").first();
  await banner.waitFor();
  let shows = false;
  for (let i = 0; i < 20 && !shows; i++) {
    shows = await banner.evaluate((el) => el.complete && el.naturalWidth > 0);
    if (!shows) await sleep(500);
  }
  check(shows, "a stored photo shows on the card");
  await card("Wrong Photo").getByRole("button", { name: "Wrong photo · remove" }).click();
  await sleep(2000);
  const cleared = need(await admin.from("rigs").select("photo_path").eq("id", photoRig).single(), "rig");
  const photoMeta = need(await admin.from("rig_field_meta").select("origin").eq("rig_id", photoRig).eq("field", "photo_path").single(), "meta");
  const left = need(await admin.storage.from("rig-photos").list(listId, { search: photoRig }), "files");
  check(cleared.photo_path === null && photoMeta.origin === "user", "removing a photo clears it and records it as ours");
  check(left.length === 0, "…and deletes the file");
  check((await card("Wrong Photo").locator("img").count()) === 0, "…and the card shows no photo");
  await context.close();

  // A phone whose clock runs 7 minutes fast reads research times on the
  // server's clock: a rig added just now is still on its way, and a run
  // started a minute ago hasn't timed out.
  need(
    await admin.from("rigs").insert([
      { list_id: listId, name_raw: "2026 Just Added 400", research_status: "pending" },
      {
        list_id: listId,
        name_raw: "2026 Running Now 500",
        research_status: "running",
        research_started_at: new Date(Date.now() - 60_000).toISOString(),
      },
    ]),
    "skew rigs",
  );
  const fast = await h.browser.newContext(PHONE);
  await fast.addInitScript(() => {
    const Real = Date;
    const skew = 7 * 60_000;
    class Fast extends Real {
      constructor(...args) {
        if (args.length === 0) super(Real.now() + skew);
        else super(...args);
      }
      static now() {
        return Real.now() + skew;
      }
    }
    globalThis.Date = Fast;
  });
  const fastPage = await h.signIn(fast, user);
  const fastCard = (text) => fastPage.locator("article:visible", { hasText: text });
  await fastCard("Just Added").waitFor();
  await sleep(1500); // the clock sync
  const justAdded = await fastCard("Just Added").innerText();
  const runningNow = await fastCard("Running Now").innerText();
  check(justAdded.includes("Researching…") && !justAdded.includes("Not researched yet"), "a fast phone clock: a new rig is still on its way");
  check(runningNow.includes("Researching…") && !runningNow.includes("timed out"), "a fast phone clock: a live run hasn't timed out");
  await fast.close();
}
