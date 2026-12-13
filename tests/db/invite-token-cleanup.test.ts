// The invite token a new user signed up with (options.data.invite_token) is
// stored in their metadata and every JWT, along with the display_name typed
// at sign-up. accept_invite removes both; the name lives on in profiles.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, cleanup, createFixtureInvite, createFixtureList, createSignedInUser } from "./helpers";

let listId: string;
let token: string;
const userIds: string[] = [];

beforeAll(async () => {
  listId = await createFixtureList("Invite token cleanup test");
  token = await createFixtureInvite(listId);
});

afterAll(async () => {
  await cleanup(userIds, [listId]);
});

describe("accept_invite", () => {
  it("drops invite_token and display_name from the user's metadata and later JWTs", async () => {
    const user = await createSignedInUser("tokenclean", token);
    userIds.push(user.id);

    // Before: the token is there, as after a real invite sign-up.
    const before = await admin.auth.admin.getUserById(user.id);
    expect(before.data.user?.user_metadata?.invite_token).toBe(token);

    const { data: joined, error } = await user.client.rpc("accept_invite", { p_token: token });
    expect(error).toBeNull();
    expect(joined).toBe(listId);

    const after = await admin.auth.admin.getUserById(user.id);
    expect(after.data.user?.user_metadata).not.toHaveProperty("invite_token");
    expect(after.data.user?.user_metadata).not.toHaveProperty("display_name");
    const { data: profile } = await admin.from("profiles").select("display_name").eq("id", user.id).single();
    expect(profile?.display_name).toBe("Test tokenclean");

    // A refreshed session's JWT no longer carries it.
    const refreshed = await user.client.auth.refreshSession();
    expect(refreshed.error).toBeNull();
    const { data: claims } = await user.client.auth.getClaims();
    expect(claims?.claims?.user_metadata).not.toHaveProperty("invite_token");
  });
});
