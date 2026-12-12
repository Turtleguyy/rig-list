import "server-only";
// The one Claude call behind a research run. Server-only: the API key never
// reaches the browser.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ResearchWire, parseResearch, type ResearchResult } from "./schema";
import { SYSTEM_PROMPT, userPrompt, type PromptInput } from "./prompt";
import { describeApiError } from "./errors";

export const RESEARCH_MODEL = "claude-sonnet-5-5";
export const MAX_SEARCHES = 8;
export const MAX_FETCHES = 5;
/** A paused server-tool turn is resumed at most this many times. */
const MAX_CONTINUATIONS = 4;

export type ResearchUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  searches: number;
  fetches: number;
  /** The model that answered (differs from RESEARCH_MODEL if a fallback ran). */
  model: string;
};

export type ResearchOutcome =
  | { ok: true; result: ResearchResult; usage: ResearchUsage }
  | { ok: false; error: string; usage: ResearchUsage };

export type ResearchOptions = { effort?: "low" | "medium" | "high"; signal?: AbortSignal };

export async function researchRig(input: PromptInput, opts: ResearchOptions = {}): Promise<ResearchOutcome> {
  const client = new Anthropic();
  const usage: ResearchUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    searches: 0,
    fetches: 0,
    model: RESEARCH_MODEL,
  };
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: userPrompt(input) }];

  let final: Anthropic.Beta.BetaMessage | null = null;
  try {
    for (let turn = 0; turn <= MAX_CONTINUATIONS; turn++) {
      const stream = client.beta.messages.stream(
        {
          model: RESEARCH_MODEL,
          max_tokens: 32000,
          // Policy declines are re-run on a fallback model inside the same call.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          tools: [
            { type: "web_search_20260318", name: "web_search", max_uses: MAX_SEARCHES },
            { type: "web_fetch_20260318", name: "web_fetch", max_uses: MAX_FETCHES },
          ],
          output_config: { effort: opts.effort ?? "high", format: zodOutputFormat(ResearchWire) },
          messages,
        },
        { signal: opts.signal },
      );
      const message = await stream.finalMessage();
      usage.inputTokens += message.usage.input_tokens;
      usage.outputTokens += message.usage.output_tokens;
      usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
      usage.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
      usage.searches += message.usage.server_tool_use?.web_search_requests ?? 0;
      usage.fetches += message.usage.server_tool_use?.web_fetch_requests ?? 0;
      usage.model = message.model;

      if (message.stop_reason === "pause_turn") {
        // Resume exactly where the server stopped: send the paused turn back unchanged.
        messages.push({ role: "assistant", content: message.content });
        continue;
      }
      final = message;
      break;
    }
  } catch (err) {
    return { ok: false, error: describeApiError(err, opts.signal?.aborted ?? false), usage };
  }

  if (!final) return { ok: false, error: "Research didn't finish (too many paused turns).", usage };
  if (final.stop_reason === "refusal") return { ok: false, error: "The AI declined to research this rig.", usage };
  if (final.stop_reason === "max_tokens") return { ok: false, error: "The AI's answer was cut off.", usage };

  const text = finalText(final.content);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "The AI's answer wasn't valid JSON.", usage };
  }
  const parsed = parseResearch(json);
  if (!parsed.ok) return { ok: false, error: `The AI's answer was invalid (${parsed.error}).`, usage };
  return { ok: true, result: parsed.result, usage };
}

/** The structured answer is the text after the last tool block. */
function finalText(content: Anthropic.Beta.BetaContentBlock[]): string {
  let start = 0;
  content.forEach((block, i) => {
    if (block.type !== "text") start = i + 1;
  });
  return content
    .slice(start)
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}
