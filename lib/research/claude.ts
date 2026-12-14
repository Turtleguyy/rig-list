import "server-only";
// One web-research call (a part of a research run). Server-only: the API key
// never reaches the browser. Streams, so the job can say what it's doing
// (each search and page read) while the call runs.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { describeApiError } from "./errors";

export const RESEARCH_MODEL = "claude-sonnet-5-5";
/** A paused server-tool turn is resumed at most this many times. */
const MAX_CONTINUATIONS = 4;

/**
 * The research budget, split across the lookups: 6 searches and 7 page
 * reads in all. Page reads are capped in size: most of a dealer page is
 * clutter, and every token read is paid for (and read again on each resumed
 * turn). Listings need their pages read (search results don't give a
 * unit's price reliably), but a unit's price and place are near the top.
 */
export const LOOKUPS = {
  specs: { maxSearches: 3, maxFetches: 3, maxPageTokens: 12_000 },
  listings: { maxSearches: 3, maxFetches: 4, maxPageTokens: 10_000 },
} as const;

export type ResearchUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  searches: number;
  fetches: number;
  /** The model that answered (differs from RESEARCH_MODEL if a fallback ran). */
  model: string;
  /** Searches and page reads that failed, e.g. "fetch rvtrader.com: url_not_accessible" (for the logs). */
  webErrors: string[];
};

export const emptyUsage = (): ResearchUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  searches: 0,
  fetches: 0,
  model: RESEARCH_MODEL,
  webErrors: [],
});

export function addUsage(into: ResearchUsage, more: ResearchUsage): void {
  into.inputTokens += more.inputTokens;
  into.outputTokens += more.outputTokens;
  into.cacheReadTokens += more.cacheReadTokens;
  into.cacheWriteTokens += more.cacheWriteTokens;
  into.searches += more.searches;
  into.fetches += more.fetches;
  if (more.model !== RESEARCH_MODEL) into.model = more.model;
  into.webErrors.push(...more.webErrors);
}

/** The failed web steps in a turn, by what they tried. */
function webErrors(content: Anthropic.Beta.BetaContentBlock[]): string[] {
  const tried = new Map<string, unknown>();
  const out: string[] = [];
  for (const block of content) {
    if (block.type === "server_tool_use") tried.set(block.id, block.input);
    else if (block.type === "web_fetch_tool_result" && block.content.type === "web_fetch_tool_result_error") {
      const url = (tried.get(block.tool_use_id) as { url?: unknown } | undefined)?.url;
      let host = "?";
      try {
        host = new URL(String(url)).hostname.replace(/^www\./, "");
      } catch {}
      out.push(`fetch ${host}: ${block.content.error_code}`);
    } else if (block.type === "web_search_tool_result" && !Array.isArray(block.content)) {
      out.push(`search: ${block.content.error_code}`);
    }
  }
  return out;
}

export type CallOutcome = { ok: true; json: unknown; usage: ResearchUsage } | { ok: false; error: string; usage: ResearchUsage };

export type WebCall = {
  system: string;
  prompt: string;
  /** The response format the answer must match. */
  wire: z.ZodType;
  maxSearches: number;
  /** 0: no page reads. */
  maxFetches: number;
  /** Caps how much of one page goes into the call (tokens): most of a dealer page is clutter. */
  maxPageTokens: number;
  effort?: "low" | "medium" | "high";
  signal?: AbortSignal;
  /** Each web step as it starts: tool name and its input ({query} or {url}). */
  onTool?: (tool: string, input: unknown) => void;
};

export async function webCall(call: WebCall): Promise<CallOutcome> {
  const client = new Anthropic();
  const usage = emptyUsage();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: call.prompt }];
  const tools: Anthropic.Beta.BetaToolUnion[] = [{ type: "web_search_20260318", name: "web_search", max_uses: call.maxSearches }];
  if (call.maxFetches > 0) {
    tools.push({ type: "web_fetch_20260318", name: "web_fetch", max_uses: call.maxFetches, max_content_tokens: call.maxPageTokens });
  }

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
          system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
          tools,
          output_config: { effort: call.effort ?? "high", format: zodOutputFormat(call.wire) },
          messages,
        },
        { signal: call.signal },
      );
      if (call.onTool) {
        const onTool = call.onTool;
        stream.on("contentBlock", (block) => {
          if (block.type === "server_tool_use") onTool(block.name, block.input);
        });
      }
      const message = await stream.finalMessage();
      usage.inputTokens += message.usage.input_tokens;
      usage.outputTokens += message.usage.output_tokens;
      usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
      usage.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
      usage.searches += message.usage.server_tool_use?.web_search_requests ?? 0;
      usage.fetches += message.usage.server_tool_use?.web_fetch_requests ?? 0;
      usage.model = message.model;
      usage.webErrors.push(...webErrors(message.content));

      if (message.stop_reason === "pause_turn") {
        // Resume exactly where the server stopped: send the paused turn back unchanged.
        messages.push({ role: "assistant", content: message.content });
        continue;
      }
      final = message;
      break;
    }
  } catch (err) {
    return { ok: false, error: describeApiError(err, call.signal?.aborted ?? false), usage };
  }

  if (!final) return { ok: false, error: "The AI didn't finish (too many paused turns).", usage };
  if (final.stop_reason === "refusal") return { ok: false, error: "The AI declined to research this rig.", usage };
  if (final.stop_reason === "max_tokens") return { ok: false, error: "The AI's answer was cut off.", usage };

  try {
    return { ok: true, json: JSON.parse(finalText(final.content)), usage };
  } catch {
    return { ok: false, error: "The AI's answer wasn't valid JSON.", usage };
  }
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
