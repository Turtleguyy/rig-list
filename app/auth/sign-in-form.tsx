"use client";

import { useActionState } from "react";
import { sendMagicLink, type SignInState } from "./actions";

export function SignInForm({
  inviteToken,
  next,
  askName = false,
}: {
  inviteToken?: string;
  next?: string;
  /** Invitees: an optional name, so their notes show it (new accounts only). */
  askName?: boolean;
}) {
  const [state, action, pending] = useActionState<SignInState, FormData>(sendMagicLink, {
    status: "idle",
  });

  if (state.status === "sent") {
    return (
      <div role="status" className="rounded-2xl border border-black/10 p-5 dark:border-white/15">
        <p className="text-lg font-medium">Check your email</p>
        <p className="mt-1 text-muted">
          We sent a sign-in link to <span className="text-foreground">{state.email}</span>. Open it
          on this phone.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-3">
      {inviteToken ? <input type="hidden" name="invite_token" value={inviteToken} /> : null}
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <label htmlFor="email" className="text-sm font-medium">
        Email
      </label>
      <input
        id="email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
        defaultValue={state.status === "error" ? state.email : ""}
        placeholder="you@example.com"
        className="h-12 rounded-xl border border-black/15 bg-transparent px-4 text-base outline-none focus:border-foreground dark:border-white/20"
      />
      {askName ? (
        <>
          <label htmlFor="display_name" className="text-sm font-medium">
            Your name <span className="font-normal text-muted">· optional, for a new account</span>
          </label>
          <input
            id="display_name"
            name="display_name"
            autoComplete="given-name"
            autoCapitalize="words"
            maxLength={40}
            defaultValue={state.status === "error" ? state.name : ""}
            className="h-12 rounded-xl border border-black/15 bg-transparent px-4 text-base outline-none focus:border-foreground dark:border-white/20"
          />
        </>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="h-12 rounded-xl bg-foreground px-4 text-base font-medium text-background disabled:opacity-60"
      >
        {pending ? "Sending…" : "Email me a sign-in link"}
      </button>
      {state.status === "error" ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

// Suspense fallback while the page reads ?next= and the session: same shape,
// but inert, so nothing can be submitted without the real `next`.
export function SignInFormSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="text-sm font-medium">Email</span>
      <div className="h-12 rounded-xl border border-black/15 dark:border-white/20" />
      <div className="h-12 rounded-xl bg-foreground opacity-60" />
    </div>
  );
}
