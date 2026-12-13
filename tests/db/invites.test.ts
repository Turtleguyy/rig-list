// Slice 6: invite_preview(token). A live token shows the list's name and who
// sent it, to anyone holding the link (signed in or not); a dead or made-up
// token shows nothing; invite rows stay unreadable to non-owners.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  anonClient,
  cleanup,
  createFixtureInvite,
  createFixtureList,
  createSignedInUser,
} from "./helpers";

let listId: string;
let owner: Awaited<ReturnType<typeof createSignedInUser>>;
let outsider: Awaited<ReturnType<typeof createSignedInUser>>;
let token: string;
let expired: string;
let revoked: string;

beforeAll(async () => {
  listId = await createFixtureList("Invite preview test");
  const fixtureToken = await createFixtureInvite(listId);
  owner = await createSignedInUser("preview-owner", fixtureToken);
  outsider = await createSignedInUser("preview-outsider", fixtureToken);
  await admin.from("list_members").insert({ list_id: listId, user_id: owner.id, role: "owner" });
  // Made by the owner, as the Settings screen does.
  const made = await owner.client.from("list_invites").insert({ list_id: listId }).select("token").single();
  if (made.error) throw made.error;
  token = made.data.token as string;
  expired = await createFixtureInvite(listId, { expired: true });
  revoked = await createFixtureInvite(listId, { revoked: true });
});

afterAll(async () => {
  await cleanup([owner?.id, outsider?.id].filter(Boolean) as string[], [listId]);
});

describe("invite_preview", () => {
  it("shows the list and who invited you, signed out", async () => {
    const { data, error } = await anonClient().rpc("invite_preview", { p_token: token });
    expect(error).toBeNull();
    expect(data).toEqual([{ list_name: "Invite preview test", invited_by: "Test preview-owner", already_member: false }]);
  });

  it("says whether you're already in the list", async () => {
    const asOwner = await owner.client.rpc("invite_preview", { p_token: token });
    expect(asOwner.data?.[0]?.already_member).toBe(true);
    const asOutsider = await outsider.client.rpc("invite_preview", { p_token: token });
    expect(asOutsider.data?.[0]?.already_member).toBe(false);
  });

  it.each([
    ["an expired token", () => expired],
    ["a revoked token", () => revoked],
    ["a made-up token", () => "not-a-real-token"],
  ])("shows nothing for %s", async (_name, t) => {
    const { data, error } = await anonClient().rpc("invite_preview", { p_token: t() });
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("doesn't make invite rows readable to non-owners", async () => {
    const { data } = await outsider.client.from("list_invites").select("token").eq("list_id", listId);
    expect(data).toEqual([]);
  });
});
