// Slice 4 at 375px: the price block on each card (the spec's loan cases),
// changing your own loan numbers, persistence, the payoff menu following the
// term, a bad APR, reset to list defaults, the layout rules, and a failed
// save on one list staying on that list (the save store is app-wide), and a
// change from another device reaching this one.
import { join } from "node:path";
import { PHONE, fail500, sleep } from "./helpers.mjs";

export default async function loan(h) {
  const { check, admin, need } = h;
  const user = await h.newUser("loan");
  const context = await h.browser.newContext(PHONE);
  const page = await h.signIn(context, user);
  const shot = (name) => page.screenshot({ path: join(h.artifacts, `loan-${name}.png`), fullPage: true });

  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  const listId = await h.listOf(user);
  const rig = (model, price) => ({
    list_id: listId,
    name_raw: `2026 Testline ${model}`,
    year: 2026,
    make: "Testline",
    model,
    price,
    research_status: "done",
  });
  need(
    await admin.from("rigs").insert([rig("Alpha", 66995), rig("Bravo", 74995), rig("Cash", 23339), rig("Asking", null)]),
    "insert rigs",
  );
  await page.reload();
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();

  const card = (model) => page.locator("article", { hasText: `Testline ${model}` });
  const text = async (model) => (await card(model).innerText()).replace(/\s+/g, " ");
  // The loan numbers live in a sheet, opened from the line in the band.
  const openLoan = async (p = page) => {
    if (await p.locator("dialog[open]").count()) return;
    await p.getByRole("button", { name: /Change loan numbers/ }).click();
    await p.getByLabel(/^Down/i).waitFor();
  };
  const prefsRow = async () =>
    need(await admin.from("user_list_prefs").select("*").eq("user_id", user.id).eq("list_id", listId), "prefs").at(0) ?? null;

  // ---- the spec's cases, at the list defaults ----
  let alpha = await text("Alpha");
  check(alpha.includes("$459/mo") && alpha.includes("$18,047 interest"), "$66,995: $459/mo, $18,047 interest");
  check(alpha.includes("Paid off in 5 yr: $759/mo (+$300) · saves $9,502"), "$66,995: payoff line");
  check(alpha.includes("$30k down · 8.5% · 10 yr"), "assumptions line");
  const bravo = await text("Bravo");
  check(
    bravo.includes("$558/mo") && bravo.includes("$21,950 interest") && bravo.includes("$923/mo (+$365) · saves $11,556"),
    "$74,995: $558/mo, $21,950, payoff $923 (+$365) saves $11,556",
  );
  check((await text("Cash")).includes("Pay cash, no loan"), "$23,339: pay cash, no loan");
  check(!(await text("Asking")).includes("/mo"), "no price: no loan math");
  check((await prefsRow()) === null, "no prefs row until you change something");
  await shot("1-defaults");

  // ---- change your numbers ----
  const band = (await page.getByRole("button", { name: /Change loan numbers/ }).innerText()).replace(/\s+/g, " ");
  check(band.includes("$30k down · 8.5% · 10 yr · pay off in 5 yr"), `the band shows your loan numbers (${band})`);
  await openLoan();
  check(
    (await page.getByRole("status").filter({ hasText: "Cheapest rig" }).innerText()).includes("$23.3k: pay cash, no loan"),
    "the sheet shows what the numbers mean for the cheapest rig",
  );
  await page.getByLabel(/^Down/i).selectOption({ label: "$20k" });
  const apr = page.getByLabel(/^APR/i);
  await apr.fill("0");
  await apr.press("Enter");
  await sleep(1200);
  alpha = await text("Alpha");
  check(alpha.includes("$392/mo") && alpha.includes("$0 interest"), `0% at $20k down: P/n (${alpha.match(/\$[\d,]+\/mo/)?.[0]})`);
  check(alpha.includes("$20k down · 0% · 10 yr"), "assumptions follow the change");
  let row = await prefsRow();
  check(row && Number(row.down) === 20000 && Number(row.apr) === 0 && row.term_years === 10 && row.payoff_years === 5, "prefs row saved");

  // A term not longer than the payoff year drops the payoff.
  await page.getByLabel(/^Term/i).selectOption({ label: "5 yr" });
  const payoff = page.getByLabel(/^Pay off in/i);
  check((await payoff.inputValue()) === "0", "term 5 with payoff 5 → payoff none");
  const offered = await payoff.locator("option").allInnerTexts();
  check(offered.join("|") === "None|1 yr|2 yr|3 yr|4 yr", `payoff menu shorter than term (${offered.join(", ")})`);
  check(!(await text("Alpha")).includes("Paid off in"), "no payoff line when none");

  // A bad APR isn't saved.
  await apr.fill("45");
  await apr.press("Enter");
  check(await page.getByRole("alert").filter({ hasText: "0 to 30" }).isVisible(), "APR out of range: says so");
  await sleep(800);
  check(Number((await prefsRow()).apr) === 0, "bad APR not saved");
  await apr.fill("7.25");
  await apr.blur();
  await sleep(1200);

  // ---- persists across a reload ----
  await page.reload();
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  check((await text("Alpha")).includes("$20k down · 7.25% · 5 yr"), "your numbers survive a reload");
  check((await page.getByText(/not saved/i).count()) === 0, "no failed saves");

  // ---- layout ----
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, `no horizontal scroll (${overflow}px)`);
  await openLoan();
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("input, select")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).length,
  );
  check(small === 0, "loan inputs ≥ 16px");
  const aprMode = await apr.getAttribute("inputmode");
  check(aprMode === "decimal", "APR uses the decimal keyboard");
  await shot("2-custom");

  // ---- reset ----
  // Rejected text in the APR box mustn't survive a reset (same APR or not).
  await apr.fill("abc");
  await apr.blur();
  check(await page.getByRole("alert").filter({ hasText: "0 to 30" }).isVisible(), "rejected APR text shows its error");
  await page.getByRole("button", { name: "Reset to list defaults" }).click();
  await sleep(1200);
  check((await apr.inputValue()) === "8.5", `reset clears rejected APR text (${await apr.inputValue()})`);
  check(!(await page.getByRole("alert").filter({ hasText: "0 to 30" }).isVisible()), "reset clears the APR error");
  check((await text("Alpha")).includes("$30k down · 8.5% · 10 yr"), "reset: back to list defaults");
  row = await prefsRow();
  check(row?.custom === false, "reset marks your row as following the defaults");
  check(!(await page.getByRole("button", { name: "Reset to list defaults" }).isVisible()), "reset hides once at defaults");

  // ---- a failed save stays with its own list ----
  const other = need(await admin.from("lists").insert({ name: "Second list" }).select("id").single(), "second list").id;
  need(await admin.from("list_members").insert({ list_id: other, user_id: user.id, role: "owner" }), "join second list");
  // Client-side navigation, as a Link would do: a full load would wipe the
  // tab's save store (the very thing under test).
  const go = async (id) => {
    await page.evaluate((href) => window.next.router.push(href), `/?list=${id}`);
    await page.waitForURL((url) => url.searchParams.get("list") === id);
    await page.locator("article", { hasText: "Testline" }).first().waitFor({ state: id === listId ? "visible" : "detached" });
    await sleep(500);
  };
  const loanChip = page.getByRole("button", { name: "Loan numbers not saved · Retry" });
  const banner = page.getByRole("button", { name: /change(s)? not saved · Retry/ });
  const prefsOf = async (id) =>
    need(await admin.from("user_list_prefs").select("down, custom").eq("user_id", user.id).eq("list_id", id), "prefs").at(0) ?? null;

  const pattern = "**/rest/v1/user_list_prefs**";
  await page.route(pattern, (route) =>
    route.request().method() === "POST" && route.request().postData()?.includes(listId) ? fail500(route) : route.continue(),
  );
  await openLoan();
  await page.getByLabel(/^Down/i).selectOption({ label: "$20k" });
  await sleep(1200);
  check(await loanChip.isVisible(), "list A: failed loan save shows its chip");

  await go(other);
  check(await page.getByRole("heading", { name: "Second list" }).isVisible(), "switched to list B in the same tab");
  check(!(await loanChip.isVisible()), "list B doesn't show list A's loan chip");
  check(await banner.isVisible(), "the app-wide banner still reports A's unsaved change");
  await openLoan();
  await page.getByLabel(/^Down/i).selectOption({ label: "$15k" });
  await sleep(1500);
  check(Number((await prefsOf(other))?.down) === 15000, "list B's own change saves");
  check(await banner.isVisible(), "B's successful save doesn't clear A's failure");
  check((await prefsOf(listId))?.custom === false, "A's change still unsaved (outage)");

  await page.unroute(pattern);
  await go(listId);
  check(await loanChip.isVisible(), "back on list A: its chip is still there");
  check((await text("Alpha")).includes("$20k down"), "A still shows the unsaved $20k");
  await loanChip.click();
  await sleep(1500);
  const saved = await prefsOf(listId);
  check(Number(saved?.down) === 20000 && saved?.custom === true, "retry saves A's numbers (not B's)");
  check(!(await banner.isVisible()), "banner clears once everything saved");

  // ---- a change on another device reaches this one ----
  // This phone wrote $20k (above). The "laptop" then sets $40k; back on the
  // phone, coming back to the list must show $40k, not stay on its own $20k.
  const laptop = await h.browser.newContext(PHONE);
  const laptopPage = await h.signIn(laptop, user);
  await laptopPage.goto(`${h.base}/?list=${listId}`); // this user is in two lists now
  await laptopPage.getByRole("heading", { name: "Our rigs" }).waitFor();
  await openLoan(laptopPage);
  await laptopPage.getByLabel(/^Down/i).selectOption({ label: "$40k" });
  await sleep(1500);
  check(Number((await prefsOf(listId))?.down) === 40000, "laptop's change saved");
  await laptop.close();

  await go(other);
  await go(listId);
  check((await text("Alpha")).includes("$40k down"), "the phone picks up the laptop's newer numbers");
  check(Number((await prefsOf(listId))?.down) === 40000, "and doesn't write its old ones back");

  await context.close();
}
