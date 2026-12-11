import { Suspense } from "react";
import { AuthScreen } from "@/app/auth/screen";
import { SignInForm } from "@/app/auth/sign-in-form";
import { createClient } from "@/lib/supabase/server";
import { acceptInvite } from "./actions";

// Invite links: /invite/<token>. Signed out: the sign-in form carries the token
// so the sign-up hook lets a new account through, and /auth/confirm accepts
// the invite after the magic link. Signed in: one tap to join.
export default function InvitePage(props: PageProps<"/invite/[token]">) {
  return (
    <AuthScreen>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Join a Rig List</h1>
        <p className="mt-1 text-muted">You&apos;ve been invited to a shared list of rigs.</p>
      </div>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <InviteBody {...props} />
      </Suspense>
    </AuthScreen>
  );
}

async function InviteBody({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const { error } = await searchParams;

  if (error === "invite") {
    return (
      <p role="alert" className="text-red-600 dark:text-red-400">
        This invite link is invalid or has expired. Ask for a new one.
      </p>
    );
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  if (signedIn) {
    return (
      <form action={acceptInvite.bind(null, token)}>
        <button
          type="submit"
          className="h-12 w-full rounded-xl bg-foreground px-4 text-base font-medium text-background"
        >
          Join the list
        </button>
      </form>
    );
  }

  return (
    <>
      {error === "link" ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          That sign-in link didn&apos;t work or has expired. Send a new one.
        </p>
      ) : null}
      <SignInForm inviteToken={token} />
    </>
  );
}
