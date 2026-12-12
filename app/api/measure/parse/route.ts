// POST { draftId }: read one of your measurement drafts with Claude Haiku and
// store the proposed rows on it (status 'parsed', or 'failed' with the
// reason). Nothing reaches rig_measurements until you confirm the rows.
import { createClient } from "@/lib/supabase/server";
import { parseMeasurements } from "@/lib/measure/parse";
import { MAX_RAW } from "@/lib/measure/rows";

export const maxDuration = 60;

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { draftId?: unknown } | null;
  const draftId = typeof body?.draftId === "string" ? body.draftId : null;
  if (!draftId || !/^[0-9a-f-]{36}$/i.test(draftId)) return json(400, { error: "Which measurements?" });

  // As the signed-in user: RLS shows only drafts on rigs in your lists, and
  // only the author may update one, so it must be yours.
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return json(401, { error: "Sign in again." });

  const found = await supabase
    .from("measurement_drafts")
    .select("id, raw_text, status, parsed")
    .eq("id", draftId)
    .eq("author_id", userId)
    .maybeSingle();
  if (found.error) return json(500, { error: "Couldn't read your measurements. Try again." });
  if (!found.data) return json(404, { error: "Those measurements aren't here." });
  const draft = found.data as { raw_text: string; status: string; parsed: { rows?: unknown[] } | null };
  if (draft.status === "parsed" || draft.status === "saved") {
    return json(200, { status: draft.status, rows: draft.parsed?.rows ?? [] });
  }
  if (draft.raw_text.length > MAX_RAW) {
    return fail(supabase, draftId, 422, "That's too long to read at once. Split it up.");
  }

  const outcome = await parseMeasurements(draft.raw_text);
  if (!outcome.ok) return fail(supabase, draftId, 502, outcome.error);
  if (outcome.rows.length === 0) {
    return fail(supabase, draftId, 422, "No measurements found in that. Add them by hand below.");
  }

  const saved = await supabase
    .from("measurement_drafts")
    .update({ status: "parsed", parsed: { rows: outcome.rows } })
    .eq("id", draftId)
    .select("id");
  if (saved.error || !saved.data?.length) {
    // The rows still go back: the sheet can confirm them, which saves them.
    console.error(`measure parse ${draftId}: store: ${saved.error?.message ?? "no row"}`);
  }
  return json(200, { status: "parsed", rows: outcome.rows });
}

async function fail(supabase: Awaited<ReturnType<typeof createClient>>, draftId: string, status: number, error: string) {
  const res = await supabase.from("measurement_drafts").update({ status: "failed", parsed: { error } }).eq("id", draftId);
  if (res.error) console.error(`measure parse ${draftId}: mark failed: ${res.error.message}`);
  return json(status, { status: "failed", error });
}
