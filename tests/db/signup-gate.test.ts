// Sign-up gate (SPEC screen 1): goes through the public sign-up endpoint, so
// the "before user created" hook decides. An invitee whose email isn't on the
// allow-list gets in with a valid invite; an expired or revoked token, a
// made-up token and an unknown email with no token are refused.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { friendlyAuthError, INVITE_ONLY_MESSAGE } from "@/lib/auth-errors";
import { admin, anonClient, cleanup, createFixtureInvite, createFixtureList, testEmail, testPassword } from "./helpers";

const INVITE_ONLY = /invite-only/i;

let listId: string;
let validToken: string;
let expiredToken: string;
let revokedToken: string;
const userIds: string[] = [];

async function signUp(label: string, inviteToken?: string) {
  const email = testEmail(label);
  const result = await anonClient().auth.signUp({
    email,
    password: testPassword(),
    options: { data: inviteToken ? { invite_token: inviteToken } : undefined },
  });
  if (result.data.user?.id) userIds.push(result.data.user.id);
  return { email, ...result };
}

/** Confirms no account was created for a refused email. */
async function userExists(email: string) {
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  return data.users.some((u) => u.email === email);
}

beforeAll(async () => {
  listId = await createFixtureList("Sign-up gate test");
  validToken = await createFixtureInvite(listId);
  expiredToken = await createFixtureInvite(listId, { expired: true });
  revokedToken = await createFixtureInvite(listId, { revoked: true });
});

afterAll(async () => {
  await cleanup(userIds, [listId]);
});

describe("sign-up gate", () => {
  it("lets an invitee (not on the allow-list) sign up with a valid invite", async () => {
    const { error, data } = await signUp("invitee", validToken);
    expect(error).toBeNull();
    expect(data.user?.id).toBeTruthy();
    // The token reached the user's metadata, which is what the hook read.
    expect(data.user?.user_metadata?.invite_token).toBe(validToken);
  });

  it.each([
    ["an expired invite", "expired", () => expiredToken],
    ["a revoked invite", "revoked", () => revokedToken],
    ["a made-up token", "bogus", () => "not-a-real-token"],
    ["no token and an unknown email", "stranger", () => undefined],
  ])("refuses %s", async (_name, label, token) => {
    const { error, email } = await signUp(label, token());
    expect(error).not.toBeNull();
    expect(error!.message).toMatch(INVITE_ONLY);
    // The real hook error maps to the invite-only message in the form…
    expect(friendlyAuthError(error!)).toBe(INVITE_ONLY_MESSAGE);
    expect(await userExists(email)).toBe(false);
  });
});
