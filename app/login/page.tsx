import { Suspense } from "react";
import { AuthScreen } from "@/app/auth/screen";
import { SignInForm, SignInFormSkeleton } from "@/app/auth/sign-in-form";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";
import { ForgetSavedCopy } from "@/app/_ui/forget-saved-copy";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthScreen>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Rig List</h1>
        <p className="mt-1 text-muted">Sign in with your email. No password needed.</p>
      </div>
      <Suspense fallback={<SignInFormSkeleton />}>
        <LoginBody searchParams={searchParams} />
      </Suspense>
    </AuthScreen>
  );
}

async function LoginBody({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const next = safeNext(typeof params.next === "string" ? params.next : undefined);
  const linkError = params.error === "link";

  // Already signed in (bookmark, back button): go where they were headed.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims?.sub) redirect(next);

  return (
    <>
      {/* Signed out (a signed-in visitor was sent on above): the offline copy goes. */}
      <ForgetSavedCopy />
      {linkError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          That sign-in link didn&apos;t work or has expired. Send a new one.
        </p>
      ) : null}
      <SignInForm next={next} />
    </>
  );
}
