import { describe, expect, it } from "vitest";
import {
  FALLBACK_LOAN,
  assumptionsLine,
  computeLoan,
  effectivePayoff,
  monthlyPayment,
  parseLoanTerms,
  payoffOptions,
  withCurrent,
  type LoanTerms,
} from "@/lib/loan";

const terms: LoanTerms = { down: 30000, apr: 8.5, termYears: 10, payoffYears: 5 };

describe("computeLoan: the spec's cases ($30k down, 8.5%, 10 yr, pay off in 5)", () => {
  it("$66,995 → $459/mo, $18,047 interest; payoff $759/mo (+$300), saves $9,502", () => {
    expect(computeLoan(66995, terms)).toEqual({
      kind: "loan",
      principal: 36995,
      monthly: 459,
      interest: 18047,
      payoff: { years: 5, monthly: 759, extra: 300, saved: 9502 },
    });
  });

  it("$74,995 → $558/mo, $21,950 interest; payoff $923/mo (+$365), saves $11,556", () => {
    // Saved is rounded at the end (11,556.35); rounding each interest first would give 11,557.
    expect(computeLoan(74995, terms)).toEqual({
      kind: "loan",
      principal: 44995,
      monthly: 558,
      interest: 21950,
      payoff: { years: 5, monthly: 923, extra: 365, saved: 11556 },
    });
  });

  it("$23,339 → cash, no loan", () => {
    expect(computeLoan(23339, terms)).toEqual({ kind: "cash" });
  });

  it("$66,995 at 0% → $308/mo, $0 interest; payoff $617/mo, saves $0", () => {
    const loan = computeLoan(66995, { ...terms, apr: 0 });
    expect(loan).toMatchObject({ kind: "loan", monthly: 308, interest: 0 });
    if (loan.kind !== "loan") throw new Error("expected a loan");
    expect(loan.payoff).toMatchObject({ years: 5, monthly: 617, saved: 0 });
    // The extra is the difference of the shown payments, so "$617 (+$309)" next to "$308" adds up.
    expect(loan.payoff!.extra).toBe(309);
  });
});

describe("computeLoan: edges", () => {
  it("a price equal to the down payment is cash", () => {
    expect(computeLoan(30000, terms)).toEqual({ kind: "cash" });
  });

  it("no payoff line when payoff is none or not shorter than the term", () => {
    for (const payoffYears of [0, 10, 12]) {
      const loan = computeLoan(66995, { ...terms, payoffYears });
      expect(loan.kind === "loan" && loan.payoff).toBe(null);
    }
  });

  it("$0 down finances the whole price", () => {
    expect(computeLoan(50000, { ...terms, down: 0 })).toMatchObject({ principal: 50000 });
  });

  it("monthlyPayment never divides by zero", () => {
    expect(monthlyPayment(12000, 0, 10)).toBe(100);
    expect(Number.isFinite(monthlyPayment(12000, 0.001, 10))).toBe(true);
  });
});

describe("menus", () => {
  it("pay off in offers every year shorter than the term", () => {
    expect(payoffOptions(5)).toEqual([1, 2, 3, 4]);
    expect(payoffOptions(1)).toEqual([]);
  });

  it("effectivePayoff drops a payoff that isn't shorter than the term", () => {
    expect(effectivePayoff({ termYears: 5, payoffYears: 5 })).toBe(0);
    expect(effectivePayoff({ termYears: 10, payoffYears: 5 })).toBe(5);
  });

  it("a saved value off the menu is added, in order", () => {
    expect(withCurrent([0, 10000, 50000], 45000)).toEqual([0, 10000, 45000, 50000]);
    expect(withCurrent([0, 10000], 10000)).toEqual([0, 10000]);
  });
});

describe("assumptionsLine", () => {
  it("prints the terms the way the card shows them", () => {
    expect(assumptionsLine(terms)).toBe("$30k down · 8.5% · 10 yr");
    expect(assumptionsLine({ ...terms, down: 0, apr: 7.25, termYears: 15 })).toBe("$0 down · 7.25% · 15 yr");
    expect(assumptionsLine({ ...terms, down: 100000, apr: 0 })).toBe("$100k down · 0% · 10 yr");
  });
});

describe("parseLoanTerms", () => {
  it("reads lists.default_loan (camelCase)", () => {
    expect(parseLoanTerms({ down: 20000, apr: 7, termYears: 15, payoffYears: 7 })).toEqual({
      down: 20000,
      apr: 7,
      termYears: 15,
      payoffYears: 7,
    });
  });

  it("reads a user_list_prefs row (snake_case, numerics as strings)", () => {
    expect(parseLoanTerms({ down: "25000", apr: "6.75", term_years: 12, payoff_years: 0 })).toEqual({
      down: 25000,
      apr: 6.75,
      termYears: 12,
      payoffYears: 0,
    });
  });

  it("falls back field by field on junk", () => {
    expect(parseLoanTerms(null)).toEqual(FALLBACK_LOAN);
    expect(parseLoanTerms({ down: -5, apr: "lots", termYears: 2.5, payoffYears: 3 })).toEqual({
      ...FALLBACK_LOAN,
      payoffYears: 3,
    });
  });

  it("drops a payoff that isn't shorter than the term", () => {
    expect(parseLoanTerms({ down: 0, apr: 5, termYears: 5, payoffYears: 7 }).payoffYears).toBe(0);
  });
});
