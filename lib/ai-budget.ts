// Daily AI budgets per list (a rolling 24 hours), from env vars with defaults.
// Every AI job is a research_runs row of its kind; each kind has its own cap.

const DEFAULTS = {
  research: { env: "RESEARCH_DAILY_LIMIT_PER_LIST", value: 40 },
  // One per rig re-checked: a whole list of ~130 fits a couple of times a day.
  recheck: { env: "RECHECK_DAILY_LIMIT_PER_LIST", value: 400 },
  // One per note change that reaches the AI.
  highlights: { env: "HIGHLIGHTS_DAILY_LIMIT_PER_LIST", value: 200 },
} as const;

export type BudgetKind = keyof typeof DEFAULTS;

export function dailyLimit(kind: BudgetKind, env: Record<string, string | undefined> = process.env): number {
  const { env: name, value } = DEFAULTS[kind];
  const n = Number(env[name]);
  return Number.isInteger(n) && n > 0 ? n : value;
}
