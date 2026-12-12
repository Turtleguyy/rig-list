// Display and input helpers for the card and the edit sheet.
import type { TruckClass } from "./rig-types";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export function formatMoney(n: number): string {
  return money.format(n);
}

export function formatNumber(n: number): string {
  return num.format(n);
}

/**
 * A number typed on a phone: "$66,995" → 66995, "41.5 ft" → 41.5, "" → null.
 * Anything that isn't one number → NaN, so the form can say so.
 */
export function parseNumberInput(raw: string): number | null {
  const text = raw.trim().replace(/[$,\s]/g, "").replace(/(ft|lbs?|lb)$/i, "");
  if (!text) return null;
  if (!/^\d*\.?\d+$/.test(text) && !/^\d+\.$/.test(text)) return Number.NaN;
  return Number(text);
}

/** "15k" style for the summary header. */
export function formatShortMoney(n: number): string {
  // Round first, then pick the unit, so $999,999 reads "$1M", not "$1,000k".
  const thousands = Math.round(n / 100) / 10;
  if (thousands >= 1000) return `$${num.format(Math.round(n / 100_000) / 10)}M`;
  if (n >= 1000) return `$${num.format(thousands)}k`;
  return money.format(n);
}

export const TRUCK_LABELS: Record<TruckClass, string> = {
  half: "Half-ton",
  "3/4": "¾-ton",
  "1-ton": "1-ton",
  "1-ton dually": "1-ton dually",
};

/** Dry weight plus ~1,500 lb of cargo, water and gear. */
export const CARGO_LB = 1500;

/**
 * One URL per line → clean, de-duplicated list. Lines only: commas are legal
 * inside URLs (query strings), so they never split a link.
 */
export function parseUrlLines(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/\r?\n/)) {
    const text = part.trim();
    if (!text) continue;
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}
