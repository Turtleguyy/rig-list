// Shared setup for the database tests. These run against the live Supabase
// project and clean up everything they create. Test users get addresses at
// Resend's test sink (delivered+…@resend.dev), so no real inbox gets mail.
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example).`);
  return value;
}

export const url = need("NEXT_PUBLIC_SUPABASE_URL");
const publishableKey = need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const secretKey = need("SUPABASE_SECRET_KEY");

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Service-role client: bypasses RLS. Only for fixtures and cleanup. */
export const admin = createClient(url, secretKey, noSession);

/** A fresh browser-equivalent client with the publishable key and no session. */
export function anonClient(): SupabaseClient {
  return createClient(url, publishableKey, noSession);
}

export const runId = randomBytes(4).toString("hex");

export function testEmail(label: string) {
  return `delivered+rl-${runId}-${label}@resend.dev`;
}

export function testPassword() {
  return `Pw-${randomBytes(12).toString("base64url")}`;
}

/**
 * Creates a confirmed user through the admin API (no email sent) and returns
 * a client signed in as them. The fixture invite token in the metadata lets
 * the sign-up hook through even if it also runs for admin-created users.
 */
export async function createSignedInUser(label: string, inviteToken: string) {
  const email = testEmail(label);
  const password = testPassword();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { invite_token: inviteToken, display_name: `Test ${label}` },
  });
  if (error || !data.user) throw new Error(`createUser ${label}: ${error?.message}`);

  const client = anonClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`signIn ${label}: ${signIn.error.message}`);

  return { id: data.user.id, email, client };
}

/** A throwaway list plus invites, made with the service key. */
export async function createFixtureList(name: string) {
  const { data: list, error } = await admin.from("lists").insert({ name }).select("id").single();
  if (error || !list) throw new Error(`fixture list: ${error?.message}`);
  return list.id as string;
}

export async function createFixtureInvite(
  listId: string,
  opts: { expired?: boolean; revoked?: boolean } = {},
) {
  const now = Date.now();
  const { data, error } = await admin
    .from("list_invites")
    .insert({
      list_id: listId,
      expires_at: new Date(opts.expired ? now - 60_000 : now + 3_600_000).toISOString(),
      revoked_at: opts.revoked ? new Date(now).toISOString() : null,
    })
    .select("token")
    .single();
  if (error || !data) throw new Error(`fixture invite: ${error?.message}`);
  return data.token as string;
}

export async function cleanup(userIds: string[], listIds: string[]) {
  for (const id of userIds) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) console.warn(`cleanup user ${id}: ${error.message}`);
  }
  if (listIds.length) {
    const { error } = await admin.from("lists").delete().in("id", listIds);
    if (error) console.warn(`cleanup lists: ${error.message}`);
  }
}
