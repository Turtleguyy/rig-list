import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveCurrentList, type CurrentList } from "@/lib/lists";
import { signOut } from "@/app/auth/actions";

// Slice 2 placeholder: proves sign-in and the first-list bootstrap.
// The real list screen arrives in slice 3.
export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 px-5"
      style={{
        paddingTop: "max(1.5rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
      }}
    >
      <h1 className="text-3xl font-semibold tracking-tight">Rig List</h1>
      <Suspense fallback={<p className="text-muted">Loading your list…</p>}>
        <CurrentListView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function CurrentListView({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const claims = auth?.claims;
  if (!claims?.sub) redirect("/login");

  const { list: requested } = await searchParams;

  let list: CurrentList;
  let members: number;
  try {
    // A requested ?list= (e.g. just joined from an invite) wins; otherwise
    // your first list, creating "Our rigs" the first time.
    list = await resolveCurrentList(supabase, typeof requested === "string" ? requested : null);
    const { count, error } = await supabase
      .from("list_members")
      .select("*", { count: "exact", head: true })
      .eq("list_id", list.id);
    if (error || count === null) throw new Error(error?.message ?? "no member count");
    members = count;
  } catch (err) {
    console.error("Home: couldn't load the current list:", err);
    return (
      <p role="alert" className="text-red-600 dark:text-red-400">
        Couldn&apos;t load your list. Pull to refresh or try again.
      </p>
    );
  }

  return (
    <>
      <p className="text-muted">
        Signed in as <span className="text-foreground">{String(claims.email ?? "")}</span>
      </p>
      <p>
        List: <span className="font-medium">{list.name}</span>
        <span className="text-muted">
          {" "}
          · {members} member{members === 1 ? "" : "s"}
        </span>
      </p>
      <form action={signOut}>
        <button
          type="submit"
          className="h-11 rounded-xl border border-black/15 px-4 text-base dark:border-white/20"
        >
          Sign out
        </button>
      </form>
    </>
  );
}
