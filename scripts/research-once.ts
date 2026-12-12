// Measures one research run without touching the database: prints the time,
// tokens, searches and the validated JSON. Usage:
//   node --env-file=.env.local --conditions=react-server --import tsx scripts/research-once.ts "2026 Grand Design Solitude 414LJMJ" [effort]
// No list context or criteria are passed (that data stays in the database).
import { researchRig } from "../lib/research/claude";

const name = process.argv[2];
const effort = (process.argv[3] ?? "high") as "low" | "medium" | "high";
if (!name) {
  console.error('Usage: research-once.ts "<full rig name>" [low|medium|high]');
  process.exit(1);
}

async function main() {
const t0 = Date.now();
const out = await researchRig(
  {
    nameRaw: name,
    tourUrls: [],
    listingUrls: [],
    context: "Test list: a retired couple travelling part-time with a large dog; they cook outdoors most nights.",
    criteria: [
      { id: "3f1c2a9e-7b4d-4e21-9a0c-5d8e6f7a1b2c", name: "Dog space", description: "Room for a large crate out of the walkway", kind: "must" },
      { id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", name: "Outdoor kitchen", description: "A built-in outdoor kitchen, or at least an outside grill hookup", kind: "nice" },
    ],
  },
  { effort },
);
const seconds = ((Date.now() - t0) / 1000).toFixed(1);
console.log(JSON.stringify({ seconds, effort, ok: out.ok, usage: out.usage, error: out.ok ? null : out.error }, null, 2));
if (out.ok) {
  const r = out.result;
  console.log(JSON.stringify({ criteria: r.criteria.map((c) => c.criterion_id), details: r.details.length, listings: r.listings.length, manufacturer_url: r.manufacturer_url }, null, 2));
  console.log(JSON.stringify(r, null, 2));
}
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
