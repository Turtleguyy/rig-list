export const INVITE_ONLY_MESSAGE = "Rig List is invite-only for now.";
export const RATE_LIMIT_MESSAGE = "Too many sign-in emails. Wait a minute and try again.";
export const AUTH_BROKEN_MESSAGE = "Sign-in isn't working right now. Try again in a few minutes.";
export const BAD_EMAIL_MESSAGE = "We can't send a sign-in link to that address. Check it and try again.";
export const NETWORK_MESSAGE = "Couldn't send the sign-in link. Check your connection and try again.";

export type AuthErrorLike = { message?: string; status?: number; code?: string };

// Maps a Supabase auth error to what the sign-in form shows. Only the sign-up
// hook's own refusal (its "invite-only" message) says invite-only; any other
// hook or server failure (timeout, missing grant, hook not found) must not be
// mistaken for it, or an allowed person would be told they're not allowed.
export function friendlyAuthError(error: AuthErrorLike): string {
  const message = (error.message ?? "").toLowerCase();
  const code = (error.code ?? "").toLowerCase();

  if (message.includes("invite-only")) return INVITE_ONLY_MESSAGE;
  if (error.status === 429 || code.includes("rate_limit") || message.includes("rate limit")) {
    return RATE_LIMIT_MESSAGE;
  }
  if (code.includes("hook") || message.includes("hook") || (error.status ?? 0) >= 500) {
    return AUTH_BROKEN_MESSAGE;
  }
  // Any other 4xx (e.g. 400 email_address_invalid) is about the input, not the network.
  const status = error.status ?? 0;
  if ((status >= 400 && status < 500) || code.includes("email_address")) return BAD_EMAIL_MESSAGE;
  // No status at all: the request never got an answer.
  return NETWORK_MESSAGE;
}
