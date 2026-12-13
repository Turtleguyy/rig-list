import { Suspense } from "react";
import { AuthScreen } from "@/app/auth/screen";
import { SignInForm } from "@/app/auth/sign-in-form";
import { createClient } from "@/lib/supabase/server";
import { acceptInvite } from "./actions";
import { buttonClass } from "@/app/_ui/styles";

// Invite links: /invite/<token>. Signed out: the sign-in form carries the token
// so the sign-up hook lets a new account through, and /auth/confirm accepts
// the invite after the magic link. Signed in: one tap to join.
export default function InvitePage(props: PageProps<"/invite/[token]">) {
  return (
    <AuthScreen>
      <Suspense
        fallback={
          <>
            <Heading />
            <p className="text-muted">Loading…</p>
          </>
        }
      >
        <InviteBody {...props} />
      </Suspense>
    </AuthScreen>
  );
}

function Heading({ preview }: { preview?: Preview | null }) {
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-tight">Join a Rig List</h1>
      <p className="mt-1 text-muted">
        {preview ? (
          <>
            {preview.invited_by} invited you to <span className="font-medium text-foreground">“{preview.list_name}”</span>,
            a shared list of rigs.
          </>
        ) : (
          <>You&apos;ve been invited to a shared list of rigs.</>
        )}
      </p>
    </div>
  );
}

type Preview = { list_name: string; invited_by: string; already_member: boolean };

async function InviteBody({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const { error } = await searchParams;

  const invalid = (
    <>
      <Heading />
      <p role="alert" className="text-red-600 dark:text-red-400">
        This invite link is invalid or has expired. Ask for a new one.
      </p>
    </>
  );
  if (error === "invite") return invalid;

  const supabase = await createClient();
  const [{ data }, preview] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.rpc("invite_preview", { p_token: token }),
  ]);
  const signedIn = Boolean(data?.claims?.sub);
  // A dead link says so now, not after the email round trip. If the preview
  // itself fails, carry on: accepting the invite checks the token anyway.
  if (preview.error) console.error("invite_preview:", preview.error.message);
  const info = preview.error ? null : ((preview.data as Preview[] | null)?.[0] ?? undefined);
  if (info === undefined) return invalid;

  if (signedIn) {
    if (info?.already_member) {
      return (
        <>
          <Heading preview={info} />
          <p className="text-muted">You&apos;re already in this list.</p>
          {/* Accepting again changes nothing (never downgrades) and lands on that list. */}
          <form action={acceptInvite.bind(null, token)}>
            <button type="submit" className={`${buttonClass("primary")} w-full`}>
              Open the list
            </button>
          </form>
        </>
      );
    }
    return (
      <>
        <Heading preview={info} />
        <form action={acceptInvite.bind(null, token)}>
          <button type="submit" className={`${buttonClass("primary")} w-full`}>
            Join the list
          </button>
        </form>
      </>
    );
  }

  return (
    <>
      <Heading preview={info} />
      {error === "link" ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          That sign-in link didn&apos;t work or has expired. Send a new one.
        </p>
      ) : null}
      <SignInForm inviteToken={token} askName />
    </>
  );
}
