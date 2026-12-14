// Measures one research run's two lookups without touching the database:
// prints each one's time, tokens and searches, and its validated JSON (the
// verdict step needs the database, so it isn't run). Costs real money.
// Usage:
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/research-once.ts "2026 Grand Design Solitude 414LJMJ"
// No list context or criteria from the database are used (that data stays there).
import { LOOKUPS, webCall, type ResearchUsage } from "../lib/research/claude";
import { LISTINGS_SYSTEM, SPECS_SYSTEM, listingsPrompt, specsPrompt, type PromptInput } from "../lib/research/prompt";
import { ListingsWire, SpecsWire, parseListings, parseSpecs } from "../lib/research/schema";

const name = process.argv[2];
if (!name) {
  console.error('Usage: research-once.ts "<full rig name>"');
  process.exit(1);
}

const input: PromptInput = {
  nameRaw: name,
  tourUrls: [],
  listingUrls: [],
  context: "Test list: a retired couple travelling part-time with a large dog; they cook outdoors most nights.",
  criteria: [
    { id: "c1", name: "Dog space", description: "Room for a large crate out of the walkway", kind: "must" },
    { id: "c2", name: "Outdoor kitchen", description: "A built-in outdoor kitchen, or at least an outside grill hookup", kind: "nice" },
  ],
};

async function timed(label: string, run: () => Promise<{ ok: boolean; usage: ResearchUsage; json?: unknown; error?: string }>, parse: (j: unknown) => unknown) {
  const t0 = Date.now();
  const out = await run();
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(JSON.stringify({ part: label, seconds, ok: out.ok, error: out.error ?? null, usage: out.usage }));
  if (out.usage.webErrors.length) console.log(`${label} failed web steps: ${out.usage.webErrors.join(", ")}`);
  if (out.ok) console.log(JSON.stringify(parse(out.json), null, 2));
}

async function main() {
  const t0 = Date.now();
  await Promise.all([
    timed(
      "specs",
      () => webCall({ system: SPECS_SYSTEM, prompt: specsPrompt(input), wire: SpecsWire, ...LOOKUPS.specs }),
      parseSpecs,
    ),
    timed(
      "listings",
      () => webCall({ system: LISTINGS_SYSTEM, prompt: listingsPrompt(input), wire: ListingsWire, ...LOOKUPS.listings }),
      parseListings,
    ),
  ]);
  console.log(`both lookups: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
