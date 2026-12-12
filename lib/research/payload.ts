// Turns a validated research result into what apply_research() writes. Pure,
// so the rules are unit-tested. The database function still has the final
// say on "never overwrite origin 'user'"; this only shapes the data.
import { CARD_FIELDS, isHttpUrl, type ResearchResult } from "./schema";
import { DETAIL_SECTIONS } from "./prompt";
import { formatMoney } from "../format";

export type ApplyPayload = {
  fields: Record<string, { value: unknown; source_url: string | null }>;
  criteria: { criterion_id: string; result: string; note: string; source_url: string | null }[];
  details: { section: string; label: string; value: string; source_url: string | null }[];
};

export const MAX_LISTINGS = 5;

const cleanUrl = (u: string | null | undefined) => (isHttpUrl(u) ? u.trim() : null);

export function buildPayload(
  result: ResearchResult,
  rig: { found_tour_urls: string[]; tour_urls: string[] },
): ApplyPayload {
  const fields: ApplyPayload["fields"] = {};
  for (const f of CARD_FIELDS) {
    const v = result.card[f];
    if (v) fields[f] = { value: v.value, source_url: v.source_url };
  }
  fields.verdict = { value: result.verdict.trim(), source_url: null };
  fields.tone = { value: result.tone, source_url: null };

  const listings = result.listings.filter((l) => isHttpUrl(l.url)).slice(0, MAX_LISTINGS);
  const listingUrls = [...new Set(listings.map((l) => l.url.trim()))];
  if (listingUrls.length) fields.listing_urls = { value: listingUrls, source_url: listingUrls[0] };

  // A found tour joins the earlier finds, unless it's one of ours already.
  const tour = cleanUrl(result.found_tour_url);
  if (tour && !rig.tour_urls.includes(tour)) {
    const found = rig.found_tour_urls.includes(tour) ? rig.found_tour_urls : [...rig.found_tour_urls, tour];
    fields.found_tour_urls = { value: found, source_url: tour };
  }

  const details: ApplyPayload["details"] = result.details
    .filter((d) => d.section.trim() && d.value.trim())
    .map((d) => ({
      section: d.section.trim(),
      label: d.label.trim(),
      value: d.value.trim(),
      source_url: cleanUrl(d.source_url),
    }));
  for (const l of listings) {
    const where = [l.seller, l.location].filter(Boolean).join(" · ") || new URL(l.url).hostname;
    const value = [l.price !== null ? formatMoney(l.price) : "Ask", l.note?.trim()].filter(Boolean).join(" · ");
    details.push({ section: DETAIL_SECTIONS.forSale, label: where, value, source_url: l.url.trim() });
  }

  // One line per section and label: two listings from the same seller and
  // place, or a label the AI repeated, would show twice. The first one wins.
  const seen = new Set<string>();
  const unique = details.filter((d) => {
    const key = `${d.section.toLowerCase()}\u0000${d.label.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // One answer per criterion (the first): a repeated id would make the
  // database refuse the whole write, losing the run.
  const answered = new Set<string>();
  const criteria = result.criteria.filter((c) => !answered.has(c.criterion_id) && answered.add(c.criterion_id));

  return {
    fields,
    criteria: criteria.map((c) => ({
      criterion_id: c.criterion_id,
      result: c.result,
      note: c.note.trim(),
      source_url: cleanUrl(c.source_url),
    })),
    details: unique,
  };
}

/**
 * The pages to try for a banner photo: the manufacturer's first, then every
 * listing (the step's deadline bounds the time, not this count). Maker pages
 * often have no share image; listings usually show the rig itself.
 */
export const MAX_PHOTO_PAGES = 6;
export function photoCandidates(result: ResearchResult): string[] {
  const urls = [result.manufacturer_url, ...result.listings.map((l) => l.url)].filter(isHttpUrl);
  return [...new Set(urls.map((u) => u.trim()))].slice(0, MAX_PHOTO_PAGES);
}
