import "server-only";
// Turns a dictated line of tape measurements into rows, with Claude Haiku and
// no web search. Server-only: the API key never reaches the browser.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { describeApiError } from "../research/errors";
import { ParseWire, cleanRows } from "./rows";
import type { ParsedRow } from "../measurements";

export const PARSE_MODEL = "claude-haiku-5-5";

const SYSTEM = `You turn tape measurements, dictated or typed inside an RV, into rows.

Each row: area (short and plain, e.g. "Bunk room", "Loft", "Dinette", "Hallway (slides in)"), dimension (width, length, height, depth, headroom, or other), value_in (the length in inches), note (anything else said about that value, or null).

How people say lengths:
- A single number is inches: "77" or "77 inches" = 77. "72.5" = 72.5.
- Feet and inches: 6'5", 6′5″, "6 foot 5", "6 5", "six five" = 77. "8 feet" or "8 foot" = 96. When two numbers stand together and the second is under 12, they are feet and inches.
- "A by B" means two rows for that area: width A, then length B. "77 by 96" = width 77, length 96. "6 5 by 8" = width 77, length 96.
- "wide" = width, "long" or "deep" (for a bed) = length, "deep" (for a counter, closet or shower) = depth, "tall" or "high" = height, "headroom" = headroom, "ceiling" = height.

Rules:
- Only what was said. Never invent, estimate or complete a measurement.
- A hallway, doorway, step or opening given one number is its width, unless another dimension is said.
- Each area name applies until a new one is said ("loft headroom 34, width 60" = two Loft rows).
- If nothing in the text is a measurement, return no rows.`;

export type ParseOutcome = { ok: true; rows: ParsedRow[] } | { ok: false; error: string };

export async function parseMeasurements(rawText: string): Promise<ParseOutcome> {
  const client = new Anthropic();
  try {
    const message = await client.messages.parse(
      {
        model: PARSE_MODEL,
        max_tokens: 2000,
        system: SYSTEM,
        output_config: { format: zodOutputFormat(ParseWire) },
        messages: [{ role: "user", content: rawText }],
      },
      { timeout: 30_000, maxRetries: 1 },
    );
    console.log(
      `measure parse: ${message.usage.input_tokens} in / ${message.usage.output_tokens} out tokens (${message.model})`,
    );
    if (message.stop_reason === "refusal") return { ok: false, error: "The AI declined to read that." };
    if (message.stop_reason === "max_tokens") return { ok: false, error: "The AI's answer was cut off." };
    const parsed = ParseWire.safeParse(message.parsed_output);
    if (!parsed.success) return { ok: false, error: "The AI's answer was invalid." };
    return { ok: true, rows: cleanRows(parsed.data) };
  } catch (err) {
    return { ok: false, error: describeApiError(err, false) };
  }
}
