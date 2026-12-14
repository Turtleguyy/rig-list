import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveCurrentList } from "@/lib/lists";
import { afterPair, fetchAll, type Row } from "@/lib/fetch-all";
import { activeRigsPerGroup } from "@/lib/sections";
import { contentVersion } from "@/lib/content-version";
import type { Criterion, Group, Status } from "@/lib/rig-types";
import { PageColumn } from "@/app/_ui/page-column";
import { Band, bandViewport } from "@/app/_ui/band";
import { SettingsView, type SettingsData } from "./settings-view";
import type { Invite, Person } from "./people";

export const viewport = bandViewport;

export default function SettingsPage({ searchParams }: PageProps<"/settings">) {
  return (
    <PageColumn width="form">
      <Suspense
        fallback={
          <div aria-busy="true" aria-label="Loading settings" className="flex flex-col gap-4">
            <Band as="div" className="h-44" />
            <div className="h-64 animate-pulse rounded-2xl bg-surface" />
          </div>
        }
      >
        <Settings searchParams={searchParams} />
      </Suspense>
    </PageColumn>
  );
}

async function Settings({ searchParams }: { searchParams: PageProps<"/settings">["searchParams"] }) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const me = auth?.claims?.sub;
  if (!me) redirect("/login");

  const { list: requested } = await searchParams;

  let data: SettingsData;
  try {
    const { id } = await resolveCurrentList(supabase, typeof requested === "string" ? requested : null);
    const exact = { count: "exact" } as const;
    const [list, groups, criteria, rigGroups, rigCriteria, members, invites] = await Promise.all([
      supabase.from("lists").select("id, name, context").eq("id", id).single(),
      fetchAll<Row>("groups", (after) => {
        let q = supabase.from("groups").select("id, list_id, name, position, created_at", exact).eq("list_id", id);
        if (after) q = q.gt("id", after.id as string);
        return q.order("id");
      }),
      fetchAll<Row>("list_criteria", (after) => {
        let q = supabase
          .from("list_criteria")
          .select("id, list_id, name, description, kind, position, revision, created_at", exact)
          .eq("list_id", id);
        if (after) q = q.gt("id", after.id as string);
        return q.order("id");
      }),
      // Only for the counts in the delete confirms, but paged anyway so they're
      // right on a big list. Each filing comes with its rig's status: Pass/Sold
      // rigs stay in "Passed & sold", so they don't count as moving.
      fetchAll<Row>("rig_groups", (after) => {
        let q = supabase.from("rig_groups").select("group_id, rig_id, rigs!inner(status)", exact).eq("list_id", id);
        if (after) q = q.gt("rig_id", after.rig_id as string);
        return q.order("rig_id");
      }),
      fetchAll<Row>("rig_criteria", (after) => {
        let q = supabase
          .from("rig_criteria")
          .select("criterion_id, rig_id, list_criteria!inner(list_id)", exact)
          .eq("list_criteria.list_id", id);
        if (after) q = q.or(afterPair("rig_id", "criterion_id", after));
        return q.order("rig_id").order("criterion_id");
      }),
      supabase.from("list_members").select("user_id, role, created_at").eq("list_id", id).order("created_at"),
      // RLS: only owners see invites; everyone else gets none.
      supabase
        .from("list_invites")
        .select("id, token, expires_at")
        .eq("list_id", id)
        .is("revoked_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false }),
    ]);
    if (members.error) throw new Error(`members: ${members.error.message}`);
    if (invites.error) throw new Error(`invites: ${invites.error.message}`);
    const memberIds = members.data.map((m) => m.user_id as string);
    const profiles = await supabase.from("profiles").select("id, display_name").in("id", memberIds);
    if (profiles.error) throw new Error(`profiles: ${profiles.error.message}`);
    const nameOf = new Map(profiles.data.map((p) => [p.id as string, (p.display_name as string) || ""]));
    if (list.error || !list.data) throw new Error(list.error?.message ?? "list not found");
    const count = (ids: string[]) => {
      const out: Record<string, number> = {};
      for (const k of ids) out[k] = (out[k] ?? 0) + 1;
      return out;
    };
    data = {
      list: list.data,
      groups: groups as Group[],
      criteria: criteria as Criterion[],
      rigsPerGroup: activeRigsPerGroup(
        rigGroups.map((r) => ({ group_id: r.group_id as string, status: (r.rigs as { status: Status }).status })),
      ),
      answersPerCriterion: count(rigCriteria.map((r) => r.criterion_id as string)),
      me,
      people: members.data.map(
        (m): Person => ({
          user_id: m.user_id as string,
          role: m.role as Person["role"],
          display_name: nameOf.get(m.user_id as string) ?? "",
        }),
      ),
      invites: invites.data as Invite[],
    };
  } catch (err) {
    console.error("Settings: couldn't load the list:", err);
    return (
      <p role="alert" className="text-bad">
        Couldn&apos;t load the list settings. Pull to refresh or try again.
      </p>
    );
  }

  // The form fills its inputs once, so new data (e.g. the partner renamed a
  // group, or this route came back from Next's cache) remounts it.
  return <SettingsView key={`${data.list.id}:${contentVersion(data)}`} data={data} />;
}
