"use client";

import { useState } from "react";
import { selectClass } from "@/app/_ui/sheet";
import { formatShortMoney, parseNumberInput } from "@/lib/format";
import {
  DOWN_OPTIONS,
  MAX_APR,
  TERM_OPTIONS,
  effectivePayoff,
  formatApr,
  isValidApr,
  payoffOptions,
  withCurrent,
  type LoanTerms,
} from "@/lib/loan";

/**
 * Down, APR, term and pay off in: your own numbers for this list, used by
 * every card. `isCustom` = you have your own (so reset has something to
 * do); `unavailable` = they couldn't be loaded: the list defaults show and
 * the controls are off, since a write would overwrite your saved row with them.
 */
export function LoanControls({
  terms,
  isCustom,
  unavailable,
  offline = false,
  onChange,
  onReset,
}: {
  terms: LoanTerms;
  isCustom: boolean;
  unavailable: boolean;
  /** No signal: shown, not changeable. */
  offline?: boolean;
  onChange(next: LoanTerms): void;
  onReset(): void;
}) {
  const set = (patch: Partial<LoanTerms>) => {
    const next = { ...terms, ...patch };
    // A shorter term can leave the payoff year no longer shorter: drop it.
    onChange({ ...next, payoffYears: effectivePayoff(next) });
  };

  return (
    <section aria-label="Loan" className="flex flex-col gap-2 rounded-xl border border-line bg-surface px-3 py-2.5">
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
        <Field label="Down">
          <select
            value={terms.down}
            onChange={(e) => set({ down: Number(e.currentTarget.value) })}
            disabled={unavailable || offline}
            className={`${selectClass} w-full disabled:opacity-60`}
          >
            {withCurrent(DOWN_OPTIONS, terms.down).map((d) => (
              <option key={d} value={d}>
                {formatShortMoney(d)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="APR %">
          {/* Remounts when the APR changes or on a reset (isCustom flips), so
              rejected text never outlives either; changes to the other
              fields leave text you're typing alone. */}
          <AprInput
            key={`${terms.apr}|${isCustom}`}
            apr={terms.apr}
            disabled={unavailable || offline}
            onCommit={(apr) => set({ apr })}
          />
        </Field>
        <Field label="Term">
          <select
            value={terms.termYears}
            onChange={(e) => set({ termYears: Number(e.currentTarget.value) })}
            disabled={unavailable || offline}
            className={`${selectClass} w-full disabled:opacity-60`}
          >
            {withCurrent(TERM_OPTIONS, terms.termYears).map((t) => (
              <option key={t} value={t}>
                {t} yr
              </option>
            ))}
          </select>
        </Field>
        <Field label="Pay off in">
          <select
            value={terms.payoffYears}
            onChange={(e) => set({ payoffYears: Number(e.currentTarget.value) })}
            disabled={unavailable || offline}
            className={`${selectClass} w-full disabled:opacity-60`}
          >
            <option value={0}>None</option>
            {payoffOptions(terms.termYears).map((y) => (
              <option key={y} value={y}>
                {y} yr
              </option>
            ))}
          </select>
        </Field>
      </div>
      {unavailable ? (
        <p role="status" className="text-xs text-muted">
          Couldn&apos;t load your loan numbers, so the cards use the list&apos;s defaults. Refresh to try
          again.
        </p>
      ) : null}
      {isCustom && !unavailable && !offline ? (
        <button type="button" onClick={onReset} className="-my-1 min-h-11 self-start text-sm text-accent">
          Reset to list defaults
        </button>
      ) : null}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-0.5">
      <span className="text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}

/** Typed freely, applied on blur or Enter, so cards don't jump on every keystroke. */
function AprInput({ apr, disabled, onCommit }: { apr: number; disabled: boolean; onCommit(apr: number): void }) {
  const [text, setText] = useState(formatApr(apr).replace("%", ""));
  const [bad, setBad] = useState(false);

  const commit = () => {
    const value = parseNumberInput(text.replace("%", ""));
    if (value === null || !isValidApr(value)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (value !== apr) onCommit(value);
  };

  return (
    <>
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        enterKeyHint="done"
        value={text}
        aria-invalid={bad}
        aria-describedby={bad ? "apr-error" : undefined}
        onChange={(e) => {
          setText(e.currentTarget.value);
          if (bad) setBad(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className={`h-11 w-full rounded-lg border bg-surface px-2 text-base tabular-nums outline-none focus:border-accent disabled:opacity-60 ${
          bad ? "border-bad" : "border-line"
        }`}
      />
      {bad ? (
        <span id="apr-error" role="alert" className="text-xs text-bad">
          0 to {MAX_APR}
        </span>
      ) : null}
    </>
  );
}
