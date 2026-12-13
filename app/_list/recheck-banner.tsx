"use client";

import { useMemo } from "react";
import type { Criterion, Rig, RigCriterion, RigDetail } from "@/lib/rig-types";
import type { Measurement } from "@/lib/measurements";
import { needsRecheck, recheckView } from "@/lib/recheck/rules";

/**
 * After the criteria change: "N rigs need a re-check" with one button that
 * re-checks them all (cheap: no web search). Shows progress while it runs.
 * Nothing shows when every rig is up to date.
 */
export function RecheckBanner({
  rigs,
  criteria,
  rigCriteria,
  details,
  measurements,
  now,
  offline,
  unsaved,
  onRecheck,
}: {
  rigs: Rig[];
  criteria: Criterion[];
  rigCriteria: RigCriterion[];
  details: RigDetail[];
  measurements: Measurement[];
  now: number;
  offline: boolean;
  /** Rigs added on this phone and not saved yet: nothing to re-check on the server. */
  unsaved: ReadonlySet<string>;
  onRecheck: (rigIds: string[]) => void;
}) {
  const { waiting, busy } = useMemo(() => {
    const answers = new Map<string, Map<string, RigCriterion>>();
    for (const rc of rigCriteria) {
      if (!answers.has(rc.rig_id)) answers.set(rc.rig_id, new Map());
      answers.get(rc.rig_id)!.set(rc.criterion_id, rc);
    }
    const evidence = new Set([...details.map((d) => d.rig_id), ...measurements.map((m) => m.rig_id)]);
    const waiting: string[] = [];
    let busy = 0;
    for (const rig of rigs) {
      if (unsaved.has(rig.id)) continue;
      const state = recheckView(rig, now).kind;
      if (state === "busy") busy++;
      else if (needsRecheck(rig, criteria, answers.get(rig.id) ?? new Map(), evidence.has(rig.id))) waiting.push(rig.id);
    }
    return { waiting, busy };
  }, [rigs, criteria, rigCriteria, details, measurements, now, unsaved]);

  if (busy) {
    return (
      <p role="status" className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm text-muted">
        <span className="h-2 w-2 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" aria-hidden="true" />
        Re-checking {busy} rig{busy === 1 ? "" : "s"} against what matters to you…
      </p>
    );
  }
  if (!waiting.length || offline) return null;
  const n = waiting.length;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed border-accent bg-surface p-3 text-sm">
      <p>
        <span className="font-medium">What matters to you changed.</span>{" "}
        <span className="text-muted">
          {n} rig{n === 1 ? " shows" : "s show"} “?” until {n === 1 ? "it's" : "they're"} checked again. Your own answers stay.
        </span>
      </p>
      <button
        type="button"
        onClick={() => onRecheck(waiting)}
        className="inline-flex h-11 items-center justify-center self-start rounded-lg bg-accent px-4 text-base font-medium text-accent-ink"
      >
        Re-check {n} rig{n === 1 ? "" : "s"}
      </button>
    </div>
  );
}
