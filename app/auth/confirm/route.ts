import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";
import { listPath } from "@/lib/lists";

// Landing page for the magic link. The email templates link here with a
// token_hash (works in any browser, e.g. a link opened in Safari after asking
// from the home-screen app). A PKCE ?code= is accepted as a fallback.
// With ?invite=<token>, the invite is accepted before landing on the list.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const code = params.get("code");
  const invite = params.get("invite");
  const next = safeNext(params.get("next"));

  const supabase = await createClient();

  let authError: unknown = null;
  if (tokenHash && type) {
    ({ error: authError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type }));
  } else if (code) {
    ({ error: authError } = await supabase.auth.exchangeCodeForSession(code));
  } else {
    authError = new Error("missing token");
  }

  if (authError) {
    const url = new URL(invite ? `/invite/${encodeURIComponent(invite)}` : "/login", request.url);
    url.searchParams.set("error", "link");
    return NextResponse.redirect(url);
  }

  if (invite) {
    const { data: listId, error } = await supabase.rpc("accept_invite", { p_token: invite });
    if (error || !listId) {
      const url = new URL(`/invite/${encodeURIComponent(invite)}`, request.url);
      url.searchParams.set("error", "invite");
      return NextResponse.redirect(url);
    }
    // accept_invite dropped invite_token from the user's metadata; refresh so
    // the session cookie's JWT stops carrying it. Best-effort.
    await supabase.auth.refreshSession();
    // Land on the list just joined, not the user's oldest list.
    return NextResponse.redirect(new URL(listPath(listId as string), request.url));
  }

  return NextResponse.redirect(new URL(next, request.url));
}
