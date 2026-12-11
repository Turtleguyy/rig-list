import { Suspense } from "react";
import { connection } from "next/server";
import { getSupabaseEnv } from "@/lib/env";

// Slice 1 hello-world: proves the deploy works on a phone and that the
// Supabase env vars reach the server.
export default function Home() {
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-5"
      style={{
        paddingTop: "max(1.5rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
      }}
    >
      <h1 className="text-3xl font-semibold tracking-tight">Rig List</h1>
      <p className="text-muted">Hello from the lot. Slice 1 is deployed.</p>
      <Suspense
        fallback={<p className="text-sm text-muted">Supabase: checking…</p>}
      >
        <SupabaseStatus />
      </Suspense>
    </main>
  );
}

async function SupabaseStatus() {
  await connection(); // check on every request, not at build time

  const env = getSupabaseEnv();
  let label = "not configured";
  let ok = false;

  if (env) {
    try {
      const res = await fetch(`${env.url}/auth/v1/health`, {
        headers: { apikey: env.publishableKey },
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      ok = res.ok;
      label = ok ? "reachable" : `error ${res.status}`;
    } catch {
      label = "unreachable";
    }
  }

  return (
    <p className="text-sm text-muted">
      Supabase: {ok ? "✓" : "✗"} {label}
    </p>
  );
}
