"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { listPath } from "@/lib/lists";

export async function acceptInvite(token: string) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect(`/invite/${encodeURIComponent(token)}`);

  const { data: listId, error } = await supabase.rpc("accept_invite", { p_token: token });
  if (error || !listId) redirect(`/invite/${encodeURIComponent(token)}?error=invite`);
  // accept_invite dropped invite_token from the user's metadata; refresh so
  // the session cookie's JWT stops carrying it. Best-effort.
  await supabase.auth.refreshSession();
  redirect(listPath(listId as string));
}
