// Slice 6 at 375px, two phones: the owner makes an invite link in Settings; a
// fresh phone opens it signed out, sees who invited them to which list, and
// (with the magic link simulated, no email) lands on the owner's list. Then
// each one's edits reach the other's screen without a reload. Also: a dead
// link says so up front, the partner can't invite, the owner turns a link
// off and removes the partner.
import { join } from "node:path";
import { PHONE, sleep } from "./helpers.mjs";

export default async function invite(h) {
  const { check, admin, need } = h;
  const owner = await h.newUser("owner");
  const ownerCtx = await h.browser.newContext(PHONE);
  const ownerPage = await h.signIn(ownerCtx, owner);
  await ownerPage.getByRole("heading", { name: "Our rigs" }).waitFor();
  const listId = await h.listOf(owner);
  const [rig] = need(
    await admin
      .from("rigs")
      .insert({ list_id: listId, name_raw: "2026 Testline Shared", year: 2026, make: "Testline", model: "Shared", price: 70000, research_status: "done" })
      .select("id"),
    "insert rig",
  );

  // ---- the owner makes a link ----
  await ownerPage.goto(`${h.base}/settings`);
  await ownerPage.getByRole("button", { name: "Make an invite link" }).click();
  const linkText = ownerPage.getByLabel("Invite link").first();
  await linkText.waitFor();
  const url = (await linkText.innerText()).trim();
  check(url.startsWith(`${h.base}/invite/`), `invite link shown (${url.slice(0, 40)}…)`);
  check(await ownerPage.getByRole("button", { name: "Copy link" }).isVisible(), "copy button");
  const token = decodeURIComponent(url.split("/invite/")[1]);
  await ownerPage.screenshot({ path: join(h.artifacts, "invite-1-settings.png"), fullPage: true });

  // ---- a fresh phone opens it ----
  const partnerCtx = await h.browser.newContext(PHONE);
  const fresh = await partnerCtx.newPage();
  const started = Date.now();
  await fresh.goto(url);
  check(
    await visible(fresh.getByText(/E2E owner invited you to “Our rigs”/)),
    "invite page says who invited you to which list",
  );
  check(await visible(fresh.getByLabel(/Your name/)), "asks for a name (optional)");
  await fresh.screenshot({ path: join(h.artifacts, "invite-2-fresh-phone.png"), fullPage: true });

  // The sign-up the form would trigger, then the emailed link.
  const email = `delivered+rl-${Date.now().toString(36)}-e2e-partner@resend.dev`;
  const created = need(
    await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { invite_token: token, display_name: "Partner" },
    }),
    "partner",
  );
  const partnerId = created.user.id;
  try {
    const link = need(await admin.auth.admin.generateLink({ type: "magiclink", email }), "link");
    await fresh.goto(`${h.base}/auth/confirm?token_hash=${link.properties.hashed_token}&type=magiclink&invite=${encodeURIComponent(token)}`);
    await fresh.getByRole("heading", { name: "Our rigs" }).waitFor();
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    check(await fresh.locator("article", { hasText: "Testline Shared" }).isVisible(), `partner sees the owner's list (${seconds}s, no email wait)`);
    const member = need(await admin.from("list_members").select("role").eq("list_id", listId).eq("user_id", partnerId), "member");
    check(member[0]?.role === "editor", "partner joined as a member");

    await ownerPage.goto(h.base + "/");
    await ownerPage.getByRole("heading", { name: "Our rigs" }).waitFor();
    await sleep(1500); // both sockets joined

    // ---- partner's edits reach the owner live ----
    const pCard = fresh.locator("article", { hasText: "Testline Shared" });
    const oCard = ownerPage.locator("article", { hasText: "Testline Shared" });
    await pCard.getByLabel("Status").selectOption("Favorite");
    check(await waitFor(async () => (await oCard.getByLabel("Status").inputValue()) === "Favorite"), "status change shows live on the other phone");

    await pCard.locator("summary", { hasText: "Notes" }).click();
    await pCard.getByPlaceholder("What did you notice?").fill("Love the bunk room.");
    await pCard.getByPlaceholder("What did you notice?").blur();
    check(await waitFor(async () => (await oCard.innerText()).includes("Love the bunk room.")), "partner's note shows live");

    await fresh.getByRole("button", { name: "Add a rig" }).click();
    await fresh.locator("dialog[open]").getByLabel("Full name").fill("2025 Testline Live");
    await fresh.locator("dialog[open]").getByRole("button", { name: "Add rig" }).click();
    check(
      await waitFor(async () => (await ownerPage.locator("article", { hasText: "Testline Live" }).count()) === 1),
      "partner's new rig shows live",
    );

    // A delete reaches the other phone too (deletes carry only the key).
    const pLive = fresh.locator("article", { hasText: "Testline Live" });
    await pLive.getByRole("button", { name: "Edit" }).click();
    await fresh.locator("dialog[open]").getByRole("button", { name: "Delete this rig…" }).click();
    await fresh.locator("dialog[open]").getByRole("button", { name: "Delete for good" }).click();
    check(
      await waitFor(async () => (await ownerPage.locator("article", { hasText: "Testline Live" }).count()) === 0),
      "partner's delete shows live",
    );

    // ---- and the owner's reach the partner ----
    await oCard.getByLabel("Status").selectOption("Seen");
    check(await waitFor(async () => (await pCard.getByLabel("Status").inputValue()) === "Seen"), "owner's change shows live for the partner");

    // A group made in Settings shows as a section on the other phone.
    await fresh.goto(`${h.base}/settings`);
    const ownerOnly = fresh.getByText("Only the list's owner can invite people.");
    await ownerOnly.waitFor({ timeout: 10_000 }).catch(() => {});
    check(await ownerOnly.isVisible(), "partner can't make invite links");
    await fresh.getByPlaceholder(/New group/).fill("Live group");
    await fresh.getByRole("button", { name: "Add group" }).click();
    check(
      await waitFor(async () => (await ownerPage.getByRole("heading", { name: /Live group/ }).count()) === 1),
      "a new group shows live",
    );
    const lost = need(await admin.from("rig_notes").select("body").eq("rig_id", rig.id), "notes");
    check(lost.length === 1, "one note saved");
    await ownerPage.screenshot({ path: join(h.artifacts, "invite-3-live.png"), fullPage: true });

    // ---- the owner turns the link off; it stops working ----
    await ownerPage.goto(`${h.base}/settings`);
    await ownerPage.getByRole("button", { name: "Turn off" }).click();
    await ownerPage.getByRole("button", { name: "Turn off" }).waitFor({ state: "detached" });
    const anon = await h.browser.newContext(PHONE);
    const anonPage = await anon.newPage();
    await anonPage.goto(url);
    check(await visible(anonPage.getByText("This invite link is invalid or has expired")), "turned-off link says so up front");
    await anonPage.goto(`${h.base}/invite/not-a-real-token`);
    check(await visible(anonPage.getByText("This invite link is invalid or has expired")), "made-up link says so up front");
    await anon.close();

    // ---- the owner removes the partner ----
    await ownerPage.getByRole("button", { name: "Remove" }).click();
    await ownerPage.locator("dialog[open]").getByRole("button", { name: /Remove Partner/ }).click();
    const gone = await waitFor(async () => {
      const { data } = await admin.from("list_members").select("user_id").eq("list_id", listId).eq("user_id", partnerId);
      return data?.length === 0;
    });
    check(gone, "owner removed the partner");

    const width = await ownerPage.evaluate(() => document.documentElement.scrollWidth);
    check(width <= 375, `no horizontal scroll (${width}px)`);
  } finally {
    await admin.auth.admin.deleteUser(partnerId);
    await partnerCtx.close();
    await ownerCtx.close();
  }
}

// The invite preview streams in after a "Loading…" fallback: wait for it.
async function visible(locator, timeout = 10_000) {
  return locator
    .waitFor({ state: "visible", timeout })
    .then(() => true)
    .catch(() => false);
}

async function waitFor(fn, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await fn().catch(() => false)) return true;
    await sleep(250);
  }
  return false;
}
