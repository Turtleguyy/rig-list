// What a research run is doing right now: which parts have landed, and one
// line about the latest step ("Reading grandesignrv.com"). Stored on the rig
// (rigs.research_progress) while it runs, so every phone shows the same
// thing. Pure, shared by the job (server) and the card (client).

/** The parts of a run, in the order the card lists them. */
export const RESEARCH_STEPS = ["specs", "listings", "verdict"] as const;
export type ResearchStep = (typeof RESEARCH_STEPS)[number];
export type StepState = "waiting" | "working" | "done" | "failed";

export type ResearchProgress = {
  /** When this was written (epoch ms): the newer of two copies wins. */
  at: number;
  steps: Record<ResearchStep, StepState>;
  /** The latest thing any part did, e.g. "Reading grandesignrv.com". */
  now: string | null;
};

export const STEP_LABELS: Record<ResearchStep, string> = {
  specs: "Specs",
  listings: "Listings",
  verdict: "Verdict",
};

const SEARCHING: Record<Exclude<ResearchStep, "verdict">, string> = {
  specs: "Looking up the specs",
  listings: "Searching for listings",
};

export function startProgress(at: number): ResearchProgress {
  return { at, steps: { specs: "working", listings: "working", verdict: "waiting" }, now: null };
}

/**
 * The line for one web step a part took: a search says what it's for (the
 * model's own query can be long and odd), a page read names the site.
 */
export function activityLine(part: Exclude<ResearchStep, "verdict">, tool: string, input: unknown): string | null {
  if (tool === "web_search") return `${SEARCHING[part]}…`;
  if (tool === "web_fetch") {
    const url = (input as { url?: unknown } | null)?.url;
    const host = typeof url === "string" ? hostOf(url) : null;
    return host ? `Reading ${host}…` : "Reading a page…";
  }
  return null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** A stored value back into a progress, or null if it isn't one (old rows, junk). */
export function readProgress(value: unknown): ResearchProgress | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ResearchProgress>;
  if (typeof v.at !== "number" || !v.steps || typeof v.steps !== "object") return null;
  const steps = {} as Record<ResearchStep, StepState>;
  for (const s of RESEARCH_STEPS) {
    const state = (v.steps as Record<string, unknown>)[s];
    steps[s] = state === "working" || state === "done" || state === "failed" ? state : "waiting";
  }
  return { at: v.at, steps, now: typeof v.now === "string" ? v.now : null };
}

/** The newer of two copies (one from the list read, one from a live update). */
export function newerProgress(a: ResearchProgress | null, b: ResearchProgress | null): ResearchProgress | null {
  if (!a) return b;
  if (!b) return a;
  return b.at > a.at ? b : a;
}

type WithProgress = { id: string; research_status: string; research_started_at: string | null; research_progress: unknown };

/**
 * After a re-read of the list: a running rig keeps the newer progress line
 * of the two copies. The read can be older than a line that arrived live
 * meanwhile, and the steps shouldn't step back.
 */
export function keepNewerProgress<T extends WithProgress>(fresh: T[], local: readonly WithProgress[]): T[] {
  const byId = new Map(local.map((r) => [r.id, r]));
  return fresh.map((r) => {
    const mine = byId.get(r.id);
    if (!mine || r.research_status !== "running" || mine.research_started_at !== r.research_started_at) return r;
    const a = readProgress(r.research_progress);
    const b = readProgress(mine.research_progress);
    return newerProgress(a, b) === b && b !== a ? { ...r, research_progress: mine.research_progress } : r;
  });
}
