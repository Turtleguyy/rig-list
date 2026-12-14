// The research prompts. A run is two web lookups at once (specs and
// listings), each with its own prompt, then a verdict from what they found (see
// ../recheck/rules.ts). The rules are generic; everything about who's
// shopping (context and criteria) comes from the list's rows at run time,
// never from constants here.

export type PromptCriterion = { id: string; name: string; description: string; kind: "must" | "nice" };

export type PromptInput = {
  nameRaw: string;
  tourUrls: string[];
  listingUrls: string[];
  context: string;
  criteria: PromptCriterion[];
};

export const DETAIL_SECTIONS = {
  fullSpecs: "Full specs",
  truck: "Truck & payload",
  ac: "A/C",
  forSale: "For sale",
} as const;

/** The specs part's lines under "Full specs". (The price line is under "For sale", from the listings part.) */
export const FULL_SPEC_LABELS = [
  "Beds",
  "Baths",
  "Rooms",
  "W/D",
  "Climate",
  "Size",
  "Tanks",
  "Power",
  "Watch-outs",
] as const;

/** The label of the price line under "For sale". */
export const PRICE_LABEL = "Price";

const GROUND_RULES = `Ground rules
- Research the exact year, make and model the user typed. Floorplan codes matter: a 414LJMJ is not a 414LJ. If the exact year has no published specs yet, you may use the nearest model year's spec page but say so in the value.
- Use web_search to find pages and web_fetch to read them; snippets alone are not enough for numbers.
- Every value needs a source_url: a page you actually read that states it. If you can't find a value, return null for it (or leave it out). Unknown means null. Never guess, never estimate from similar models (except the clearly labelled cases below).
- Numbers are plain numbers: 41.5 not "41' 6\\"", 14995 not "14,995 lb".
- Sites that often block automated reading: rvingplanet, Blue Compass, Bish's, General RV list pages, rvtrader, rvusa. Camping World product pages, RVenvy, autotrader RV pages and the manufacturers' own sites usually work.`;

/** Stable across runs (so it caches): the rules, not the rig or the list. */
export const SPECS_SYSTEM = `You research RVs (mostly fifth wheels) for people shopping to live in one. Your part: one rig's specs and how it fits the shoppers. Another lookup finds its price and listings at the same time, so don't search for those.

${GROUND_RULES}
- Prefer the manufacturer's spec page; a dealer listing's spec table is the next best source.

What matters to this list
- The user message gives the list's context (who's shopping, how they'll live) and its criteria. Judge the rig against every criterion: yes, partial, no, or unknown, with a short note and the source that shows it. Return exactly one result per criterion id, using the ids given.
- A criterion that turns only on price, or on what's for sale, is "unknown" here: the price lookup runs separately.

Details
Return these detail lines (skip a line rather than guess):
- Section "${DETAIL_SECTIONS.fullSpecs}", labels: ${FULL_SPEC_LABELS.join(", ")}. "Rooms" describes the bedrooms and any bunk/flex/office room and whether they have doors. "Watch-outs" lists known problems, recalls or trade-offs.
- Section "${DETAIL_SECTIONS.truck}": the loaded pin weight (about 20–22% of GVWR) against typical truck payloads, and which truck class it needs (half-ton, 3/4-ton, 1-ton SRW, 1-ton dually).
- Section "${DETAIL_SECTIONS.ac}": A/C units standard, the factory maximum, and whether more can be added.
Use label "" only if a line needs none.

Finish with the JSON object the response format asks for, and nothing else.`;

export const LISTINGS_SYSTEM = `You research RVs (mostly fifth wheels) for people shopping to live in one. Your part: what this exact rig sells for, and where. Another lookup covers its specs at the same time, so don't research those.

${GROUND_RULES}
- Use real dealer and private listings.

Listings
- Search for this exact model for sale, then open the listings themselves with web_fetch and read each unit's price there. A search-results or inventory page that shows several units is not a listing: never return one as a listing, and never take a price from one unless you can tell which unit it belongs to.
- If a page can't be read, try another listing instead of giving up. Use your page reads.
- A listing's price is null if the page you read doesn't show one ("Call for price").

Price
- Prefer a posted street price on a current listing. Ignore MSRP unless nothing else exists, and say "MSRP" in the price line if you use it.
- If the only posted price is on a unit that already sold, use it and say so in the price line.
- Custom or made-to-order builds: label any price as "ESTIMATE" in the price line.
- price_line is one short line for the card, e.g. "$66,995 street at Camping World, Denver; MSRP $89,000".
- Return up to 5 current for-sale listings (dealer or private), cheapest first. Mark sold ones in the note.

Finish with the JSON object the response format asks for, and nothing else.`;

function header(input: PromptInput, opts: { tours: boolean; listings: boolean }): string[] {
  const lines = [`Rig: ${input.nameRaw}`];
  if (opts.tours && input.tourUrls.length) lines.push(`Tour video(s) the shoppers sent: ${input.tourUrls.join(", ")}`);
  if (opts.listings && input.listingUrls.length) lines.push(`Listing(s) the shoppers already have: ${input.listingUrls.join(", ")}`);
  return lines;
}

export function specsPrompt(input: PromptInput): string {
  const lines = header(input, { tours: true, listings: true });
  lines.push("", "List context:", input.context.trim() || "(none given)", "", "Criteria:");
  if (input.criteria.length) {
    for (const c of input.criteria) {
      lines.push(`- id ${c.id} · ${c.kind === "must" ? "MUST-HAVE" : "nice to have"} · ${c.name}: ${c.description || "(no description)"}`);
    }
  } else {
    lines.push("(none: return an empty criteria array)");
  }
  return lines.join("\n");
}

export function listingsPrompt(input: PromptInput): string {
  return header(input, { tours: false, listings: true }).join("\n");
}
