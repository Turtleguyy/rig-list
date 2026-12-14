"use client";

import { useEffect, useRef, useState } from "react";
import { Sheet, buttonClass, selectClass } from "@/app/_ui/sheet";
import { formatMoney, formatShortMoney, parseNumberInput } from "@/lib/format";
import {
  DOWN_OPTIONS,
  MAX_APR,
  TERM_OPTIONS,
  assumptionsLine,
  computeLoan,
  effectivePayoff,
  formatApr,
  isValidApr,
  payoffOptions,
  withCurrent,
  type LoanTerms,
} from "@/lib/loan";

/** One line for the band: your loan numbers, with "Change" opening the sheet. */
export function LoanSummary({
  terms,
  unavailable,
  offline = false,
  onOpen,
}: {
  terms: LoanTerms;
  unavailable: boolean;
  offline?: boolean;
  onOpen(): void;
}) {
  const line = `${assumptionsLine(terms)}${terms.payoffYears ? ` · pay off in ${terms.payoffYears} yr` : ""}`;
  const locked = unavailable || offline;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Loan: ${line}. Change loan numbers`}
      className="group flex min-h-11 w-full items-center gap-3 border-t border-band-ink/20 pt-3 text-left"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[0.6875rem] font-medium tracking-[0.12em] uppercase opacity-75">
          {unavailable ? "Loan · list defaults" : "Loan"}
        </span>
        {/* Each part stays on one line ("pay off in 5 yr" never splits). */}
        <span className="text-sm font-medium tabular-nums">
          {line.split(" · ").map((part, i) => (
            <span key={part}>
              {i ? " · " : ""}
              <span className="whitespace-nowrap">{part}</span>
            </span>
          ))}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={`shrink-0 rounded-full border border-band-ink/30 bg-band-ink/10 px-3 py-1.5 text-sm font-medium transition-colors group-hover:bg-band-ink/20 ${locked ? "opacity-60" : ""}`}
      >
        {locked ? "View" : "Change"}
      </span>
    </button>
  );
}

/**
 * Down, APR, term and pay off in: your own numbers for this list, used by
 * every card, in a bottom sheet. The cards behind it update as you change
 * them. `isCustom` = you have your own (so reset has something to do);
 * `unavailable` = they couldn't be loaded: the list defaults show and the
 * controls are off, since a write would overwrite your saved row with them.
 */
export function LoanSheet({
  open,
  onClose,
  terms,
  isCustom,
  unavailable,
  offline = false,
  examplePrice,
  onChange,
  onReset,
}: {
  open: boolean;
  onClose(): void;
  terms: LoanTerms;
  isCustom: boolean;
  unavailable: boolean;
  /** No signal: shown, not changeable. */
  offline?: boolean;
  /** The cheapest active rig's price, for a live "what it means" line. */
  examplePrice: number | null;
  onChange(next: LoanTerms): void;
  onReset(): void;
}) {
  const set = (patch: Partial<LoanTerms>) => {
    const next = { ...terms, ...patch };
    // A shorter term can leave the payoff year no longer shorter: drop it.
    onChange({ ...next, payoffYears: effectivePayoff(next) });
  };
  const locked = unavailable || offline;
  const example = examplePrice !== null ? computeLoan(examplePrice, terms) : null;

  return (
    <Sheet open={open} onClose={onClose} title="Loan numbers">
      <div className="flex flex-col gap-4 pt-1">
        <p className="text-sm text-muted">Your own numbers for this list. Every card&apos;s price math uses them.</p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Field label="Down">
            <select
              value={terms.down}
              onChange={(e) => set({ down: Number(e.currentTarget.value) })}
              disabled={locked}
              className={`${selectClass} w-full disabled:opacity-60`}
            >
              {withCurrent(DOWN_OPTIONS, terms.down).map((d) => (
                <option key={d} value={d}>
                  {formatShortMoney(d)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="APR">
            {/* Remounts when the APR changes or on a reset (isCustom flips), so
                rejected text never outlives either; changes to the other
                fields leave text you're typing alone. */}
            <AprInput key={`${terms.apr}|${isCustom}`} apr={terms.apr} disabled={locked} onCommit={(apr) => set({ apr })} />
          </Field>
          <Field label="Term">
            <select
              value={terms.termYears}
              onChange={(e) => set({ termYears: Number(e.currentTarget.value) })}
              disabled={locked}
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
              disabled={locked}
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

        {example && examplePrice !== null ? (
          <p role="status" className="rounded-xl bg-sunken px-3 py-2.5 text-sm tabular-nums">
            <span className="text-muted">Cheapest rig, {formatShortMoney(examplePrice)}: </span>
            <span className="font-semibold">
              {example.kind === "cash" ? "pay cash, no loan" : `${formatMoney(example.monthly)}/mo`}
            </span>
            {example.kind === "loan" && example.payoff ? (
              <span className="text-muted">
                {" "}
                · {formatMoney(example.payoff.monthly)}/mo to pay off in {terms.payoffYears} yr
              </span>
            ) : null}
          </p>
        ) : null}

        {unavailable ? (
          <p role="status" className="text-sm text-muted">
            Couldn&apos;t load your loan numbers, so the cards use the list&apos;s defaults. Refresh to try again.
          </p>
        ) : offline ? (
          <p className="text-sm text-muted">Loan numbers can be changed when you have signal.</p>
        ) : null}

        <div className="flex flex-col gap-2">
          <button type="button" onClick={onClose} className={buttonClass("primary")}>
            Done
          </button>
          {isCustom && !locked ? (
            <button type="button" onClick={onReset} className="min-h-11 text-sm font-medium text-accent">
              Reset to list defaults
            </button>
          ) : null}
        </div>
      </div>
    </Sheet>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[0.6875rem] font-semibold tracking-[0.12em] text-muted uppercase">{label}</span>
      {children}
    </label>
  );
}

/**
 * Typed freely, applied on blur or Enter, so cards don't jump on every
 * keystroke. Closing the sheet while typing applies a valid value too.
 */
function AprInput({ apr, disabled, onCommit }: { apr: number; disabled: boolean; onCommit(apr: number): void }) {
  const [text, setText] = useState(formatApr(apr).replace("%", ""));
  const [bad, setBad] = useState(false);
  const latest = useRef({ text, apr, onCommit, disabled });
  useEffect(() => {
    latest.current = { text, apr, onCommit, disabled };
  });
  useEffect(
    () => () => {
      const { text, apr, onCommit, disabled } = latest.current;
      const value = parseNumberInput(text.replace("%", ""));
      if (!disabled && value !== null && isValidApr(value) && value !== apr) onCommit(value);
    },
    [],
  );

  const commit = () => {
    const value = parseNumberInput(text.replace("%", ""));
    if (value === null || !isValidApr(value)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (value !== apr) onCommit(value);
    latest.current.apr = value; // so closing right after doesn't apply it twice
  };

  return (
    <>
      <span className="relative block">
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
        className={`h-11 w-full rounded-lg border bg-surface pr-7 pl-2 text-base tabular-nums outline-none focus:border-accent disabled:opacity-60 ${
          bad ? "border-bad" : "border-line"
        }`}
      />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-muted">
          %
        </span>
      </span>
      {bad ? (
        <span id="apr-error" role="alert" className="text-xs text-bad">
          0 to {MAX_APR}
        </span>
      ) : null}
    </>
  );
}
