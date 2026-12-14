// Shared Tailwind class strings. No "use client": Server and Client
// Components both call these.

export function buttonClass(kind: "primary" | "secondary" | "danger" = "primary") {
  const base =
    "inline-flex h-12 items-center justify-center rounded-xl px-4 text-base font-medium transition-colors disabled:opacity-60";
  if (kind === "primary") return `${base} bg-accent text-accent-ink hover:brightness-110`;
  if (kind === "danger") return `${base} bg-bad text-white hover:brightness-110`;
  return `${base} border border-line hover:bg-sunken`;
}

export const inputClass =
  "min-h-12 w-full rounded-xl border border-line bg-transparent px-3 py-2 text-base outline-none focus:border-accent";

export const selectClass =
  "h-11 max-w-full rounded-lg border border-line bg-surface px-2 text-base outline-none focus:border-accent";
