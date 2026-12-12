// Keeps the list view's copy of your loan numbers in step with fresh server
// data. Ordering comes from user_list_prefs.version, which the database
// stamps from one ever-growing sequence on every write: a read older than our
// own last write is stale and ignored, anything at or after it is followed
// (including a newer change from another phone or tab).
import { sameTerms, type LoanTerms } from "./loan";

/**
 * Your loan numbers: your own terms, null (follow the list's defaults), or
 * undefined (couldn't be loaded this time).
 */
export type Prefs = LoanTerms | null | undefined;

/** A read of your prefs row: version 0 = no row yet. */
export type FreshPrefs = { prefs: Prefs; version: number };

export type LoanSync = {
  prefs: Prefs;
  /** The newest version this view has written or seen; reads below it are stale. */
  since: number;
};

export function samePrefs(a: Prefs, b: Prefs): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a === null || b === null) return a === b;
  return sameTerms(a, b);
}

/** A change made on this screen (null = reset to the list defaults). */
export function localChange(local: LoanSync, next: LoanTerms | null): LoanSync {
  return { prefs: next, since: local.since };
}

/** Our write landed as `version`: nothing older may replace it now. */
export function acknowledge(local: LoanSync, version: number): LoanSync {
  return version > local.since ? { ...local, since: version } : local;
}

/**
 * Merges freshly loaded prefs. Keeps the local copy when the read failed
 * (undefined), when a save is pending or failed (`busy`: the change and its
 * chip stay), or when the read is older than what we've written or seen.
 */
export function mergeFreshPrefs(local: LoanSync, fresh: FreshPrefs, busy: boolean): LoanSync {
  if (fresh.prefs === undefined || busy || fresh.version < local.since) return local;
  if (fresh.version === local.since && samePrefs(fresh.prefs, local.prefs)) return local;
  return { prefs: fresh.prefs, since: fresh.version };
}
