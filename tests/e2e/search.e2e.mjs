// Quick search, in a real browser at 375px:
//   - typing filters the list as you go, and says how many match;
//   - it finds a rig by its notes, and in Passed & sold (folded away);
//   - no match says so; × clears it and the list comes back as it was;
//   - the compact bar's search button brings the field back after scrolling;
//   - "/" goes to search on a keyboard.
import { PHONE, sleep } from "./helpers.mjs";

export default async function search(h) {
  const { check, admin, need } = h;
  const user = await h.newUser("search");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const listId = await h.listOf(user);

  const names = [
    ["2026 Searchable Alpha 414LJMJ", "New", "Denver, CO"],
    ["2025 Searchable Bravo 390", "Favorite", "Boise, ID"],
    ["2024 Searchable Charlie 310", "Sold", "Mesa, AZ"],
    ...Array.from({ length: 6 }, (_, i) => [`2023 Filler Rig ${i + 1}`, "New", "Reno, NV"]),
  ];
  const rows = need(
    await admin
      .from("rigs")
      .insert(names.map(([name_raw, status, location]) => ({ list_id: listId, name_raw, status, location, research_status: "done" })))
      .select("id, name_raw"),
    "rigs",
  );
  const bravo = rows.find((r) => r.name_raw.includes("Bravo")).id;
  need(await admin.from("rig_notes").insert({ rig_id: bravo, author_id: user.id, body: "Huge pantry, steep stairs." }), "note");
  await page.reload();

  const box = page.getByRole("searchbox", { name: "Search rigs" });
  const cards = page.locator("article:visible");
  const status = page.getByRole("status").filter({ hasText: /rig|match/ });
  await box.waitFor();
  const all = await cards.count();
  check(all === 8, `the list shows its active rigs (${all})`); // Charlie is under Passed & sold, folded

  await box.fill("alpha");
  await sleep(300);
  check((await cards.count()) === 1 && (await cards.first().innerText()).includes("Searchable Alpha"), "typing filters as you go");
  check((await status.innerText()) === "1 of 9 rigs", "…and says how many match");

  await box.fill("414");
  await sleep(300);
  check((await cards.count()) === 1, "part of a floorplan code finds it");

  await box.fill("pantry");
  await sleep(300);
  check((await cards.count()) === 1 && (await cards.first().innerText()).includes("Searchable Bravo"), "finds a rig by its notes");

  await box.fill("charlie");
  await sleep(300);
  check((await cards.count()) === 1 && (await cards.first().innerText()).includes("Searchable Charlie"), "finds one in Passed & sold, though it's folded");

  await box.fill("searchable denver");
  await sleep(300);
  check((await cards.count()) === 1, "every word must match");

  await box.fill("zeppelin");
  await sleep(300);
  check((await cards.count()) === 0 && (await status.innerText()).includes("No rigs match “zeppelin”"), "no match says so");

  await page.getByRole("button", { name: "Clear search" }).click();
  await sleep(300);
  check((await cards.count()) === all && (await box.inputValue()) === "", "× clears it, and the list is as it was (Passed & sold folded again)");

  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  check(width <= 375, `no horizontal scroll with search (${width}px)`);
  const fontSize = await box.evaluate((el) => getComputedStyle(el).fontSize);
  check(fontSize === "16px", "16px text: no zoom on focus");

  // Scrolled down: the compact bar's search button brings the field back.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const barSearch = page.getByRole("button", { name: "Search rigs" });
  await barSearch.waitFor({ state: "visible", timeout: 5000 });
  await barSearch.click();
  await sleep(800);
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  const inView = await box.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  });
  check(focused === "Search rigs" && inView, "the compact bar's search goes to the field");
  await context.close();

  // A keyboard: "/" goes to search.
  const desk = await h.browser.newContext({ viewport: { width: 1280, height: 900 } });
  const deskPage = await h.signIn(desk, user);
  await deskPage.getByRole("searchbox", { name: "Search rigs" }).waitFor();
  await deskPage.locator("body").click({ position: { x: 5, y: 600 } });
  await deskPage.keyboard.press("/");
  await deskPage.keyboard.type("bravo");
  check((await deskPage.getByRole("searchbox", { name: "Search rigs" }).inputValue()) === "bravo", '"/" goes to search');
  await desk.close();
}
