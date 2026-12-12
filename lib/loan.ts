// Loan math for the price block on every card. Pure functions, no I/O.
import { formatShortMoney } from "./format";

/** What one person assumes about financing. payoffYears 0 = no early payoff. */
export type LoanTerms = { down: number; apr: number; termYears: number; payoffYears: number };

/** Used when the list's default_loan is missing or malformed. */
export const FALLBACK_LOAN: LoanTerms = { down: 30000, apr: 8.5, termYears: 10, payoffYears: 5 };

export const DOWN_OPTIONS = [0, 10000, 15000, 20000, 25000, 30000, 35000, 40000, 50000, 60000, 75000, 100000];
export const TERM_OPTIONS = [3, 5, 7, 10, 12, 15, 20];
export const MAX_APR = 30;

export type EarlyPayoff = {
  years: number;
  /** the payoff-length amortized payment, rounded */
  monthly: number;
  /** payoff payment minus the regular payment, both rounded, so the card adds up */
  extra: number;
  /** interest saved, from unrounded figures, rounded at the end */
  saved: number;
};

export type Loan =
  | { kind: "cash" }
  | { kind: "loan"; principal: number; monthly: number; interest: number; payoff: EarlyPayoff | null };

/** Unrounded amortized monthly payment. APR 0 → P/n. */
export function monthlyPayment(principal: number, apr: number, years: number): number {
  const n = years * 12;
  if (apr === 0) return principal / n;
  const r = apr / 12 / 100;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

/** The payoff year in force: a whole year shorter than the term, else none (0). */
export function effectivePayoff(terms: Pick<LoanTerms, "termYears" | "payoffYears">): number {
  const { termYears, payoffYears } = terms;
  return Number.isInteger(payoffYears) && payoffYears > 0 && payoffYears < termYears ? payoffYears : 0;
}

export function computeLoan(price: number, terms: LoanTerms): Loan {
  const principal = price - terms.down;
  if (principal <= 0) return { kind: "cash" };

  const n = terms.termYears * 12;
  const m = monthlyPayment(principal, terms.apr, terms.termYears);
  const interestExact = m * n - principal;
  const monthly = Math.round(m);

  let payoff: EarlyPayoff | null = null;
  const years = effectivePayoff(terms);
  if (years) {
    const m2 = monthlyPayment(principal, terms.apr, years);
    const payoffMonthly = Math.round(m2);
    payoff = {
      years,
      monthly: payoffMonthly,
      extra: payoffMonthly - monthly,
      saved: Math.round(interestExact - (m2 * years * 12 - principal)),
    };
  }

  return { kind: "loan", principal, monthly, interest: Math.round(interestExact), payoff };
}

/** Years the "Pay off in" menu offers: every whole year shorter than the term. */
export function payoffOptions(termYears: number): number[] {
  return Array.from({ length: Math.max(0, termYears - 1) }, (_, i) => i + 1);
}

/** The fixed menu, plus `current` if it isn't on it, so a saved value always shows. */
export function withCurrent(options: number[], current: number): number[] {
  return options.includes(current) ? options : [...options, current].sort((a, b) => a - b);
}

const pct = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

export function formatApr(apr: number): string {
  return `${pct.format(apr)}%`;
}

/** "$30k down · 8.5% · 10 yr" */
export function assumptionsLine(terms: LoanTerms): string {
  return `${formatShortMoney(terms.down)} down · ${formatApr(terms.apr)} · ${terms.termYears} yr`;
}

export function isValidApr(apr: number): boolean {
  return Number.isFinite(apr) && apr >= 0 && apr <= MAX_APR;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/**
 * Terms from untrusted shapes: lists.default_loan (camelCase jsonb) or a
 * user_list_prefs row (snake_case, numerics may arrive as strings). Each bad
 * field falls back on its own, and payoff is dropped if not shorter than the term.
 */
export function parseLoanTerms(raw: unknown, fallback: LoanTerms = FALLBACK_LOAN): LoanTerms {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const down = num(o.down);
  const apr = num(o.apr);
  const term = num(o.termYears ?? o.term_years);
  const payoff = num(o.payoffYears ?? o.payoff_years);
  const terms: LoanTerms = {
    down: down !== null && down >= 0 ? down : fallback.down,
    apr: apr !== null && isValidApr(apr) ? apr : fallback.apr,
    termYears: term !== null && Number.isInteger(term) && term >= 1 && term <= 40 ? term : fallback.termYears,
    payoffYears: payoff !== null && Number.isInteger(payoff) && payoff >= 0 ? payoff : fallback.payoffYears,
  };
  return { ...terms, payoffYears: effectivePayoff(terms) };
}

export function sameTerms(a: LoanTerms, b: LoanTerms): boolean {
  return a.down === b.down && a.apr === b.apr && a.termYears === b.termYears && a.payoffYears === b.payoffYears;
}
