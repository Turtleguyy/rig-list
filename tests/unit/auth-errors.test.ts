import { describe, expect, it } from "vitest";
import {
  AUTH_BROKEN_MESSAGE,
  BAD_EMAIL_MESSAGE,
  friendlyAuthError,
  INVITE_ONLY_MESSAGE,
  NETWORK_MESSAGE,
  RATE_LIMIT_MESSAGE,
} from "@/lib/auth-errors";

describe("friendlyAuthError", () => {
  it("shows invite-only only for the hook's own refusal", () => {
    expect(friendlyAuthError({ status: 403, message: "Rig List is invite-only for now." })).toBe(INVITE_ONLY_MESSAGE);
  });

  it.each([
    ["hook timeout", { status: 500, code: "hook_timeout", message: "Failed to reach hook within maximum time" }],
    ["hook missing grant", { status: 500, code: "unexpected_failure", message: "Error running hook URI: permission denied for schema private" }],
    ["hook not found", { status: 500, message: "Error running hook URI: function public.hook_before_user_created(jsonb) does not exist" }],
    ["plain 500", { status: 500, message: "Database error saving new user" }],
  ])("does not call a %s invite-only", (_name, error) => {
    expect(friendlyAuthError(error)).toBe(AUTH_BROKEN_MESSAGE);
  });

  it("recognizes rate limits", () => {
    expect(friendlyAuthError({ status: 429, message: "email rate limit exceeded" })).toBe(RATE_LIMIT_MESSAGE);
    expect(friendlyAuthError({ code: "over_email_send_rate_limit", message: "x" })).toBe(RATE_LIMIT_MESSAGE);
  });

  it("blames the address, not the network, for 4xx input errors", () => {
    expect(friendlyAuthError({ status: 400, code: "email_address_invalid", message: "Email address is invalid" })).toBe(
      BAD_EMAIL_MESSAGE,
    );
    expect(friendlyAuthError({ status: 422, message: "Unable to validate email address" })).toBe(BAD_EMAIL_MESSAGE);
  });

  it("falls back to a connection message", () => {
    expect(friendlyAuthError({ message: "Failed to fetch" })).toBe(NETWORK_MESSAGE);
    expect(friendlyAuthError({ status: 0, message: "Failed to fetch" })).toBe(NETWORK_MESSAGE);
  });
});
