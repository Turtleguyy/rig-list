// Slice 7 phone pass: the "Mobile is the product" checklist, as far as a
// machine can check it, on every screen and every sheet:
//   - no sideways overflow or scrolling, with worst-case data (long unbroken
//     names, long URLs, every research state at once);
//   - tap targets ≥ 44×44 px that don't overlap their neighbors;
//   - inputs ≥ 16px with the right keyboards; bottom-anchored fixed UI clear
//     of the home indicator;
//   - iPhone on WebKit (light, then dark + reduced motion), a 360px Android and
//     a 412px Pixel on Chrome;
//   - empty states, a Slow 3G first load (skeleton first), and Add to Home
//     Screen (manifest, icons, viewport).
// It doesn't replace the real-phone check (SPEC.md, slice 7); it keeps what
// a real phone found from coming back.
import { join } from "node:path";
import { devices, webkit } from "playwright-core";
import { sleep } from "./helpers.mjs";

const LONG_URL =
  "https://www.example-rv-dealer.com/inventory/new/2026-testline-solitude-414ljmj-fifth-wheel-stock-number-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789?utm_source=research&utm_medium=listing";
const LONG_WORD = "414LJMJSUPERLONGMODELNAMEWITHNOBREAKSATALL";

const SETUPS = [
  { name: "iphone", engine: "webkit", device: devices["iPhone 13 Mini"], scheme: "light" },
  { name: "iphone-dark", engine: "webkit", device: devices["iPhone 13 Mini"], scheme: "dark", reducedMotion: "reduce" },
  { name: "android-360", engine: "chrome", device: devices["Galaxy S8"], scheme: "light" },
  { name: "pixel-dark", engine: "chrome", device: devices["Pixel 7"], scheme: "dark" },
];

export default async function phonePass(h) {
  const { admin, need } = h;
  const user = await h.newUser("phone");

  // The user's own list is made on first sign-in; sign in once to create it.
  {
    const warm = await h.browser.newContext(devices["Pixel 7"]);
    const page = await h.signIn(warm, user);
    await page.getByRole("heading", { name: "Our rigs" }).waitFor();
    await warm.close();
  }
  const listId = await h.listOf(user);
  await seed(h, listId, user.id);
  const invite = need(await admin.from("list_invites").insert({ list_id: listId }).select("token").single(), "invite");

  let wk = null;
  try {
    wk = await webkit.launch();
  } catch {
    console.log("  SKIP  WebKit setups (run `npx playwright-core install webkit` to include them)");
  }

  for (const setup of SETUPS) {
    const browser = setup.engine === "webkit" ? wk : h.browser;
    if (!browser) continue;
    console.log(`  -- ${setup.name}`);
    const options = {
      ...setup.device,
      colorScheme: setup.scheme,
      reducedMotion: setup.reducedMotion ?? "no-preference",
      // WebKit can't intercept requests a service worker makes, and the
      // not-saved check fakes an outage. (offline.e2e.mjs covers the worker.)
      serviceWorkers: "block",
    };
    delete options.defaultBrowserType;
    await passOne(h, browser, options, setup, { user, invite: invite.token });
  }
  await wk?.close();

  await emptyState(h);
  await slowFirstLoad(h, user);
  await installable(h);
}

async function passOne(h, browser, options, setup, { user, invite }) {
  const { check } = h;
  const tag = setup.name;
  const width = options.viewport.width;
  const shot = (page, name, fullPage = true) =>
    page.screenshot({ path: join(h.artifacts, `phone-${tag}-${name}.png`), fullPage });

  // ---- signed out: sign-in, a live invite, a dead invite ----
  const out = await browser.newContext(options);
  const anon = await out.newPage();
  anon.on("pageerror", (e) => check(false, `${tag}: page error: ${e.message}`));
  for (const [name, path, heading] of [
    ["login", "/login", "Rig List"],
    ["invite", `/invite/${invite}`, null],
    ["invite-dead", "/invite/not-a-real-token-0000", null],
  ]) {
    await anon.goto(h.base + path);
    await (heading ? anon.getByRole("heading", { name: heading }) : anon.locator("h1").first()).waitFor();
    await sleep(300);
    report(check, `${tag} ${name}`, await anon.evaluate(audit), width);
    if (name === "login") await shot(anon, name, false);
  }
  await out.close();

  // ---- the list, every section and fold open ----
  const context = await browser.newContext(options);
  const page = await h.signIn(context, user);
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  await page.locator("article").first().waitFor();
  await openEverything(page);
  report(check, `${tag} list`, await page.evaluate(audit), width);
  await shot(page, "list");

  if (setup.scheme === "dark") {
    const look = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      scheme: getComputedStyle(document.documentElement).colorScheme,
      select: [...document.querySelectorAll("select")].map((el) => getComputedStyle(el).colorScheme),
    }));
    check(isDark(look.bg), `${tag}: dark background follows the system (${look.bg})`);
    check(
      /dark/.test(look.scheme) && look.select.every((v) => /dark/.test(v)),
      `${tag}: native controls follow the system theme (color-scheme: ${look.scheme}; selects: ${[...new Set(look.select)]})`,
    );
  }
  if (setup.reducedMotion === "reduce") {
    const moving = await page.evaluate(() =>
      [...document.querySelectorAll("*")].filter((el) => {
        const s = getComputedStyle(el);
        return s.animationName !== "none" && parseFloat(s.animationDuration) > 0.05;
      }).length,
    );
    check(moving === 0, `${tag}: reduced motion stops animations (${moving} moving)`);
  }

  // ---- every sheet ----
  const dense = page.locator("article", { hasText: LONG_WORD });
  const sheets = [
    ["quick-add", () => page.getByRole("button", { name: "Add a rig" }).click()],
    ["loan", () => page.getByRole("button", { name: /Change loan numbers/ }).click()],
    ["edit", () => dense.getByRole("button", { name: "Edit", exact: true }).click()],
    ["measure", () => dense.getByRole("button", { name: /Measure/ }).first().click()],
    ["criterion", () => dense.getByRole("button", { name: /Second bedroom/ }).click()],
    ["source", () => dense.getByRole("button", { name: /\$74,995/ }).click()],
    ["detail", () => dense.getByRole("button", { name: /Fresh 87 gal/ }).first().click()],
    ["highlight", () => dense.getByRole("list", { name: "From our notes" }).getByRole("button", { name: /Soft spot/ }).click()],
  ];
  for (const [name, open] of sheets) {
    await open();
    await page.locator("dialog[open]").last().waitFor();
    await sleep(350); // the slide-up
    report(check, `${tag} ${name} sheet`, await page.evaluate(audit), width);
    if (name === "edit") {
      await shot(page, `sheet-${name}`, false);
      await page.getByRole("button", { name: "Delete this rig…" }).click();
      await page.getByRole("button", { name: "Delete for good" }).waitFor();
      await sleep(350);
      report(check, `${tag} delete confirm`, await page.evaluate(audit), width);
      await page.getByRole("button", { name: "Cancel" }).click();
      await sleep(200);
    }
    if (name === "measure") await shot(page, `sheet-${name}`, false);
    // Close whatever is still open (the edit sheet stays under its confirm).
    for (let i = 0; i < 3 && (await page.locator("dialog[open]").count()); i++) {
      await page.keyboard.press("Escape");
      await sleep(200);
    }
    check((await page.locator("dialog[open]").count()) === 0, `${tag} ${name} sheet closes`);
  }

  // A failed save: the chip and the app-wide banner, beside the "+".
  await page.route("**/rest/v1/rigs?**", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"test outage"}' })
      : route.continue(),
  );
  await dense.getByLabel("Status").selectOption("Seen");
  await dense.getByRole("button", { name: /Not saved/ }).waitFor();
  report(check, `${tag} not-saved chip`, await page.evaluate(audit), width);
  await shot(page, "not-saved", false);
  await page.unroute("**/rest/v1/rigs?**");
  await dense.getByRole("button", { name: /Not saved/ }).click();
  await dense.getByRole("button", { name: /Not saved/ }).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
  check((await dense.getByRole("button", { name: /Not saved/ }).count()) === 0, `${tag}: Retry clears the chip`);
  // Leave the rig as it was for the next setup, and make sure it landed.
  await dense.getByLabel("Status").selectOption("New");
  let reset = false;
  for (const until = Date.now() + 10_000; !reset && Date.now() < until; await sleep(250)) {
    const row = await h.admin.from("rigs").select("status").eq("name_raw", `2026 Testline Solitude ${LONG_WORD}`).single();
    reset = row.data?.status === "New" && (await page.getByRole("button", { name: /Not saved/ }).count()) === 0;
  }
  check(reset, `${tag}: status back to New, saved`);

  // ---- settings ----
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "List settings" }).waitFor();
  await sleep(300);
  report(check, `${tag} settings`, await page.evaluate(audit), width);
  await shot(page, "settings");
  await context.close();
}

/** A brand-new list: nothing in it yet, and it says what to do. */
async function emptyState(h) {
  const { check } = h;
  const fresh = await h.newUser("phone-empty");
  const context = await h.browser.newContext(devices["Galaxy S8"]);
  const page = await h.signIn(context, fresh);
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  await h.listOf(fresh);
  check(await page.getByText("No rigs yet. Tap + to add one.").isVisible(), "empty list says how to add a rig");
  check(await page.getByText("Tell the AI what matters to you").isVisible(), "empty list asks what matters");
  report(check, "empty list", await page.evaluate(audit), 360);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "List settings" }).waitFor();
  report(check, "empty settings", await page.evaluate(audit), 360);
  await page.screenshot({ path: join(h.artifacts, "phone-empty-settings.png"), fullPage: true });
  await context.close();
}

/**
 * Slow 3G (DevTools' preset: 2 s latency, 500 kbit/s), cold: the skeleton
 * paints first, the list follows, and nothing waits on a blank screen.
 */
async function slowFirstLoad(h, user) {
  const { check } = h;
  const context = await h.browser.newContext({ ...devices["Galaxy S8"], serviceWorkers: "block" });
  const page = await h.signIn(context, user);
  await page.getByRole("heading", { name: "Our rigs" }).waitFor();
  // Chrome 147 ignores CDP's emulateNetworkConditions, so throttle by hand.
  // The page itself streams (that's what lets the skeleton paint early);
  // everything else arrives whole after its latency and transfer time.
  // (Routing also turns off the HTTP cache: a cold load.)
  const bytesPerSecond = (500 * 1024) / 8;
  await context.route("**/*", async (route) => {
    await sleep(2000);
    if (route.request().resourceType() === "document") return route.continue();
    const response = await route.fetch().catch(() => null);
    if (!response) return route.abort().catch(() => {});
    const body = await response.body();
    await sleep((body.length / bytesPerSecond) * 1000);
    await route.fulfill({ response, body }).catch(() => {});
  });
  const t0 = Date.now();
  void page.goto(h.base + "/").catch(() => {});
  let firstPaint = null;
  let cards = null;
  let sawSkeleton = false;
  while (Date.now() - t0 < 90_000) {
    const state = await page
      .evaluate(() => ({
        skeleton: !!document.querySelector('[aria-label="Loading your list"]'),
        cards: !!document.querySelector("article"),
      }))
      .catch(() => ({ skeleton: false, cards: false }));
    if (state.skeleton) sawSkeleton = true;
    if ((state.skeleton || state.cards) && firstPaint === null) firstPaint = Date.now() - t0;
    if (state.cards) {
      cards = Date.now() - t0;
      break;
    }
    await sleep(50);
  }
  // Tappable = hydrated: the "+" opens its sheet.
  let tappable = null;
  while (cards !== null && Date.now() - t0 < 120_000) {
    await page.getByRole("button", { name: "Add a rig" }).click({ timeout: 5000 }).catch(() => {});
    if (await page.locator("dialog[open]").count()) {
      tappable = Date.now() - t0;
      break;
    }
    await sleep(250);
  }
  console.log(`  INFO  Slow 3G, cold: first paint ${firstPaint} ms, cards ${cards} ms, tappable ${tappable} ms`);
  check(sawSkeleton, "Slow 3G: a skeleton shows while the list loads");
  check(cards !== null, "Slow 3G: the list loads");
  check(tappable !== null, "Slow 3G: the list becomes tappable");
  await context.close();
}

/** Add to Home Screen: a manifest with icons, an apple-touch-icon, a viewport that allows zoom. */
async function installable(h) {
  const { check } = h;
  const html = await (await fetch(`${h.base}/login`)).text();
  const href = html.match(/<link[^>]+rel="manifest"[^>]+href="([^"]+)"/)?.[1] ?? html.match(/<link[^>]+href="([^"]+)"[^>]+rel="manifest"/)?.[1];
  check(!!href, "the page links a web app manifest");
  const manifest = href ? await (await fetch(new URL(href, h.base))).json() : {};
  check(manifest.display === "standalone" && manifest.start_url === "/", "manifest opens full-screen at the list");
  const sizes = new Set();
  for (const icon of manifest.icons ?? []) {
    const stated = Number(/^(\d+)x\d+$/.exec(icon.sizes ?? "")?.[1]);
    const res = await fetch(new URL(icon.src, h.base));
    const buf = Buffer.from(await res.arrayBuffer());
    // PNG header: the width is at bytes 16–19.
    const png = buf.length >= 24 && buf.toString("latin1", 1, 4) === "PNG";
    if (res.ok && stated && png && buf.readUInt32BE(16) === stated) sizes.add(icon.sizes);
  }
  check(sizes.has("192x192") && sizes.has("512x512"), `manifest icons load at their stated sizes (${[...sizes].join(", ")})`);
  const apple = html.match(/<link[^>]+rel="apple-touch-icon"[^>]+href="([^"]+)"/)?.[1];
  check(!!apple && (await fetch(new URL(apple, h.base))).ok, "apple-touch-icon loads");
  check(/name="apple-mobile-web-app-capable"|name="mobile-web-app-capable"/.test(html), "opens full-screen from the iOS home screen");
  const viewport = html.match(/<meta[^>]+name="viewport"[^>]+content="([^"]+)"/)?.[1] ?? "";
  check(/viewport-fit=cover/.test(viewport), `viewport-fit=cover (${viewport})`);
  check(!/user-scalable=no|maximum-scale=1(\D|$)/.test(viewport), "pinch-zoom isn't disabled");
}

// ---------------------------------------------------------------------------

/** Worst-case data: long everything, every state at once. */
async function seed(h, listId, userId) {
  const { admin, need } = h;
  need(await admin.from("lists").update({ context: "Two adults full-time with a dog; one works remotely." }).eq("id", listId), "context");
  const criteria = need(
    await admin
      .from("list_criteria")
      .insert([
        { list_id: listId, name: "Second bedroom", description: "A real room with a door", kind: "must", position: 0 },
        { list_id: listId, name: "Office space for two adults working at once", description: "Two desks", kind: "must", position: 1 },
        { list_id: listId, name: "Washer / dryer", description: "Prepped is fine", kind: "nice", position: 2 },
      ])
      .select("id, name"),
    "criteria",
  );
  const groups = need(
    await admin
      .from("groups")
      .insert([
        { list_id: listId, name: "Top list", position: 0 },
        { list_id: listId, name: "A group with a long name that nobody has filed anything under yet", position: 1 },
      ])
      .select("id, name"),
    "groups",
  );
  const now = new Date().toISOString();
  const rigs = need(
    await admin
      .from("rigs")
      .insert([
        {
          list_id: listId,
          name_raw: `2026 Testline Solitude ${LONG_WORD}`,
          year: 2026,
          make: "Testline",
          model: `Solitude ${LONG_WORD}`,
          type: "Fifth wheel",
          price: 74995,
          location: "Somewhere-With-A-Very-Long-Hyphenated-Town-Name, Montana",
          seller: "Dealer",
          listing_urls: [LONG_URL, `${LONG_URL}&page=2`, `${LONG_URL}&page=3`],
          tour_urls: ["https://www.tiktok.com/@d/video/1", "https://www.youtube.com/watch?v=abc"],
          found_tour_urls: ["https://www.tiktok.com/@e/video/2", "https://www.tiktok.com/@e/video/3"],
          length_ft: 44.5,
          dry_weight_lb: 14200,
          gvwr_lb: 17500,
          pin_weight_lb: 3100,
          sleeps: 6,
          truck_class: "1-ton dually",
          master: "Front, king, walk-around with a wardrobe slide and a very long description",
          verdict:
            "Huge rig with a great kitchen and a real rear bunk room behind a door. The office is only the dinette, which half-fails a must, and it needs a dually.",
          tone: "maybe",
          status: "New",
          research_status: "done",
          researched_at: now,
        },
        {
          list_id: listId,
          name_raw: "2025 Failed Research 300",
          price: 61000,
          research_status: "failed",
          research_error: `The research job stopped: ${LONG_URL} returned an error, and the model's answer didn't match the schema.`,
        },
        { list_id: listId, name_raw: "2026 Busy Research 310", research_status: "running", research_started_at: now },
        { list_id: listId, name_raw: "2024 No Price At All 200", research_status: "done", researched_at: now },
        { list_id: listId, name_raw: "2023 Passed Already 100", price: 39000, status: "Pass", research_status: "done" },
      ], { defaultToNull: false })
      .select("id, name_raw"),
    "rigs",
  );
  const dense = rigs[0].id;
  const top = groups.find((g) => g.name === "Top list").id;
  need(await admin.from("rig_groups").insert({ rig_id: dense, group_id: top, list_id: listId }), "filing");
  const src = (n) => `${LONG_URL}&field=${n}`;
  need(
    await admin.from("rig_field_meta").insert(
      ["price", "length_ft", "dry_weight_lb", "sleeps", "master", "truck_class", "verdict", "tone", "type", "location", "seller"].map((field) => ({
        rig_id: dense,
        field,
        origin: "ai",
        verified: false,
        source_url: src(field),
      })),
    ),
    "field meta",
  );
  const [bedroom, office, laundry] = criteria;
  need(
    await admin.from("rig_criteria").insert([
      { rig_id: dense, criterion_id: bedroom.id, result: "yes", note: "Rear bunk room with a door, ~6′5″ × 8′", origin: "ai", verified: false, source_url: src("c1") },
      { rig_id: dense, criterion_id: office.id, result: "no", note: "Only the dinette; no second work surface anywhere in the floorplan", origin: "ai", verified: false, source_url: src("c2") },
      { rig_id: dense, criterion_id: laundry.id, result: "partial", note: "Prepped", origin: "user", verified: true },
    ], { defaultToNull: false }),
    "rig criteria",
  );
  const sections = ["Price", "Full specs", "Truck & payload", "A/C", "For sale"];
  need(
    await admin.from("rig_details").insert([
      ...sections.flatMap((section, s) => [
        { rig_id: dense, section, label: "Tanks", value: "Fresh 87 gal", origin: "ai", verified: false, source_url: src(`d${s}`), position: 0 },
        { rig_id: dense, section, label: "Source", value: LONG_URL, origin: "ai", verified: false, source_url: src(`e${s}`), position: 1 },
        { rig_id: dense, section, label: "Watch-outs", value: `${LONG_WORD} ${LONG_WORD}`, origin: "user", verified: true, position: 2 },
      ]),
    ]),
    "details",
  );
  need(
    await admin.from("rig_measurements").insert([
      { rig_id: dense, area: "Bunk room", dimension: "width", value_in: 77, source: "tape", origin: "user", verified: true, taken_by: userId, taken_at: now, note: "Measured wall to wall with the slide out" },
      { rig_id: dense, area: "Bunk room", dimension: "width", value_in: 80, source: "spec", origin: "ai", verified: false },
      { rig_id: dense, area: "Hallway (slides in) by the very long kitchen island", dimension: "width", value_in: 26.5, source: "tape", origin: "user", verified: true, taken_by: userId, taken_at: now },
    ], { defaultToNull: false }),
    "measurements",
  );
  need(
    await admin.from("measurement_drafts").insert({
      rig_id: dense,
      author_id: userId,
      raw_text: "loft headroom 34, dinette 72 wide",
      status: "parsed",
      parsed: {
        rows: [
          { area: "Loft", dimension: "headroom", value_in: 34, note: null },
          { area: "Dinette", dimension: "width", value_in: 72, note: null },
        ],
      },
    }),
    "draft",
  );
  need(
    await admin.from("rig_notes").insert([
      { rig_id: dense, author_id: null, imported: true, body: `Old tracker note with a link: ${LONG_URL}` },
      { rig_id: dense, author_id: userId, body: "Stairs to the loft are steep." },
    ], { defaultToNull: false }),
    "notes",
  );
  // Highlights pulled from the old tracker's note, worst case: long, a long
  // unbroken word, one pinned, more than fit.
  const imported = need(
    await admin.from("rig_notes").select("id, body").eq("rig_id", dense).is("author_id", null).single(),
    "imported note",
  );
  need(
    await admin.rpc("apply_highlights", {
      p_note_id: imported.id,
      p_body: imported.body,
      p_texts: [
        `Dealer's listing ${LONG_WORD}`,
        "Soft spot in the floor by the entry door; the dealer says it's the subfloor and they'd fix it before delivery",
        "Stairs to the loft are steep",
        "Awning motor is loud",
      ],
    }),
    "highlights",
  );
  need(
    await admin.from("rig_highlights").update({ pinned: true }).eq("note_id", imported.id).eq("text", "Awning motor is loud"),
    "pin",
  );
  // The office criterion is reworded after the AI answered it: the card shows
  // "?", the re-check button and the banner.
  need(
    await admin.from("list_criteria").update({ description: "A second work surface, not the dinette" }).eq("id", office.id),
    "reword",
  );
}

async function openEverything(page) {
  for (const button of await page.locator('main section > h2 > button[aria-expanded="false"]').all()) await button.click();
  await page.evaluate(() => document.querySelectorAll("main details").forEach((d) => (d.open = true)));
  await sleep(300);
}

function report(check, label, found, width) {
  check(found.pageWidth <= width, `${label}: page is ${found.pageWidth}px wide at ${width}px`);
  check(!found.overflow.length, `${label}: nothing runs off screen ${list(found.overflow)}`);
  check(!found.sideways.length, `${label}: nothing scrolls sideways ${list(found.sideways)}`);
  check(!found.small.length, `${label}: tap targets ≥ 44×44 ${list(found.small)}`);
  check(!found.overlap.length, `${label}: tap targets don't overlap ${list(found.overlap)}`);
  check(!found.smallText.length, `${label}: inputs ≥ 16px ${list(found.smallText)}`);
  check(!found.unnamed.length, `${label}: every control has a name ${list(found.unnamed)}`);
  check(!found.fixed.length, `${label}: bottom UI clears the home indicator ${list(found.fixed)}`);
}

const list = (items) => (items.length ? `\n        ${[...new Set(items)].slice(0, 8).join("\n        ")}` : "");

function isDark(rgb) {
  const [r, g, b] = rgb.match(/\d+/g).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 80;
}

/**
 * Runs in the page. Looks at the open sheet if there is one (it's modal),
 * otherwise the whole page.
 */
function audit() {
  const vw = document.documentElement.clientWidth;
  const dialogs = [...document.querySelectorAll("dialog[open]")];
  const root = dialogs.at(-1) ?? document.body;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    if (getComputedStyle(el).visibility === "hidden") return false;
    if (!dialogs.length && el.closest("dialog")) return false;
    return !el.closest(".sr-only");
  };
  const name = (el) =>
    (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.getAttribute("name") || "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 40);
  /** The nearest fixed or sticky ancestor (or none): what the element scrolls with. */
  const layerOf = (el) => {
    for (let a = el; a && a !== root; a = a.parentElement) {
      const p = getComputedStyle(a).position;
      if (p === "fixed" || p === "sticky") return a;
    }
    return null;
  };
  const describe = (el) => `${el.tagName.toLowerCase()} "${name(el)}"`;
  const found = {
    pageWidth: document.documentElement.scrollWidth,
    overflow: [],
    sideways: [],
    small: [],
    overlap: [],
    smallText: [],
    unnamed: [],
    fixed: [],
  };

  // Off screen: anything past either edge that no on-screen ancestor clips.
  const all = [...root.querySelectorAll("*")].filter(visible);
  const off = new Set();
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.right <= vw + 0.5 && r.left >= -0.5) continue;
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === "hidden" || s.overflowX === "clip") {
        const ar = a.getBoundingClientRect();
        if (ar.right <= vw + 0.5 && ar.left >= -0.5) clipped = true;
        break;
      }
    }
    if (clipped) continue;
    off.add(el);
    if (!off.has(el.parentElement)) found.overflow.push(`${describe(el)} spans ${Math.round(r.left)}–${Math.round(r.right)}px`);
  }
  for (const el of all) {
    const s = getComputedStyle(el);
    if ((s.overflowX === "auto" || s.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1)
      found.sideways.push(`${describe(el)} is ${el.scrollWidth}px inside ${el.clientWidth}px`);
  }

  // Tap targets. Links inside running text are exempt (they're text, not
  // buttons); a radio or checkbox is measured by its label.
  const targets = [];
  for (const el of root.querySelectorAll(
    'a[href], button, select, summary, textarea, input:not([type="hidden"]), [role="button"], [role="radio"], [role="checkbox"]',
  )) {
    if (!visible(el)) continue;
    const box = (el.type === "radio" || el.type === "checkbox") && el.closest("label") ? el.closest("label") : el;
    if (el.tagName === "A" && getComputedStyle(el).display === "inline") {
      const block = el.parentElement;
      if (block && block.textContent.trim().length > el.textContent.trim().length) continue;
      if (el.closest("h1, h2, h3, p")) continue;
    }
    targets.push({ el, box, r: box.getBoundingClientRect(), layer: layerOf(el) });
    const r = box.getBoundingClientRect();
    if (r.height < 43.5 || r.width < 43.5) found.small.push(`${describe(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    if (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) && parseFloat(getComputedStyle(el).fontSize) < 16)
      found.smallText.push(`${describe(el)} ${getComputedStyle(el).fontSize}`);
    if (!name(el) && !el.labels?.length && !el.closest("label")) found.unnamed.push(el.outerHTML.slice(0, 80));
  }
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      const a = targets[i];
      const b = targets[j];
      if (a.box.contains(b.box) || b.box.contains(a.box)) continue;
      // A floating "+" or a sheet's sticky Save bar sits over content that
      // scrolls beneath it: that's layering, not crowding.
      if (a.layer !== b.layer) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const hgt = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && hgt > 2) found.overlap.push(`${describe(a.el)} × ${describe(b.el)} (${Math.round(w)}×${Math.round(hgt)})`);
    }
  }

  // Fixed UI near the bottom edge must leave room for the home indicator.
  const vh = window.innerHeight;
  for (const el of document.querySelectorAll("body *")) {
    if (el.tagName === "DIALOG" || el.closest("dialog") || !visible(el)) continue;
    if (getComputedStyle(el).position !== "fixed") continue;
    const r = el.getBoundingClientRect();
    if (vh - r.bottom > 120) continue;
    const marks = (n) => /safe-area-inset-bottom/.test(`${n.getAttribute("style") ?? ""} ${n.getAttribute("class") ?? ""}`);
    if (!marks(el)) found.fixed.push(describe(el));
  }
  for (const d of dialogs) {
    const panel = d.firstElementChild;
    if (panel && !/safe-area-inset-bottom/.test(panel.getAttribute("style") ?? "")) found.fixed.push(`sheet "${d.getAttribute("aria-label")}"`);
  }
  return found;
}
