// Imperial lengths, stored as inches. Parses what people type on a tape
// ("77", "77\"", "6'5\"", "6′5″", "6 5", "6 ft 5 in", "72.5") and formats
// inches as feet and inches ("6′5″", "8′", "6′0.5″").

const NUM = String.raw`\d+(?:\.\d+)?|\.\d+`;

/** Inches from a typed length, or null if it isn't one positive length. */
export function parseLength(raw: string): number | null {
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/,/g, "")
    .replace(/[″”“]|''/g, '"')
    .replace(/[′’‘]/g, "'")
    .replace(/\s*(feet|foot|ft)\.?(?=\s|\d|$)/g, "'")
    .replace(/\s*(inches|inch|in)\.?$/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;

  let inches: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = text.match(new RegExp(`^(${NUM})"?$`)))) {
    // One number: inches.
    inches = Number(m[1]);
  } else if ((m = text.match(new RegExp(`^(\\d+)\\s?'\\s?(?:(${NUM})\\s?"?)?$`)))) {
    // 6' · 6'5 · 6' 5" · 6'0.5"
    const rest = m[2] === undefined ? 0 : Number(m[2]);
    if (rest >= 12) return null;
    inches = Number(m[1]) * 12 + rest;
  } else if ((m = text.match(new RegExp(`^(\\d+)(?: |-)(${NUM})"?$`)))) {
    // "6 5" or "6-5": feet and inches, so the inches must be under 12.
    const rest = Number(m[2]);
    if (rest >= 12) return null;
    inches = Number(m[1]) * 12 + rest;
  }
  if (inches === null || !Number.isFinite(inches) || inches <= 0) return null;
  return round2(inches);
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

/** "77" → 6′5″, 96 → 8′, 72.5 → 6′0.5″, 9 → 9″. */
export function formatLength(inches: number): string {
  const total = round2(inches);
  let feet = Math.floor(total / 12);
  let rest = round2(total - feet * 12);
  if (rest >= 12) {
    feet += 1;
    rest = round2(rest - 12);
  }
  if (feet === 0) return `${trim(rest)}″`;
  if (rest === 0) return `${feet}′`;
  return `${feet}′${trim(rest)}″`;
}

/** Plain inches, e.g. 77″ or 72.5″. */
export function formatInches(inches: number): string {
  return `${trim(round2(inches))}″`;
}

function trim(n: number): string {
  return String(Number(n.toFixed(2)));
}
