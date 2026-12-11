import type { SupabaseClient } from "@supabase/supabase-js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CurrentList = { id: string; name: string };

/**
 * The list to show the signed-in user. A requested list id (e.g. the list an
 * invite just joined, passed as /?list=<id>) wins if they can see it (RLS
 * decides). Otherwise their first list, creating "Our rigs" if they have none.
 */
export async function resolveCurrentList(
  supabase: SupabaseClient,
  requested?: string | null,
): Promise<CurrentList> {
  if (requested && UUID.test(requested)) {
    const { data, error } = await supabase.from("lists").select("id, name").eq("id", requested).maybeSingle();
    if (error) throw new Error(`Couldn't load the list: ${error.message}`);
    if (data) return data;
  }

  const { data: id, error: bootError } = await supabase.rpc("bootstrap_list");
  if (bootError || !id) throw new Error(`Couldn't set up your list: ${bootError?.message ?? "no id"}`);

  const { data, error } = await supabase.from("lists").select("id, name").eq("id", id).single();
  if (error || !data) throw new Error(`Couldn't load the list: ${error?.message ?? "not found"}`);
  return data;
}

/** Where to land after joining a list. */
export function listPath(listId: string) {
  return `/?list=${encodeURIComponent(listId)}`;
}
