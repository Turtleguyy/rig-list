"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";
import { AUTH_BROKEN_MESSAGE, friendlyAuthError } from "@/lib/auth-errors";
import { confirmUrl } from "@/lib/site-url";

export type SignInState =
  | { status: "idle" }
  | { status: "sent"; email: string }
  | { status: "error"; message: string; email: string; name?: string };

// Sends a magic link. New accounts are only created if the "before user
// created" hook allows it (allow-list, open sign-up, or a valid invite_token).
export async function sendMagicLink(
  _prev: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const inviteToken = String(formData.get("invite_token") ?? "").trim();
  const next = safeNext(String(formData.get("next") ?? ""));
  const name = displayName(formData.get("display_name"));

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: "error", message: "Enter a valid email address.", email, name };
  }

  // The link's origin comes from server config, never from request headers.
  let confirm: string;
  try {
    confirm = confirmUrl({ next, inviteToken });
  } catch (err) {
    console.error("sendMagicLink:", err instanceof Error ? err.message : err);
    return { status: "error", message: AUTH_BROKEN_MESSAGE, email, name };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: confirm,
      // Read by the sign-up hook and the profile trigger; ignored for existing users.
      data:
        inviteToken || name
          ? { ...(inviteToken ? { invite_token: inviteToken } : {}), ...(name ? { display_name: name } : {}) }
          : undefined,
    },
  });

  if (error) {
    return { status: "error", message: friendlyAuthError(error), email, name };
  }
  return { status: "sent", email };
}

/** A typed name, tidied: one line, at most 40 characters, or undefined. */
function displayName(raw: FormDataEntryValue | null): string | undefined {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return name || undefined;
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
