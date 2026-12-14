// Turns each part of a research run into what apply_research_part() writes.
// Pure, so the rules are unit-tested. The database function still has the
// final say on "never overwrite origin 'user'"; this only shapes the data.
//
// Each part owns its detail sections (specs: Full specs, Truck & payload,
// A/C; listings: For sale) and replaces only the AI lines in those, so the
// parts can land in any order without undoing each other.
import { CARD_FIELDS, isHttpUrl, type ListingsResult, type SourcedCard, type SpecsResult } from "./schema";
import { DETAIL_SECTIONS, PRICE_LABEL } from "./prompt";
import { formatMoney } from "../format";
import type { CriterionResult } from "../rig-types";

type Detail = { section: string; label: string; value: string; source_url: string | null };
export type Answer = { criterion_id: string; result: CriterionResult; note: string; source_url: string | null };

export type PartPayload = {
  fields: Record<string, { value: unknown; source_url: string | null }>;
  /** Upserted (never over ours). With `finish`, AI answers not in here are dropped. */
  criteria?: Answer[];
  /** The AI lines in these sections are replaced by `details`. */
  sections?: string[];
  details?: Detail[];
  /** The last write of a run: marks it done, or failed with `error`. */
  finish?: boolean;
  /** With `finish`: the sections the parts own. AI lines anywhere else are from older runs, and go. */
  keep_sections?: string[];
  error?: string | null;
};

export const MAX_LISTINGS = 5;
export const SPEC_SECTIONS = [DETAIL_SECTIONS.fullSpecs, DETAIL_SECTIONS.truck, DETAIL_SECTIONS.ac] as const;
export const LISTING_SECTIONS = [DETAIL_SECTIONS.forSale] as const;

const cleanUrl = (u: string | null | undefined) => (isHttpUrl(u) ? u.trim() : null);

function cardFields(card: SourcedCard): PartPayload["fields"] {
  const fields: PartPayload["fields"] = {};
  for (const f of CARD_FIELDS) {
    const v = card[f];
    if (v) fields[f] = { value: v.value, source_url: v.source_url };
  }
  return fields;
}

/**
 * One line per section and label: two listings from the same seller and
 * place, or a label the AI repeated, would show twice. The first one wins.
 */
function uniqueLines(details: Detail[]): Detail[] {
  const seen = new Set<string>();
  return details.filter((d) => {
    const key = `${d.section.toLowerCase()}\u0000${d.label.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * One answer per criterion (the first), mapped from the model's short ids
 * (c1, c2…) back to the list's; unknown ids are dropped. A repeated id would
 * make the database refuse the whole write.
 */
export function mapAnswers(answers: SpecsResult["criteria"], shortIds: ReadonlyMap<string, string>): Answer[] {
  const seen = new Set<string>();
  const out: Answer[] = [];
  for (const a of answers) {
    const id = shortIds.get(a.criterion_id.trim());
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ criterion_id: id, result: a.result, note: a.note.trim(), source_url: cleanUrl(a.source_url) });
  }
  return out;
}

/** Specs: the spec card fields, the criteria answers, and the Full specs / Truck / A/C lines. */
export function buildSpecsPayload(result: SpecsResult, shortIds: ReadonlyMap<string, string>): PartPayload {
  const owned = new Set<string>(SPEC_SECTIONS.map((s) => s.toLowerCase()));
  const details = result.details
    .map((d) => ({ section: d.section.trim(), label: d.label.trim(), value: d.value.trim(), source_url: cleanUrl(d.source_url) }))
    // A section of its own invention would never be replaced by a later run.
    .filter((d) => d.value && owned.has(d.section.toLowerCase()))
    .map((d) => ({ ...d, section: SPEC_SECTIONS.find((s) => s.toLowerCase() === d.section.toLowerCase())! }));
  return {
    fields: cardFields(result.card),
    criteria: mapAnswers(result.criteria, shortIds),
    sections: [...SPEC_SECTIONS],
    details: uniqueLines(details),
  };
}

/** Listings: price, where it is, the listing links, and the For sale lines (price line first). */
export function buildListingsPayload(result: ListingsResult): PartPayload {
  const fields = cardFields(result.card);
  const listings = result.listings.filter((l) => isHttpUrl(l.url)).slice(0, MAX_LISTINGS);
  const listingUrls = [...new Set(listings.map((l) => l.url.trim()))];
  if (listingUrls.length) fields.listing_urls = { value: listingUrls, source_url: listingUrls[0] };

  const details: Detail[] = [];
  const priceLine = result.price_line?.value.trim();
  if (priceLine) {
    details.push({ section: DETAIL_SECTIONS.forSale, label: PRICE_LABEL, value: priceLine, source_url: cleanUrl(result.price_line?.source_url) });
  }
  for (const l of listings) {
    const where = [l.seller, l.location].filter(Boolean).join(" · ") || new URL(l.url).hostname;
    const value = [l.price !== null ? formatMoney(l.price) : "Ask", l.note?.trim()].filter(Boolean).join(" · ");
    details.push({ section: DETAIL_SECTIONS.forSale, label: where, value, source_url: l.url.trim() });
  }
  // Found nothing at all (no price, no listings): the last run's For sale
  // lines stay, as its price and links do.
  if (!details.length) return { fields };
  return { fields, sections: [...LISTING_SECTIONS], details: uniqueLines(details) };
}

/**
 * The verdict step's write, which ends the run. Criteria: the specs part's
 * sourced answer where it settled the question, else the verdict step's
 * answer (it also sees the price, measurements and our notes). Criteria
 * decided by us are left out (the database skips them anyway).
 */
export function buildFinishPayload(
  criteria: readonly { id: string }[],
  researched: readonly Answer[],
  judged: readonly { criterion_id: string; result: CriterionResult; note: string }[],
  verdict: { verdict: string; tone: "win" | "maybe" | "no" },
  ours: ReadonlySet<string>,
  error: string | null,
): PartPayload {
  const fromSpecs = new Map(researched.map((a) => [a.criterion_id, a]));
  const fromJudge = new Map(judged.map((a) => [a.criterion_id, a]));
  const answers: Answer[] = [];
  for (const c of criteria) {
    if (ours.has(c.id)) continue;
    const r = fromSpecs.get(c.id);
    if (r && r.result !== "unknown") {
      answers.push(r);
      continue;
    }
    const j = fromJudge.get(c.id);
    if (j) answers.push({ criterion_id: c.id, result: j.result, note: j.note, source_url: null });
    else if (r) answers.push(r);
  }
  return {
    fields: {
      verdict: { value: verdict.verdict.trim(), source_url: null },
      tone: { value: verdict.tone, source_url: null },
    },
    criteria: answers,
    finish: true,
    keep_sections: [...SPEC_SECTIONS, ...LISTING_SECTIONS],
    error,
  };
}

/**
 * The pages to try for a banner photo: the manufacturer's first, then every
 * listing (the step's deadline bounds the time, not this count). Maker pages
 * often have no share image; listings usually show the rig itself.
 */
export const MAX_PHOTO_PAGES = 6;
export function photoCandidates(manufacturerUrl: string | null | undefined, listingUrls: readonly string[]): string[] {
  const urls = [manufacturerUrl, ...listingUrls].filter(isHttpUrl);
  return [...new Set(urls.map((u) => u.trim()))].slice(0, MAX_PHOTO_PAGES);
}
