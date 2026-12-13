"use client";

import { useState } from "react";
import { RESULTS, type Criterion, type CriterionResult, type RigCriterion } from "@/lib/rig-types";
import { Sheet, buttonClass, inputClass } from "@/app/_ui/sheet";
import { MARKS } from "./marks";
import { SourceLink } from "./sources";

/** Set one criterion's answer for one rig: four big buttons and a short note. */
export function CriterionSheet({
  criterion,
  current,
  onClose,
  onSave,
  onConfirm,
  onRecheck,
}: {
  criterion: Criterion | null;
  current: RigCriterion | null;
  onClose: () => void;
  onSave: (result: CriterionResult, note: string | null) => void;
  /** The AI's answer is right as it stands. */
  onConfirm: () => void;
  /** Re-check every AI answer on this rig (left out when it can't run now). */
  onRecheck?: () => void;
}) {
  return (
    <Sheet open={criterion !== null} onClose={onClose} title={criterion?.name ?? ""}>
      {criterion ? (
        <>
          <CriterionForm key={criterion.id} criterion={criterion} current={current} onSave={onSave} onConfirm={onConfirm} />
          {onRecheck ? (
            <div className="mt-4 flex flex-col gap-1 border-t border-line pt-3">
              <button type="button" onClick={onRecheck} className={buttonClass("secondary")}>
                ↻ Re-check this rig
              </button>
              <p className="text-xs text-muted">
                The AI judges every criterion again from the card, its details, your tape measurements and notes. Your own
                answers stay.
              </p>
            </div>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

function CriterionForm({
  criterion,
  current,
  onSave,
  onConfirm,
}: {
  criterion: Criterion;
  current: RigCriterion | null;
  onSave: (result: CriterionResult, note: string | null) => void;
  onConfirm: () => void;
}) {
  const [result, setResult] = useState<CriterionResult>(current?.result ?? "unknown");
  const [note, setNote] = useState(current?.note ?? "");
  const ai = current?.origin === "ai" && !current.verified;
  const unchanged = result === (current?.result ?? "unknown") && (note.trim() || null) === (current?.note ?? null);

  return (
    <form
      className="flex flex-col gap-4 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (ai && unchanged) onConfirm();
        else onSave(result, note.trim() || null);
      }}
    >
      <p className="text-sm text-muted">
        <span className="font-medium uppercase">{criterion.kind === "must" ? "Must-have" : "Nice to have"}</span>
        {criterion.description ? ` · ${criterion.description}` : null}
      </p>
      {ai ? (
        <div className="flex flex-col text-sm">
          <span className="text-muted">The AI&apos;s answer, not yet confirmed.</span>
          <SourceLink url={current?.source_url ?? null} />
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Answer">
        {RESULTS.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={result === r}
            onClick={() => setResult(r)}
            className={`flex h-14 items-center justify-center gap-2 rounded-xl border text-base font-medium ${
              result === r ? "border-accent bg-accent/10" : "border-line"
            }`}
          >
            <span className={`text-lg ${MARKS[r].className}`} aria-hidden="true">
              {MARKS[r].mark}
            </span>
            {MARKS[r].label}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Short note</span>
        <input
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          placeholder="e.g. Rear bunk room with a door"
          className={inputClass}
        />
      </label>
      <button type="submit" className={buttonClass("primary")}>
        {ai && unchanged ? "Confirm" : "Save"}
      </button>
    </form>
  );
}
