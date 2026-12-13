import "server-only";
// Notes → highlights with Claude Haiku, no web search. Server-only: the API
// key never reaches the browser. One job, shared by the route (a note just
// saved) and the backfill script (imported notes).
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeApiError } from "../research/errors";
import { rigTitle } from "../rig-name";
import { HIGHLIGHTS_SYSTEM, HighlightsWire, cleanHighlights, highlightsPrompt } from "./rules";

export const HIGHLIGHTS_MODEL = "claude-haiku-5-5";

export type HighlightsOutcome =
  | { ok: true; texts: string[]; usage: { input: number; output: number } }
  | { ok: false; error: string; usage: { input: number; output: number } };

export async function extractHighlights(input: {
  rigName: string;
  body: string;
  already: string[];
}): Promise<HighlightsOutcome> {
  const client = new Anthropic();
  const usage = { input: 0, output: 0 };
  try {
    const message = await client.messages.parse(
      {
        model: HIGHLIGHTS_MODEL,
        max_tokens: 4000,
        output_config: { effort: "low", format: zodOutputFormat(HighlightsWire) },
        system: HIGHLIGHTS_SYSTEM,
        messages: [{ role: "user", content: highlightsPrompt(input) }],
      },
      // Two tries fit in the route's 60 s (after() runs inside it).
      { timeout: 25_000, maxRetries: 1, signal: AbortSignal.timeout(55_000) },
    );
    usage.input = message.usage.input_tokens;
    usage.output = message.usage.output_tokens;
    if (message.stop_reason === "refusal") return { ok: false, error: "The AI declined to read that note.", usage };
    if (message.stop_reason === "max_tokens") return { ok: false, error: "The AI's answer was cut off.", usage };
    const parsed = HighlightsWire.safeParse(message.parsed_output);
    if (!parsed.success) return { ok: false, error: "The AI's answer was invalid.", usage };
    return { ok: true, texts: cleanHighlights(parsed.data, input.already), usage };
  } catch (err) {
    return { ok: false, error: describeApiError(err, false), usage }; // logged by the caller
  }
}

export type NoteRunResult = "updated" | "unchanged" | "gone" | "failed";

/**
 * Pulls highlights for one note and writes them (apply_highlights keeps
 * pinned and dismissed ones). Runs with the secret key: the caller has
 * already checked access. Logs; never throws.
 */
export async function runHighlights(db: SupabaseClient, noteId: string): Promise<NoteRunResult> {
  const tag = `highlights ${noteId}`;
  try {
    const note = await db
      .from("rig_notes")
      .select("id, body, highlighted_body, rig_id, rigs!inner(list_id, name_raw, year, make, model)")
      .eq("id", noteId)
      .maybeSingle();
    if (note.error) {
      console.error(`${tag}: read: ${note.error.message}`);
      return "failed";
    }
    if (!note.data) return "gone";
    const row = note.data as unknown as {
      body: string;
      highlighted_body: string | null;
      rig_id: string;
      rigs: { list_id: string; name_raw: string; year: number | null; make: string | null; model: string | null };
    };
    if (row.highlighted_body === row.body) return "unchanged";

    const kept = await db.from("rig_highlights").select("text").eq("note_id", noteId).or("pinned.eq.true,dismissed.eq.true");
    if (kept.error) {
      console.error(`${tag}: read kept: ${kept.error.message}`);
      return "failed";
    }
    const already = kept.data.map((h) => h.text as string);

    const t0 = Date.now();
    const outcome = await extractHighlights({ rigName: rigTitle(row.rigs), body: row.body, already });
    console.log(
      `${tag}: ${outcome.ok ? `${outcome.texts.length} facts` : `failed (${outcome.error})`} in ` +
        `${((Date.now() - t0) / 1000).toFixed(1)}s · in ${outcome.usage.input} · out ${outcome.usage.output}`,
    );
    const metered = await db.from("research_runs").insert({
      list_id: row.rigs.list_id,
      rig_id: row.rig_id,
      kind: "highlights",
      input_tokens: outcome.usage.input,
      output_tokens: outcome.usage.output,
      searches: 0,
    });
    if (metered.error) console.error(`${tag}: meter: ${metered.error.message}`);
    if (!outcome.ok) return "failed";

    const applied = await db.rpc("apply_highlights", { p_note_id: noteId, p_body: row.body, p_texts: outcome.texts });
    if (applied.error) {
      console.error(`${tag}: write: ${applied.error.message}`);
      return "failed";
    }
    const result = applied.data as { ok: boolean; reason?: string };
    // The note changed or went away while we read it: its own run follows.
    if (!result.ok) return result.reason === "not_found" ? "gone" : "unchanged";
    return "updated";
  } catch (err) {
    console.error(`${tag}:`, err);
    return "failed";
  }
}
