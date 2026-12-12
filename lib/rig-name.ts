// Pure helpers for rig names, links and the quick-add duplicate check.

type Named = {
  name_raw: string;
  year: number | null;
  make: string | null;
  model: string | null;
};

/** A leading or standalone model year (1950–2099) in what the user typed. */
export function extractYear(name: string): number | null {
  const m = name.match(/(?:^|\s)((?:19[5-9]|20\d)\d)(?=\s|$)/);
  return m ? Number(m[1]) : null;
}

/** Case, spacing and punctuation don't matter: "414-LJMJ" = "414 ljmj". */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** "2026 Grand Design Solitude 414LJMJ": year/make/model when known, else what was typed. */
export function rigTitle(rig: Named): string {
  if (rig.make || rig.model) return [rig.year, rig.make, rig.model].filter(Boolean).join(" ");
  return rig.name_raw.trim();
}

/**
 * tiktok.com/discover/<make-model-slug> opens the TikTok app on a phone.
 * Before research fills make/model, the typed name minus its year stands in.
 */
export function tiktokUrl(rig: Named): string | null {
  const base =
    rig.make || rig.model
      ? [rig.make, rig.model].filter(Boolean).join(" ")
      : rig.name_raw.replace(/(?:^|\s)(?:19[5-9]|20\d)\d(?=\s|$)/, " ");
  const slug = base
    .replace(/\(.*?\)/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `https://www.tiktok.com/discover/${slug}` : null;
}

const TRACKING_PARAM = /^(utm_.*|is_from_webapp|sender_device|_r|_t|si|feature|fbclid|gclid|igsh)$/i;

/**
 * Comparable form of a URL: no scheme, no "www."/"m.", no trailing slash, no
 * tracking params, no fragment. YouTube keeps only ?v=. Not a URL → trimmed text.
 */
export function normalizeUrl(raw: string): string {
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return text.toLowerCase();
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const params = new URLSearchParams();
  if (host === "youtube.com") {
    const v = url.searchParams.get("v");
    if (v) params.set("v", v);
  } else if (!host.endsWith("tiktok.com") && host !== "youtu.be") {
    const keys = [...url.searchParams.keys()].filter((k) => !TRACKING_PARAM.test(k)).sort();
    for (const k of keys) for (const v of url.searchParams.getAll(k)) params.append(k, v);
  }
  const path = url.pathname.replace(/\/+$/, "");
  const query = params.toString();
  return `${host}${path}${query ? `?${query}` : ""}`;
}

/** Adds https:// to a bare "youtube.com/…" so it works as a link. Empty → null. */
export function cleanUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
}

/** The URL if it's an http(s) link, else null: stored text is only ever linked to as a web page. */
export function httpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

type Dupable = Named & { id: string; tour_urls: string[]; found_tour_urls: string[] };

export type DuplicateCheck =
  | { kind: "new" }
  /** `tourOn`: the rig that already has the tour link (this one or another), or null. */
  | { kind: "same-name"; rigId: string; tourOn: string | null }
  | { kind: "same-tour"; rigId: string };

/**
 * Quick add's duplicate check. Same rig = the typed name matches an existing
 * rig's typed name or its year/make/model, ignoring case and punctuation; or
 * the tour link is already on a rig (ours or AI-found). A tour link lives on
 * one rig only, so a name match also reports where the link already is.
 */
export function findDuplicate(rigs: Dupable[], name: string, tourUrl: string | null): DuplicateCheck {
  const key = normalizeName(name);
  const tour = tourUrl ? normalizeUrl(tourUrl) : null;
  const hasTour = (r: Dupable) =>
    tour !== null && [...r.tour_urls, ...r.found_tour_urls].some((u) => normalizeUrl(u) === tour);

  const byName = key
    ? rigs.find((r) => normalizeName(r.name_raw) === key || ((r.make || r.model) && normalizeName(rigTitle(r)) === key))
    : undefined;
  const byTour = byName && hasTour(byName) ? byName : rigs.find(hasTour);

  if (byName) return { kind: "same-name", rigId: byName.id, tourOn: byTour?.id ?? null };
  if (byTour) return { kind: "same-tour", rigId: byTour.id };
  return { kind: "new" };
}

/**
 * The verdict's first sentence shows; the rest folds under "more". Short
 * verdicts (or a short tail) stay whole. Ported from the old tracker.
 */
export function splitVerdict(verdict: string): { head: string; rest: string } {
  const v = verdict.trim();
  const m = v.match(/^([\s\S]*?[.!?])(\s+)([\s\S]+)$/);
  let head = m ? m[1] : v;
  let rest = m ? m[3] : "";
  if (head.length > 170) {
    // The latest clause break before ~150 chars; cut past the whole separator
    // so the folded part never starts with stray punctuation ("— rest").
    const [cut, sep] = [", ", " — ", "; ", ": "]
      .map((s) => [head.lastIndexOf(s, 150), s] as const)
      .reduce((best, next) => (next[0] > best[0] ? next : best));
    if (cut > 60) {
      rest = head.slice(cut + sep.length).trim() + (rest ? ` ${rest}` : "");
      head = `${head.slice(0, cut)}…`;
    }
  }
  if (head.length < 40 || rest.length < 30) return { head: v, rest: "" };
  return { head, rest };
}
