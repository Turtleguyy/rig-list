// What each part of a research run must return.
//
// Two layers: the *Wire schemas are what the model is constrained to
// (structured outputs allow at most 16 nullable/union parameters, so card
// values travel as {field, value, source_url} rows of strings), and the
// parse* functions turn them into typed values. Anything in a part that
// doesn't validate fails that part: nothing partial is ever written from it.
import { z } from "zod";

/** The card fields the specs part looks up. */
export const SPEC_FIELDS = [
  "year",
  "make",
  "model",
  "type",
  "length_ft",
  "dry_weight_lb",
  "gvwr_lb",
  "pin_weight_lb",
  "sleeps",
  "truck_class",
  "master",
] as const;
/** The card fields the listings part looks up. */
export const LISTING_FIELDS = ["price", "location", "seller"] as const;

export const CARD_FIELDS = [...SPEC_FIELDS, ...LISTING_FIELDS] as const;
export type CardField = (typeof CARD_FIELDS)[number];

const TRUCK_CLASSES = ["half", "3/4", "1-ton", "1-ton dually"] as const;

const CriteriaWire = z.array(
  z.object({
    criterion_id: z.string(),
    result: z.enum(["yes", "partial", "no", "unknown"]),
    note: z.string().describe("Short, e.g. \"Rear bunk room w/ door, ~6'5\" × 8'\""),
    source_url: z.string().nullable(),
  }),
);

export const SpecsWire = z.object({
  card: z
    .array(
      z.object({
        field: z.enum(SPEC_FIELDS),
        value: z.string(),
        source_url: z.string(),
      }),
    )
    .describe(
      "One row per card field you found; leave out a field you couldn't source. Numbers as plain digits. " +
        'type e.g. "Fifth wheel"; pin_weight_lb = dry pin weight; ' +
        `truck_class = smallest class that safely tows it loaded, one of ${TRUCK_CLASSES.map((t) => `"${t}"`).join(", ")}; ` +
        'master = master bedroom location and bed, e.g. "Front, king".',
    ),
  criteria: CriteriaWire,
  details: z.array(
    z.object({
      section: z.string(),
      label: z.string(),
      value: z.string(),
      source_url: z.string().nullable(),
    }),
  ),
  manufacturer_url: z.string().nullable().describe("The manufacturer's product page for this exact model"),
});
export type SpecsWire = z.infer<typeof SpecsWire>;

export const ListingsWire = z.object({
  card: z
    .array(
      z.object({
        field: z.enum(LISTING_FIELDS),
        value: z.string(),
        source_url: z.string(),
      }),
    )
    .describe(
      "One row per field you found; leave out a field you couldn't source. " +
        "price = posted street price in USD from the best current listing, plain digits; " +
        'location = "City, ST" of that listing; seller = "Dealer" or "Private".',
    ),
  price_line: z
    .object({ value: z.string(), source_url: z.string() })
    .nullable()
    .describe("One short line on the price and where it's from, or null if you found no price"),
  listings: z
    .array(
      z.object({
        url: z.string(),
        price: z.number().nullable(),
        location: z.string().nullable(),
        seller: z.string().nullable(),
        note: z.string().describe('e.g. "Sold", "Used, 2025", or ""'),
      }),
    )
    .describe("Up to 5 current for-sale listings, cheapest first"),
});
export type ListingsWire = z.infer<typeof ListingsWire>;

export type CardValues = {
  year: number;
  make: string;
  model: string;
  type: string;
  price: number;
  location: string;
  seller: string;
  length_ft: number;
  dry_weight_lb: number;
  gvwr_lb: number;
  pin_weight_lb: number;
  sleeps: number;
  truck_class: (typeof TRUCK_CLASSES)[number];
  master: string;
};

export type SourcedCard = { [F in CardField]?: { value: CardValues[F]; source_url: string } };

export type SpecsResult = Omit<SpecsWire, "card"> & { card: SourcedCard };
export type ListingsResult = Omit<ListingsWire, "card"> & { card: SourcedCard };

const NUMBER_FIELDS: ReadonlySet<CardField> = new Set([
  "year",
  "price",
  "length_ft",
  "dry_weight_lb",
  "gvwr_lb",
  "pin_weight_lb",
  "sleeps",
]);
const INTEGER_FIELDS: ReadonlySet<CardField> = new Set(["year", "sleeps"]);

/** "14,995", "$66,995", "14995 lb", "41.5 ft" → number; anything else → null. */
export function parseCardNumber(raw: string): number | null {
  const s = raw.trim().replace(/^\$/, "").replace(/,/g, "").replace(/\s*(lbs?|ft|feet|usd)\.?$/i, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

export function isHttpUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export type Parsed<T> = { ok: true; result: T } | { ok: false; error: string };

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  return `${issue?.path.join(".") || "answer"}: ${issue?.message ?? "invalid"}`;
}

/** Card rows into typed values. One bad value rejects the whole part. */
function parseCard(rows: readonly { field: CardField; value: string; source_url: string }[]): Parsed<SourcedCard> {
  const card: Record<string, { value: unknown; source_url: string }> = {};
  for (const row of rows) {
    if (card[row.field]) return { ok: false, error: `card.${row.field}: given twice` };
    if (!isHttpUrl(row.source_url)) return { ok: false, error: `card.${row.field}: no source link` };
    let value: unknown = row.value.trim();
    if (NUMBER_FIELDS.has(row.field)) {
      const n = parseCardNumber(row.value);
      if (n === null || n <= 0) return { ok: false, error: `card.${row.field}: "${row.value}" isn't a number` };
      if (INTEGER_FIELDS.has(row.field) && !Number.isInteger(n)) return { ok: false, error: `card.${row.field}: not a whole number` };
      value = n;
    } else if (row.field === "truck_class") {
      if (!(TRUCK_CLASSES as readonly string[]).includes(value as string)) {
        return { ok: false, error: `card.truck_class: "${row.value}" isn't a truck class` };
      }
    } else if (!value) {
      continue; // an empty string is the same as not found
    }
    card[row.field] = { value, source_url: row.source_url };
  }
  return { ok: true, result: card as SourcedCard };
}

/** Validates the specs part's JSON. Returns the typed result, or why it was rejected. */
export function parseSpecs(json: unknown): Parsed<SpecsResult> {
  const wire = SpecsWire.safeParse(json);
  if (!wire.success) return { ok: false, error: firstIssue(wire.error) };
  const card = parseCard(wire.data.card);
  if (!card.ok) return card;
  return { ok: true, result: { ...wire.data, card: card.result } };
}

/** Validates the listings part's JSON. */
export function parseListings(json: unknown): Parsed<ListingsResult> {
  const wire = ListingsWire.safeParse(json);
  if (!wire.success) return { ok: false, error: firstIssue(wire.error) };
  const card = parseCard(wire.data.card);
  if (!card.ok) return card;
  return { ok: true, result: { ...wire.data, card: card.result } };
}
