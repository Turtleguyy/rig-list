// Slice 3 end to end at 375px: settings (context, criteria, groups), quick add
// with the duplicate check, card controls, the edit sheet, notes, sort and
// sections, layout rules (no sideways scroll, inputs ≥ 16px), persistence,
// and delete behind a confirm. Test data is generic (the repo is public).
import { join } from "node:path";
import { PHONE, sleep } from "./helpers.mjs";

export default async function walkthrough(h) {
  const { check, admin } = h;
  const user = await h.newUser("walk");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const shot = (name, fullPage = true) => page.screenshot({ path: join(h.artifacts, `walkthrough-${name}.png`), fullPage });

  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  const listId = await h.listOf(user);
  check(await page.getByText("Tell the AI what matters to you").isVisible(), "empty-criteria prompt shows");
  await shot("1-empty");

  // ---- settings ----
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "List settings" }).waitFor();
  const contextBox = page.getByPlaceholder("e.g. Two adults");
  await contextBox.fill("Two adults living full-time; one works remotely.");
  await contextBox.blur();
  for (const [name, kind] of [
    ["Second bedroom", "Must-have"],
    ["Office space", "Must-have"],
    ["Washer / dryer", "Nice to have"],
  ]) {
    await page.getByRole("radio", { name: kind }).last().click();
    await page.getByPlaceholder("New criterion").fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  for (const g of ["Top list", "Two bedrooms"]) {
    await page.getByPlaceholder("New group").fill(g);
    await page.getByRole("button", { name: "Add group" }).click();
  }
  // Quick ↑ then ↓: the order must still land as shown.
  await page.getByRole("button", { name: "Move Two bedrooms up" }).click();
  await page.getByRole("button", { name: "Move Two bedrooms down" }).click();
  await sleep(1500);
  check((await page.getByText(/not saved/i).count()) === 0, "settings saved with no failures");
  await shot("2-settings");

  // ---- quick add ----
  await page.getByRole("link", { name: "← Back to the list" }).click();
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  check(!(await page.getByText("Tell the AI what matters to you").isVisible()), "prompt gone once criteria exist");

  const add = async (name, tour, price) => {
    await page.getByRole("button", { name: "Add a rig" }).click();
    await page.getByPlaceholder("2026 Grand Design").fill(name);
    if (tour) await page.getByPlaceholder("TikTok or YouTube link").fill(tour);
    if (price) await page.getByPlaceholder("$").fill(price);
    await page.getByRole("button", { name: "Add rig" }).click();
    await sleep(800);
  };
  const cards = () => page.locator("article:visible");
  await add("2026 Grand Design Solitude 414LJMJ", "https://www.tiktok.com/@d/video/1", "$74,995");
  await add("2025 Testline Ridge 395DS", null, "66995");
  await add("2026 Sample Coach 3610", null, null);
  check((await cards().count()) === 3, "three cards after quick add");

  await add("2026 grand design solitude 414-ljmj", "youtube.com/watch?v=abc", null);
  check(await page.getByRole("status").filter({ hasText: "Added the tour link" }).isVisible(), "duplicate name: tour link added, toast shown");
  check((await cards().count()) === 3, "duplicate name didn't add a card");
  await add("Something else", "https://tiktok.com/@d/video/1?is_from_webapp=1", null);
  check(await page.getByRole("status").filter({ hasText: "already on this rig" }).isVisible(), "duplicate tour link: says so");
  check((await cards().count()) === 3, "duplicate tour link didn't add a card");

  const titles = await page.locator("article:visible h3").allInnerTexts();
  check(
    titles.join("|") === "2025 Testline Ridge 395DS|2026 Grand Design Solitude 414LJMJ|2026 Sample Coach 3610",
    `sort: cheapest first, no price last (${titles.join(" | ")})`,
  );

  // ---- card controls ----
  const solitude = page.locator("article:visible", { hasText: "Solitude" });
  await solitude.getByLabel("Group").selectOption({ label: "Top list" });
  await solitude.getByLabel("Status").selectOption("Favorite");
  await sleep(500);
  await solitude.getByRole("button", { name: /Second bedroom/ }).click();
  await page.getByRole("radio", { name: "No", exact: true }).click();
  await page.getByPlaceholder("e.g. Rear bunk room").fill("Loft only, no door");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  check(await solitude.getByText("fails a must").isVisible(), "a must marked ✖ is loud on the card");

  await solitude.getByRole("button", { name: "Edit" }).click();
  const field = (sel) => page.locator(`dialog[open] ${sel}`);
  await field("input[name=length_ft]").fill("44.5");
  await field("input[name=dry_weight_lb]").fill("14,200");
  await field("select[name=truck_class]").selectOption("1-ton dually");
  await field("textarea[name=verdict]").fill(
    "Huge rig with a great kitchen layout for the price. The second bedroom is only a loft, which fails a must, and it needs a dually.",
  );
  await field("select[name=tone]").selectOption("no");
  await field("input[name=sleeps]").fill("6.5");
  await page.getByRole("button", { name: "Save changes" }).click();
  check(await page.getByText("Whole number, please.").isVisible(), "edit sheet rejects a fractional 'sleeps'");
  await field("input[name=sleeps]").fill("6");
  await page.getByRole("button", { name: "Save changes" }).click();
  await sleep(800);
  check(await solitude.getByText("15,700 lb").isVisible(), "loaded est. = dry + 1,500 lb");

  const ridge = page.locator("article:visible", { hasText: "Ridge" });
  await ridge.locator("summary", { hasText: "Notes" }).click();
  await ridge.getByPlaceholder("What did you notice?").fill("Stairs to the loft are steep.");
  await ridge.getByPlaceholder("What did you notice?").blur();
  await page.locator("article:visible", { hasText: "Sample Coach" }).getByLabel("Status").selectOption("Pass");
  await sleep(1200);
  check((await page.getByText(/not saved/i).count()) === 0, "card edits saved with no failures");

  // ---- layout rules at 375px ----
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    smallInputs: [...document.querySelectorAll("input, select, textarea")]
      .filter((el) => el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => el.outerHTML.slice(0, 80)),
    smallTargets: [...document.querySelectorAll("main button, main a, main select, main summary")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        // Inline links in a title or inside open details text are exempt.
        return r.width > 0 && r.height < 44 && !el.closest("article h3") && !el.closest("details > summary + *");
      })
      .map((el) => `${el.tagName} "${el.textContent.trim().slice(0, 30)}"`),
  }));
  check(layout.scrollWidth <= 375, `no horizontal scroll (page is ${layout.scrollWidth}px wide)`);
  check(layout.smallInputs.length === 0, `inputs ≥ 16px (no zoom on focus) ${layout.smallInputs.join(", ")}`);
  check(layout.smallTargets.length === 0, `tap targets ≥ 44px tall ${layout.smallTargets.join(", ")}`);
  await shot("3-list");

  // ---- persisted after reload ----
  // A reload cancels saves still in flight (Playwright skips the app's
  // "unsaved changes" prompt), so first wait until the database has them all.
  const saved = async () => {
    const rigs = h.need(await admin.from("rigs").select("id, name_raw, status, verdict").eq("list_id", listId), "rigs");
    const sol = rigs.find((r) => r.name_raw.includes("Solitude"));
    const coach = rigs.find((r) => r.name_raw.includes("Sample Coach"));
    if (!sol || sol.status !== "Favorite" || !sol.verdict || coach?.status !== "Pass") return false;
    const [groups, crit, notes] = await Promise.all([
      admin.from("rig_groups").select("rig_id").eq("rig_id", sol.id),
      admin.from("rig_criteria").select("note").eq("rig_id", sol.id),
      admin.from("rig_notes").select("body").in("rig_id", rigs.map((r) => r.id)),
    ]);
    return (
      groups.data?.length === 1 &&
      crit.data?.some((c) => c.note === "Loft only, no door") &&
      notes.data?.some((n) => n.body === "Stairs to the loft are steep.")
    );
  };
  let landed = false;
  for (const until = Date.now() + 15_000; !landed && Date.now() < until; ) {
    landed = await saved();
    if (!landed) await sleep(300);
  }
  check(landed, "card edits reached the database");
  await page.reload();
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  const sections = (await page.locator("main:visible section > h2").allTextContents()).map((s) => s.replace(/\s+/g, " "));
  check(sections[0]?.includes("Top list") && sections.at(-1)?.includes("Passed & sold"), `groups first, Passed & sold last (${sections.join(" / ")})`);
  check(!(await page.locator("article:visible", { hasText: "Sample Coach" }).isVisible()), "Passed & sold starts collapsed");
  check(await page.getByText("Loft only, no door").isVisible(), "criterion note persisted");
  check(await page.getByText("Huge rig with a great kitchen").isVisible(), "verdict persisted");
  const summary = (await page.getByRole("list", { name: "Summary" }).innerText()).replace(/\s+/g, " ");
  const byGroup = (await page.getByRole("list", { name: "Active rigs by group" }).innerText()).replace(/\s+/g, " ");
  check(
    /\$67k Lowest price/i.test(summary) && /2 of 3 Active/i.test(summary) && /1 Favorite\b/i.test(summary) && /Top list 1/.test(byGroup) && /Two bedrooms 0/.test(byGroup),
    `summary header (${summary} | ${byGroup})`,
  );
  check((await solitude.getByRole("link", { name: /Tour/ }).count()) === 2, "duplicate add appended the second tour link");

  await page.getByRole("button", { name: /Everything else/ }).click();
  await page.reload();
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  await sleep(300);
  check(!(await ridge.isVisible()), "a collapsed section stays collapsed after reload");
  await page.getByRole("button", { name: /Everything else/ }).click();

  // ---- delete behind a confirm ----
  await page.getByRole("button", { name: /Passed & sold/ }).click();
  await page.locator("article:visible", { hasText: "Sample Coach" }).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Delete this rig…" }).click();
  check(await page.getByText("“2026 Sample Coach 3610”").isVisible(), "the delete confirm names the rig");
  await shot("4-confirm", false);
  await page.getByRole("button", { name: "Delete for good" }).click();
  let left = await cards().count();
  for (const until = Date.now() + 10_000; left !== 2 && Date.now() < until; left = await cards().count()) await sleep(250);
  check(left === 2, "rig deleted");
  // The screen drops the card at once; give the delete itself time to land.
  for (const until = Date.now() + 10_000; Date.now() < until; await sleep(300)) {
    const { count } = await admin.from("rigs").select("id", { count: "exact", head: true }).eq("list_id", listId);
    if (count === 2) break;
  }

  const rows = h.need(await admin.from("rigs").select("name_raw, status, price, length_ft, truck_class").eq("list_id", listId), "rigs");
  const solitudeRow = rows.find((r) => r.name_raw.includes("Solitude"));
  check(
    rows.length === 2 && solitudeRow?.status === "Favorite" && Number(solitudeRow.length_ft) === 44.5 && solitudeRow.truck_class === "1-ton dually",
    "the database matches the screen",
  );

  for (const [name, open] of [
    ["5-edit", () => solitude.getByRole("button", { name: "Edit" }).click()],
    ["6-criterion", () => solitude.getByRole("button", { name: /Second bedroom/ }).click()],
    ["7-quick-add", () => page.getByRole("button", { name: "Add a rig" }).click()],
  ]) {
    await open();
    await sleep(600);
    await shot(name, false);
    await page.keyboard.press("Escape");
  }
  await context.close();
}
