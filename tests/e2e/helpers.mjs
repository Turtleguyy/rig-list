// Shared setup for the browser tests: a service-key client for fixtures and
// checks, throwaway users signed in through the app's own magic-link route,
// a pass/fail log, and cleanup of everything created.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { devices } from "playwright-core";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A phone-sized context: iPhone 13 mini touch emulation at 375px wide. */
// (defaultBrowserType is for Playwright's test runner, not a context option.)
export const PHONE = { ...devices["iPhone 13 Mini"], viewport: { width: 375, height: 812 } };
delete PHONE.defaultBrowserType;

/** Answers a request with a server error, to simulate an outage. */
export const fail500 = (route) =>
  route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"test outage"}' });

export function createHarness({ base, browser, artifacts }) {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const run = randomBytes(4).toString("hex");
  const userIds = [];
  const listIds = [];
  const failures = [];
  let passes = 0;

  function check(ok, message) {
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${message}`);
    if (ok) passes++;
    else failures.push(message);
  }

  /** Must succeed, or the scenario can't continue. */
  function need(result, what) {
    if (result.error) throw new Error(`${what}: ${result.error.message}`);
    return result.data;
  }

  /**
   * A confirmed user (no email sent). Sign-up goes through the app's real
   * sign-up gate, so each user carries a valid invite token to a fixture list.
   */
  async function newUser(label) {
    const fixture = need(await admin.from("lists").insert({ name: `e2e fixture ${label}` }).select("id").single(), "fixture list");
    listIds.push(fixture.id);
    const invite = need(await admin.from("list_invites").insert({ list_id: fixture.id }).select("token").single(), "fixture invite");
    const email = `delivered+rl-${run}-e2e-${label}@resend.dev`;
    const created = need(
      await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { invite_token: invite.token, display_name: `E2E ${label}` },
      }),
      "createUser",
    );
    userIds.push(created.user.id);
    return { id: created.user.id, email };
  }

  /** Opens a page signed in as `user`, through /auth/confirm like a real magic link. */
  async function signIn(context, user) {
    const link = need(await admin.auth.admin.generateLink({ type: "magiclink", email: user.email }), "generateLink");
    const page = await context.newPage();
    page.on("pageerror", (e) => failures.push(`page error: ${e.message}`));
    await page.goto(`${base}/auth/confirm?token_hash=${link.properties.hashed_token}&type=magiclink`);
    await page.locator("h1").first().waitFor();
    return page;
  }

  /** The user's own list (created by the app on first sign-in). */
  async function listOf(user) {
    const row = need(
      await admin.from("list_members").select("list_id").eq("user_id", user.id).eq("role", "owner").single(),
      "list of user",
    );
    listIds.push(row.list_id);
    return row.list_id;
  }

  async function cleanup() {
    for (const id of userIds) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) console.warn(`cleanup user ${id}: ${error.message}`);
    }
    // Photos live in storage under the list's folder; deleting the list
    // doesn't remove them.
    for (const listId of listIds) {
      const { data: files } = await admin.storage.from("rig-photos").list(listId, { limit: 1000 });
      if (files?.length) {
        const { error } = await admin.storage.from("rig-photos").remove(files.map((f) => `${listId}/${f.name}`));
        if (error) console.warn(`cleanup photos ${listId}: ${error.message}`);
      }
    }
    if (listIds.length) {
      const { error } = await admin.from("lists").delete().in("id", listIds);
      if (error) console.warn(`cleanup lists: ${error.message}`);
    }
  }

  return {
    base,
    browser,
    artifacts,
    admin,
    check,
    need,
    newUser,
    signIn,
    listOf,
    cleanup,
    results: () => ({ passes, failures }),
  };
}
