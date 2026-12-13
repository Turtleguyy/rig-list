"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { listPath } from "@/lib/lists";
import { capture } from "@/lib/analytics";

export async function acceptInvite(token: string) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect(`/invite/${encodeURIComponent(token)}`);
  const userId = data.claims.sub;

  const { data: listId, error } = await supabase.rpc("accept_invite", { p_token: token });
  if (error || !listId) redirect(`/invite/${encodeURIComponent(token)}?error=invite`);
  // accept_invite dropped invite_token from the user's metadata; refresh so
  // the session cookie's JWT stops carrying it. Best-effort.
  await supabase.auth.refreshSession();
  after(() => capture("invite_accepted", userId, { list_id: listId as string, new_account: false }));
  redirect(listPath(listId as string));
}
