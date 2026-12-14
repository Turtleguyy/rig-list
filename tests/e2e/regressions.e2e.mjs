// Regressions from code review: bugs that only show in a real browser
// (sheet gestures, leaving a screen mid-save, slow or failing requests,
// merging fresh data). Each block names the behavior it protects.
import { PHONE, fail500, sleep } from "./helpers.mjs";

export default async function regressions(h) {
  const { check, admin, need } = h;
  const user = await h.newUser("regress");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const listId = await h.listOf(user);

  const card = (text) => page.locator("article:visible", { hasText: text });
  const rigRow = async (name, columns = "id") =>
    need(await admin.from("rigs").select(columns).eq("list_id", listId).eq("name_raw", name).maybeSingle(), name);
  const notSaved = () => page.getByText(/not saved/i);
  const banner = () => page.getByRole("alert").filter({ hasText: /not saved/ });
  const quickAdd = async (name, tour) => {
    await page.getByRole("button", { name: "Add a rig" }).click();
    await page.getByPlaceholder("2026 Grand Design").fill(name);
    if (tour) await page.getByPlaceholder("TikTok or YouTube link").fill(tour);
    await page.getByRole("button", { name: "Add rig" }).click();
  };
  /** Delays (or fails) one kind of request to a table until the returned function is called. */
  const intercept = async (table, method, handler) => {
    const pattern = `**/rest/v1/${table}?**`;
    await page.route(pattern, (route) => (route.request().method() === method ? handler(route) : route.continue()));
    return () => page.unroute(pattern);
  };
  const slow = (ms) => async (route) => {
    await sleep(ms);
    await route.continue();
  };
  const toSettings = async () => {
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("heading", { name: "List settings" }).waitFor();
  };
  const toList = async () => {
    await page.getByRole("link", { name: "← Back to the list" }).click();
    await page.locator("article:visible").first().waitFor();
  };

  // Fixtures: groups whose position order differs from creation order, and an
  // AI-filled rig whose stored values don't round-trip through the edit form.
  need(
    await admin.from("groups").insert([
      { list_id: listId, name: "Zeta first", position: 0, created_at: "2026-01-02" },
      { list_id: listId, name: "Alpha second", position: 1, created_at: "2026-01-01" },
    ]),
    "groups",
  );
  const seeded = need(
    await admin
      .from("rigs")
      .insert({
        list_id: listId,
        name_raw: "2026 Seeded Rig 100",
        price: 50000,
        verdict: "AI verdict.\n",
        found_tour_urls: ["youtube.com/watch?v=x"],
        listing_urls: ["https://dealer.com/s?ids=1,2"],
        tour_urls: ["https://tiktok.com/@d/video/9"],
        research_status: "done",
      })
      .select("id")
      .single(),
    "seeded rig",
  ).id;
  await page.reload();
  await page.locator("article:visible").first().waitFor();

  // The card's group menu follows the order set in Settings.
  const options = await card("Seeded Rig").getByLabel("Group").locator("option").allInnerTexts();
  check(options.join("|") === "No group|Zeta first|Alpha second", `group menu in position order (${options.join(" | ")})`);

  // Edits made right after quick add, on a slow connection, wait for the insert.
  let release = await intercept("rigs", "POST", slow(2500));
  await quickAdd("2026 Slow Signal 200");
  await card("Slow Signal").getByLabel("Status").selectOption("Favorite");
  await card("Slow Signal").getByLabel("Group").selectOption({ label: "Alpha second" });
  await card("Slow Signal").getByRole("button", { name: "Edit" }).click();
  await page.locator("dialog[open] input[name=price]").fill("61000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await sleep(4500);
  await release();
  const slowRow = await rigRow("2026 Slow Signal 200", "id, status, price");
  check(slowRow?.status === "Favorite" && Number(slowRow?.price) === 61000, "status and edit made during a slow insert are saved");
  const filed = need(await admin.from("rig_groups").select("group_id").eq("rig_id", slowRow.id), "rig_groups");
  check(filed.length === 1, "group filing made during a slow insert is saved");
  check((await notSaved().count()) === 0, "no failures shown after a slow insert");

  // A rig deleted before its insert lands stays deleted.
  release = await intercept("rigs", "POST", slow(2500));
  await quickAdd("2026 Gone Soon 300");
  await card("Gone Soon").getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Delete this rig…" }).click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  await sleep(4000);
  await release();
  check((await rigRow("2026 Gone Soon 300")) === null, "a rig deleted before its insert landed doesn't come back");
  check((await card("Gone Soon").count()) === 0, "its card is gone");

  // Saving the edit sheet writes (and claims) only what was changed.
  await card("Seeded Rig").getByRole("button", { name: "Edit" }).click();
  await page.locator("dialog[open] input[name=price]").fill("48000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await sleep(1500);
  const after = need(await admin.from("rigs").select("price, verdict, found_tour_urls, listing_urls").eq("id", seeded).single(), "seeded");
  const claimed = need(await admin.from("rig_field_meta").select("field").eq("rig_id", seeded), "meta").map((m) => m.field);
  check(Number(after.price) === 48000, "edited price saved");
  check(
    after.verdict === "AI verdict.\n" && after.found_tour_urls[0] === "youtube.com/watch?v=x" && after.listing_urls.length === 1,
    "untouched AI values left exactly as they were",
  );
  check(claimed.join() === "price", `only the edited field is marked as ours (${claimed.join()})`);

  // Quick add with a name match and a tour link that's on another rig: not copied.
  await quickAdd("2026 Slow Signal 200", "https://www.tiktok.com/@d/video/9");
  await sleep(800);
  check(await page.getByRole("status").filter({ hasText: "wasn't added" }).isVisible(), "says the tour link is on another rig");
  check((await rigRow("2026 Slow Signal 200", "tour_urls")).tour_urls.length === 0, "the link isn't copied onto a second rig");

  // Renaming the list away and back saves both times.
  await toSettings();
  const nameBox = page.getByLabel("List name");
  await nameBox.fill("Trip");
  await nameBox.blur();
  await sleep(800);
  await nameBox.fill("Our rigs");
  await nameBox.blur();
  await sleep(1200);
  const listName = need(await admin.from("lists").select("name").eq("id", listId).single(), "list").name;
  check(listName === "Our rigs", `renaming back to the original name saves (${listName})`);

  // A group renamed and moved while its insert is slow ends up right.
  release = await intercept("groups", "POST", slow(2500));
  await page.getByPlaceholder("New group").fill("Draft");
  await page.getByRole("button", { name: "Add group" }).click();
  const draft = page.getByLabel("Group name").last();
  await draft.fill("Renamed fast");
  await draft.blur();
  await page.getByRole("button", { name: "Move Renamed fast up" }).click();
  await sleep(4500);
  await release();
  const groups = need(await admin.from("groups").select("name").eq("list_id", listId).order("position"), "groups");
  check(groups.map((g) => g.name).join("|") === "Zeta first|Renamed fast|Alpha second", "rename and move during a slow group insert are saved");
  check((await notSaved().count()) === 0, "no failures shown in Settings");

  // The partner's rig, added while we're in Settings, shows when we come back.
  need(await admin.from("rigs").insert({ list_id: listId, name_raw: "2026 Partner Added 500", research_status: "pending" }), "partner rig");
  await toList();
  await card("Partner Added").waitFor({ timeout: 8000 }).catch(() => {});
  check((await card("Partner Added").count()) === 1, "fresh data shows the partner's new rig");
  check((await card("Slow Signal").count()) === 1, "our own rigs are still there");

  // Tour links typed in quick add are ours, so research can't replace them.
  await quickAdd("2026 Tour Owner 600", "https://www.tiktok.com/@d/video/600");
  await sleep(1500);
  const tourRig = (await rigRow("2026 Tour Owner 600")).id;
  const tourMeta = need(await admin.from("rig_field_meta").select("field, origin").eq("rig_id", tourRig).order("field"), "meta");
  check(
    JSON.stringify(tourMeta) === JSON.stringify([{ field: "name_raw", origin: "user" }, { field: "tour_urls", origin: "user" }]),
    "a quick-add tour link is marked as ours",
  );
  await quickAdd("2026 Partner Added 500", "https://www.tiktok.com/@d/video/501");
  await sleep(1500);
  const partnerId = (await rigRow("2026 Partner Added 500")).id;
  const partnerMeta = need(await admin.from("rig_field_meta").select("field").eq("rig_id", partnerId), "meta").map((m) => m.field);
  check(partnerMeta.includes("tour_urls"), "a tour link added to an existing rig is marked as ours");

  // Delete → Cancel returns to the edits as typed.
  await card("Tour Owner").getByRole("button", { name: "Edit" }).click();
  await page.locator("dialog[open] input[name=price]").fill("55555");
  await page.locator("dialog[open] textarea[name=verdict]").fill("Typed before cancelling.");
  await page.getByRole("button", { name: "Delete this rig…" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await sleep(300);
  check(
    (await page.locator("dialog[open] input[name=price]").inputValue()) === "55555" &&
      (await page.locator("dialog[open] textarea[name=verdict]").inputValue()) === "Typed before cancelling.",
    "edits survive Delete → Cancel",
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  await sleep(1200);
  const savedEdit = need(await admin.from("rigs").select("price, verdict").eq("id", tourRig).single(), "rig");
  check(Number(savedEdit.price) === 55555 && savedEdit.verdict === "Typed before cancelling.", "…and then save");
  await card("Tour Owner").getByRole("button", { name: "Edit" }).click();
  check((await page.locator("dialog[open] input[name=price]").inputValue()) === "55555", "reopening the sheet shows the saved values");
  await page.keyboard.press("Escape");

  // Edits share one save key per rig and each sends only what it changed:
  // a failed edit must not be dropped when a later edit of another field
  // replaces its save.
  const editField = async (field, value) => {
    await card("Tour Owner").getByRole("button", { name: "Edit" }).click();
    await page.locator(`dialog[open] input[name=${field}]`).fill(value);
    await page.getByRole("button", { name: "Save changes" }).click();
    await sleep(1200);
  };
  const tourRow = async () => need(await admin.from("rigs").select("price, location").eq("id", tourRig).single(), "rig");
  release = await intercept("rigs", "PATCH", fail500);
  await editField("price", "60000");
  check((await card("Tour Owner").getByRole("button", { name: /Not saved/ }).count()) === 1, "a failed edit shows its chip");
  await release();
  await editField("location", "Boise, ID");
  let row = await tourRow();
  check(
    Number(row.price) === 60000 && row.location === "Boise, ID",
    `a later edit saves the earlier failed one too (price ${row.price}, ${row.location})`,
  );
  check((await card("Tour Owner").getByRole("button", { name: /Not saved/ }).count()) === 0, "…and the chip clears");
  const priceMeta = need(
    await admin.from("rig_field_meta").select("origin").eq("rig_id", tourRig).eq("field", "price"),
    "meta",
  );
  check(priceMeta[0]?.origin === "user", "the earlier field is marked as ours too");

  // Both fail: one retry saves both.
  release = await intercept("rigs", "PATCH", fail500);
  await editField("price", "61000");
  await editField("location", "Reno, NV");
  await release();
  await card("Tour Owner").getByRole("button", { name: /Not saved/ }).click();
  await sleep(1500);
  row = await tourRow();
  check(Number(row.price) === 61000 && row.location === "Reno, NV", "one retry saves both failed edits");
  check((await notSaved().count()) === 0, "nothing left unsaved");

  // A failed insert survives fresh data, and the app-wide banner reports it anywhere.
  release = await intercept("rigs", "POST", fail500);
  await quickAdd("2026 Offline Add 700");
  await sleep(1000);
  check((await card("Offline Add").getByRole("button", { name: /Not saved/ }).count()) === 1, "a failed insert shows its chip");
  await toSettings();
  check(await banner().isVisible(), "the failure shows on another screen too");
  await toList();
  await sleep(800);
  check(
    (await card("Offline Add").count()) === 1 && (await card("Offline Add").getByRole("button", { name: /Not saved/ }).count()) === 1,
    "the unsaved rig and its chip survive fresh data",
  );
  check((await card("Slow Signal").count()) === 1, "other rigs still shown after the merge");
  await release();
  await banner().getByRole("button").click();
  await sleep(1500);
  check((await rigRow("2026 Offline Add 700")) !== null, "Retry in the banner saves it");
  check((await notSaved().count()) === 0, "banner and chip clear after the retry");

  // A save that fails after its screen is gone is still reported.
  await toSettings();
  release = await intercept("lists", "PATCH", async (route) => {
    await sleep(1000);
    await fail500(route);
  });
  await page.getByPlaceholder("e.g. Two adults").fill("Context typed right before leaving.");
  await toList(); // the blur save starts as Settings unmounts
  await sleep(2000);
  check(await banner().filter({ hasText: "1 change not saved" }).isVisible(), "a failure after leaving the screen is reported");
  await release();
  await banner().getByRole("button").click();
  await sleep(1200);
  const savedContext = need(await admin.from("lists").select("context").eq("id", listId).single(), "list").context;
  check(savedContext === "Context typed right before leaving.", "…and Retry saves it");

  // A delete in progress can't be dismissed, and its error never leaks into the next confirm.
  release = await intercept("rigs", "DELETE", async (route) => {
    await sleep(1200);
    await fail500(route);
  });
  await card("Offline Add").getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Delete this rig…" }).click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  await page.keyboard.press("Escape");
  await page.mouse.click(187, 20); // backdrop
  await sleep(1800);
  check(await page.getByText("Couldn't delete").isVisible(), "the confirm stays open during a delete and shows its error");
  await page.getByRole("button", { name: "Cancel" }).click();
  await release();
  await page.getByRole("button", { name: "Delete this rig…" }).click();
  check(!(await page.getByText("Couldn't delete").isVisible()), "a reopened confirm has no stale error");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");

  // Dragging from a field to outside the sheet doesn't close it.
  await page.getByRole("button", { name: "Add a rig" }).click();
  const nameField = page.getByPlaceholder("2026 Grand Design");
  await nameField.fill("Half typed name");
  const box = await nameField.boundingBox();
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 10, 30, { steps: 5 });
  await page.mouse.up();
  await sleep(300);
  check((await nameField.isVisible()) && (await nameField.inputValue()) === "Half typed name", "a drag ending outside keeps the sheet and its text");
  await page.mouse.click(187, 20);
  await sleep(300);
  check(!(await nameField.isVisible()), "a real backdrop tap still closes it");

  // Deleting a group counts only rigs that actually move (not Pass/Sold).
  const alpha = need(await admin.from("groups").select("id").eq("list_id", listId).eq("name", "Alpha second").single(), "group").id;
  const closed = need(
    await admin
      .from("rigs")
      .insert([
        { list_id: listId, name_raw: "Passed One", status: "Pass", research_status: "done" },
        { list_id: listId, name_raw: "Sold One", status: "Sold", research_status: "done" },
      ])
      .select("id"),
    "closed rigs",
  );
  need(await admin.from("rig_groups").insert(closed.map((r) => ({ rig_id: r.id, group_id: alpha, list_id: listId }))), "filings");
  await toSettings();
  await page.getByRole("button", { name: "Delete Alpha second" }).click();
  const confirmText = (await page.locator("dialog[open]").innerText()).replace(/\s+/g, " ");
  check(/1 rig in it moves/.test(confirmText), "the group delete count leaves out passed and sold rigs");
  await page.getByRole("button", { name: "Cancel" }).click();
  await toList();

  // Sections still open and close when the browser blocks storage.
  const blocked = await h.browser.newContext(PHONE);
  await blocked.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("QuotaExceededError");
    };
    Storage.prototype.getItem = () => {
      throw new DOMException("SecurityError");
    };
  });
  const bp = await h.signIn(blocked, user);
  await bp.locator("article:visible").first().waitFor();
  const header = bp.getByRole("button", { name: /Everything else/ });
  const states = [await header.getAttribute("aria-expanded")];
  await header.click();
  states.push(await header.getAttribute("aria-expanded"));
  await header.click();
  states.push(await header.getAttribute("aria-expanded"));
  check(states.join() === "true,false,true", "sections toggle with storage blocked");
  await blocked.close();

  // Side padding widens on desktop and stays narrow on phones.
  const wide = await h.browser.newContext({ viewport: { width: 1024, height: 800 } });
  const wp = await h.signIn(wide, user);
  const widePad = await wp.locator("main:visible").evaluate((m) => getComputedStyle(m).paddingLeft);
  const phonePad = await page.locator("main:visible").evaluate((m) => getComputedStyle(m).paddingLeft);
  check(widePad === "32px" && phonePad === "12px", `side padding: ${phonePad} on phones, ${widePad} on desktop`);
  await wide.close();
  await context.close();
}
