// Slice 5b at 375px: the saved copy opens with no signal (read-only, with the
// banner), a dictation, a note and a quick add made offline survive a
// "force-quit" (a fresh page, still offline), and when signal returns they
// go out, the dictation is read (real Haiku call), and confirming saves the
// rows. Also the manual fallback and the Measurements section.
import { join } from "node:path";
import { PHONE, fail500, sleep } from "./helpers.mjs";

const DICTATION = "bunk room 77 by 96, loft headroom 34, dinette 72 wide, hallway with slides in 26";

export default async function offline(h) {
  const { check, admin, need } = h;
  const user = await h.newUser("offline");
  const context = await h.browser.newContext(PHONE);
  let page = await h.signIn(context, user);
  const shot = (name) => page.screenshot({ path: join(h.artifacts, `offline-${name}.png`), fullPage: true });

  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  const listId = await h.listOf(user);
  const [rig] = need(
    await admin
      .from("rigs")
      .insert({
        list_id: listId,
        name_raw: "2026 Testline Measure",
        year: 2026,
        make: "Testline",
        model: "Measure",
        price: 66995,
        research_status: "done",
      })
      .select("id"),
    "insert rig",
  );
  await page.reload();
  const card = () => page.locator("article", { hasText: "Testline Measure" });
  await card().waitFor();

  // ---- the service worker keeps the shell; the list keeps a copy ----
  await page.evaluate(() => navigator.serviceWorker.ready);
  const shellReady = await poll(() =>
    page.evaluate(async () => (await caches.keys()).some((k) => k.startsWith("rl-shell-")) && !!(await caches.match("/offline"))),
  );
  check(shellReady, "service worker saved the app shell");
  await sleep(1500); // the copy is saved a second after the list settles

  // ---- no signal, app reopened ----
  // setOffline doesn't reach the service worker's own fetches in Chromium; a
  // context route does, so the two together are airplane mode.
  const airplane = async (on) => {
    await context.setOffline(on);
    if (on) await context.route("**/*", (route) => route.abort("internetdisconnected"));
    else await context.unrouteAll({ behavior: "ignoreErrors" });
  };
  await airplane(true);
  await page.close();
  page = await context.newPage();
  page.on("pageerror", (e) => check(false, `page error: ${e.message}`));
  await page.goto(h.base + "/").catch(() => {});
  const banner = () => page.getByText("Offline — showing saved copy");
  check(await visible(banner()), "reopened offline: saved copy with the banner");
  check(new URL(page.url()).pathname === "/offline", `served by the shell (${page.url()})`);
  await card().waitFor();
  check(await card().getByLabel("Status").isDisabled(), "offline: status is read-only");
  check(await card().getByRole("button", { name: "Edit" }).isDisabled(), "offline: Edit is off");
  await shot("1-saved-copy");

  // ---- dictate, note, quick add, all offline ----
  await card().getByRole("button", { name: "📏 Measure" }).click();
  const sheet = page.locator("dialog[open]");
  await sheet.getByLabel("Say what you measured").fill(DICTATION);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  check(await sheet.getByText("Saved on this phone").isVisible(), "offline dictation saved on the phone");
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  check(await card().getByText("1 waiting to be read").isVisible(), "card: 1 waiting to be read");

  await card().locator("summary", { hasText: "Notes" }).click();
  const noteBox = card().getByPlaceholder("What did you notice?");
  await noteBox.fill("Bunk room door sticks a little.");
  await noteBox.blur();

  await page.getByRole("button", { name: "Add a rig" }).click();
  await page.locator("dialog[open]").getByLabel("Full name").fill("2025 Testline Offline");
  await page.locator("dialog[open]").getByRole("button", { name: "Add rig" }).click();
  await page.locator("article", { hasText: "Testline Offline" }).waitFor();
  check(
    await page.locator("article", { hasText: "Testline Offline" }).getByText("Research starts when you have signal").isVisible(),
    "offline quick add waits for signal",
  );
  check(await page.getByText("3 changes waiting for signal").isVisible(), "banner counts 3 waiting changes");
  await shot("2-offline-changes");

  // ---- force-quit again, still offline: nothing lost ----
  await sleep(300);
  await page.close();
  page = await context.newPage();
  page.on("pageerror", (e) => check(false, `page error: ${e.message}`));
  await page.goto(h.base + "/").catch(() => {});
  await card().waitFor();
  check(await page.getByText("3 changes waiting for signal").isVisible(), "after restart: still 3 waiting");
  check(await page.locator("article", { hasText: "Testline Offline" }).isVisible(), "after restart: offline rig still shown");
  check(await card().getByText("1 waiting to be read").isVisible(), "after restart: dictation still waiting");

  // ---- signal back: it goes out and gets read ----
  await airplane(false);
  await page.waitForURL((u) => u.pathname === "/", { timeout: 20_000 }).catch(() => {});
  check(new URL(page.url()).pathname === "/", "back online: the live list");
  await banner().waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
  check(!(await banner().isVisible()), "banner gone");
  const review = card().getByText("5 measurements to review");
  check(await visible(review, 45_000), "dictation read: 5 measurements to review");

  const dbRig = await poll(async () => (await admin.from("rigs").select("id").eq("name_raw", "2025 Testline Offline").eq("list_id", listId)).data?.length === 1);
  check(dbRig, "offline quick add reached the server");
  const note = need(await admin.from("rig_notes").select("body").eq("rig_id", rig.id).eq("author_id", user.id), "note");
  check(note[0]?.body === "Bunk room door sticks a little.", "offline note reached the server");

  await review.click();
  const rows = page.locator("dialog[open]").getByRole("region", { name: "Check and confirm" }).locator("li");
  check((await rows.count()) === 5, "confirm list shows 5 rows");
  await shot("3-confirm-list");
  await page.locator("dialog[open]").getByRole("button", { name: "Confirm 5 measurements" }).click();

  const saved = await poll(async () => {
    const { data } = await admin.from("rig_measurements").select("area, dimension, value_in, source, origin, verified").eq("rig_id", rig.id);
    return data?.length === 5 ? data : null;
  });
  check(!!saved, "5 measurements saved");
  if (saved) {
    const has = (area, dim, v) => saved.some((m) => m.area.toLowerCase().includes(area) && m.dimension === dim && Number(m.value_in) === v);
    check(has("bunk", "width", 77) && has("bunk", "length", 96), "bunk room 77 by 96 → width 77, length 96");
    check(has("loft", "headroom", 34), "loft headroom 34");
    check(has("dinette", "width", 72), "dinette 72 wide");
    check(saved.every((m) => m.source === "tape" && m.origin === "user" && m.verified), "tape rows are ours and verified");
  }
  const drafts = need(await admin.from("measurement_drafts").select("status").eq("rig_id", rig.id), "drafts");
  check(drafts.length === 1 && drafts[0].status === "saved", "the draft is marked saved");
  check(!(await card().getByText("to review").isVisible()), "nothing left to review");

  // ---- the Measurements section ----
  const peek = await card().locator("summary", { hasText: "Measurements" }).innerText();
  check(/Measured: .*6′5″ × 8′.* · 5 total/.test(peek.replace(/\s+/g, " ")), `section summary (${peek.replace(/\s+/g, " ")})`);

  // ---- manual fallback: feet + inches ----
  await card().getByRole("button", { name: "📏 Measure" }).click();
  const m = page.locator("dialog[open]");
  await m.getByRole("button", { name: "Fridge opening" }).click();
  await m.getByLabel("Fridge opening width, feet").fill("2");
  await m.getByLabel("Fridge opening width, inches").fill("6.5");
  await m.getByLabel("Fridge opening height, inches").fill("68");
  await m.getByRole("button", { name: "Add to list" }).click();
  await m.getByRole("button", { name: "Confirm 2 measurements" }).click();
  const fridge = await poll(async () => {
    const { data } = await admin.from("rig_measurements").select("dimension, value_in").eq("rig_id", rig.id).eq("area", "Fridge opening");
    return data?.length === 2 ? data : null;
  });
  check(
    !!fridge && fridge.some((r) => r.dimension === "width" && Number(r.value_in) === 30.5) && fridge.some((r) => r.dimension === "height" && Number(r.value_in) === 68),
    "manual: 2 ft 6.5 in → 30.5″, 68 in → 68″",
  );

  // Tape beside spec, for the same area and dimension.
  need(
    await admin.from("rig_measurements").insert({
      rig_id: rig.id,
      area: "Bunk room",
      dimension: "width",
      value_in: 80,
      source: "spec",
      origin: "ai",
      verified: false,
    }),
    "spec row",
  );
  await page.reload();
  await card().locator("summary", { hasText: "Measurements" }).click();
  const section = (await card().innerText()).replace(/\s+/g, " ");
  check(section.includes("6′5″ (77″) tape · 6′8″ spec"), "tape beside spec");
  await shot("4-measurements");

  // ---- a deleted measurement stays deleted ----
  await card().getByRole("button", { name: /Delete dinette width measurement/i }).click();
  const dinetteGone = await poll(async () => {
    const { data } = await admin.from("rig_measurements").select("id").eq("rig_id", rig.id).ilike("area", "%dinette%");
    return data?.length === 0;
  });
  check(!!dinetteGone, "deleted measurement is gone from the server");
  await page.reload();
  await card().locator("summary", { hasText: "Measurements" }).click();
  check(!/dinette/i.test(await card().innerText()), "deleted measurement stays gone after a reload");

  // ---- a rig whose insert failed, then deleted, stays deleted ----
  const rigsPattern = "**/rest/v1/rigs?**";
  await page.route(rigsPattern, (route) => (route.request().method() === "POST" ? fail500(route) : route.continue()));
  await page.getByRole("button", { name: "Add a rig" }).click();
  await page.locator("dialog[open]").getByLabel("Full name").fill("2025 Testline Ghost");
  await page.locator("dialog[open]").getByRole("button", { name: "Add rig" }).click();
  const ghost = () => page.locator("article", { hasText: "Testline Ghost" });
  check(await visible(ghost().getByText("Not saved")), "failed quick add shows Not saved");
  await page.unroute(rigsPattern);
  await ghost().getByRole("button", { name: "Edit" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Delete this rig…" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Delete for good" }).click();
  await ghost().waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
  // Something else queued triggers a send: the deleted rig must not go with it.
  await card().locator("summary", { hasText: "Notes" }).click();
  await card().getByPlaceholder("What did you notice?").fill("Checked the slides.");
  await card().getByPlaceholder("What did you notice?").blur();
  await sleep(2000);
  await page.reload();
  await card().waitFor();
  await sleep(1500);
  check(!(await ghost().count()), "deleted rig stays deleted after a reload");
  const ghostRows = need(await admin.from("rigs").select("id").eq("name_raw", "2025 Testline Ghost"), "ghost");
  check(ghostRows.length === 0, "deleted rig never reached the server");

  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  check(width <= 375, `no horizontal scroll (${width}px)`);
  await context.close();
}

async function visible(locator, timeout = 10_000) {
  return locator
    .first()
    .waitFor({ timeout })
    .then(() => true)
    .catch(() => false);
}

async function poll(fn, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(400);
  }
  return null;
}
