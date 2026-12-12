import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveCurrentList } from "@/lib/lists";
import { loadListData, type ListData } from "@/lib/list-data";
import { ListView } from "@/app/_list/list-view";
import { PageColumn } from "@/app/_ui/page-column";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <PageColumn>
      <Suspense fallback={<ListSkeleton />}>
        <CurrentListView searchParams={searchParams} />
      </Suspense>
    </PageColumn>
  );
}

async function CurrentListView({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) redirect("/login");

  const { list: requested } = await searchParams;

  let data: ListData;
  try {
    // A requested ?list= (e.g. just joined from an invite) wins; otherwise
    // your first list, creating "Our rigs" the first time.
    const list = await resolveCurrentList(supabase, typeof requested === "string" ? requested : null);
    data = await loadListData(supabase, list.id);
  } catch (err) {
    console.error("Home: couldn't load the current list:", err);
    return (
      <p role="alert" className="text-bad">
        Couldn&apos;t load your list. Pull to refresh or try again.
      </p>
    );
  }

  return <ListView key={data.list.id} data={data} me={userId} />;
}

function ListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading your list" className="flex flex-col gap-4">
      <div className="h-9 w-40 animate-pulse rounded-lg bg-line" />
      <div className="h-10 animate-pulse rounded-xl bg-line" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-48 animate-pulse rounded-xl bg-surface" />
      ))}
    </div>
  );
}
