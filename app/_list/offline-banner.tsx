"use client";

/** Pinned to the top while there's no signal: what you're looking at, and what's waiting to go. */
export function OfflineBanner({ savedAt, waiting }: { savedAt: number | null; waiting: number }) {
  const time = savedAt
    ? new Date(savedAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })
    : null;
  return (
    <div
      role="status"
      className="sticky z-20 flex flex-wrap items-baseline gap-x-2 rounded-xl bg-foreground px-3 py-2 text-sm text-background shadow-lg"
      style={{ top: "max(0.5rem, env(safe-area-inset-top))" }}
    >
      <span className="font-semibold">Offline — showing saved copy</span>
      {time ? <span className="opacity-80">· saved {time}</span> : null}
      {waiting ? (
        <span className="opacity-80">
          · {waiting} change{waiting === 1 ? "" : "s"} waiting for signal
        </span>
      ) : null}
    </div>
  );
}
