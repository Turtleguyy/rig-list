// Quick search over the list: what you'd recognise a rig by (its name and
// card values, its group, the verdict, highlights and our notes). Every word
// typed must appear somewhere; case, accents and punctuation don't matter,
// and a word can be part of a longer one ("414" finds "414LJMJ"). Pure, so
// the rules are unit-tested.

/** Lowercase, no accents, punctuation as spaces: "Kris & Hillary's" → "kris hillarys". */
export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The words of a query, normalized. An empty query has none (and matches everything). */
export function queryWords(query: string): string[] {
  return normalize(query).split(" ").filter(Boolean);
}

export type Searchable = {
  name_raw: string;
  year: number | null;
  make: string | null;
  model: string | null;
  type: string | null;
  location: string | null;
  seller: string | null;
  master: string | null;
  verdict: string | null;
  status: string;
};

/** One rig's searchable text, normalized once per rig and content change. */
export function searchText(rig: Searchable, extra: readonly (string | null | undefined)[] = []): string {
  const parts = [
    rig.name_raw,
    rig.year !== null ? String(rig.year) : null,
    rig.make,
    rig.model,
    rig.type,
    rig.location,
    rig.seller,
    rig.master,
    rig.verdict,
    rig.status === "Favorite" ? "favorite favourite" : rig.status,
    ...extra,
  ];
  return ` ${normalize(parts.filter(Boolean).join(" "))} `;
}

export function matches(text: string, words: readonly string[]): boolean {
  return words.every((w) => text.includes(w));
}
