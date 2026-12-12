// The research state a card shows. Pure, shared by the list read (server) and
// the card (client), so a run that dies mid-way never reads "Researching…"
// forever: past the time limit it's failed, with Retry.
import type { Rig } from "./rig-types";

/** Same limit as public.research_stale_after() in the database. */
export const STALE_AFTER_MS = 6 * 60 * 1000;
/** A new rig whose research never started (added offline, request lost) gets a Retry after this. */
export const KICK_AFTER_MS = 60 * 1000;

export const TIMED_OUT = "Research timed out";

type ResearchFields = Pick<Rig, "research_status" | "research_error" | "research_started_at" | "created_at">;

export function withStaleRule<T extends ResearchFields>(rig: T, now: number): T {
  if (rig.research_status !== "running" || !rig.research_started_at) return rig;
  if (now - Date.parse(rig.research_started_at) <= STALE_AFTER_MS) return rig;
  return { ...rig, research_status: "failed", research_error: TIMED_OUT };
}

export type ResearchView =
  | { kind: "none" }
  | { kind: "busy"; label: string }
  /** Never started: added before research existed, or the request that starts it was lost. */
  | { kind: "idle" }
  | { kind: "failed"; error: string };

export function researchView(rig: ResearchFields, now: number): ResearchView {
  const r = withStaleRule(rig, now);
  if (r.research_status === "done") return { kind: "none" };
  if (r.research_status === "failed") return { kind: "failed", error: r.research_error || "Research failed." };
  if (r.research_status === "running") return { kind: "busy", label: "Researching…" };
  // pending: the request that starts it lands within seconds of the rig being
  // saved. Past that, nothing is coming: offer to start it, and stop waiting.
  if (now - Date.parse(r.created_at) > KICK_AFTER_MS) return { kind: "idle" };
  return { kind: "busy", label: "Researching…" };
}

/** Something is on its way for this rig, so the list keeps checking for it. */
export function awaitingResearch(rig: ResearchFields, now: number): boolean {
  return researchView(rig, now).kind === "busy";
}
