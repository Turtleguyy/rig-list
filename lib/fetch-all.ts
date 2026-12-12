// PostgREST caps every response at the project's max_rows (1000 on hosted
// Supabase by default) and leaves the rest out silently. fetchAll pages with a
// keyset: each request asks only for rows after the last one received, ordered
// by a unique key, with { count: "exact" } giving how many such rows remain.
// It stops once a page holds all of them, so it's right whatever the cap is,
// and a row deleted or added mid-read can't shift other rows out of view (as
// offset paging would).

// Rows come back untyped (callers cast them to app types afterwards).
type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null; count: number | null }>;

/**
 * `page(after)` must return the rows strictly after `after` (all rows when
 * null) in the key's order, with { count: "exact" } for that same filter.
 */
export async function fetchAll<T>(label: string, page: (after: T | null) => Page): Promise<T[]> {
  const rows: T[] = [];
  let after: T | null = null;
  for (;;) {
    const { data, error, count } = await page(after);
    if (error) throw new Error(`${label}: ${error.message}`);
    if (count === null) throw new Error(`${label}: query must use { count: "exact" }`);
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length >= count) return rows;
    if (got.length === 0) throw new Error(`${label}: ${count} rows remain but none came back`);
    after = got[got.length - 1];
  }
}

/** Rows as PostgREST hands them back before they're cast to app types. */
export type Row = Record<string, unknown>;

/** The keyset filter for a two-column key (a, b): rows after `after` in (a, b) order. */
export function afterPair(a: string, b: string, after: Row): string {
  return `${a}.gt.${after[a]},and(${a}.eq.${after[a]},${b}.gt.${after[b]})`;
}
