"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createSaveStore, type Failure, type SaveSnapshot } from "@/lib/save-store";

export { expectRow, sequence } from "@/lib/save-queue";

/**
 * One store for the whole tab, outside any component, so a save that fails
 * after its screen unmounted is still shown (by <UnsavedBanner/>) with a retry.
 */
const store = createSaveStore((key, message) => console.error(`Save failed (${key}):`, message));
const EMPTY: SaveSnapshot = { pending: {}, failed: {} };

/**
 * Writes that never fail silently: the change stays on screen, and if the save
 * fails its key shows in `failed` with a retry. Keys look like "<rigId>:status";
 * a later save under the same key replaces the earlier one. Saves in the same
 * queue (the key, unless one is given) run one at a time in order.
 */
export function useSaves() {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY);
  return {
    failed: snapshot.failed,
    pending: snapshot.pending,
    snapshot,
    save: store.save,
    enqueue: store.enqueue,
    discard: store.discard,
    lastWriteAt: store.lastWriteAt,
  };
}

/** "Not saved · Retry" for every failed key starting with `prefix`. */
export function NotSavedChip({
  failed,
  prefix,
  label = "Not saved",
}: {
  failed: Readonly<Record<string, Failure>>;
  prefix: string;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const mine = Object.entries(failed).filter(([k]) => k.startsWith(prefix));
  if (!mine.length) return null;

  return (
    <button
      type="button"
      disabled={busy}
      title={mine.map(([, f]) => f.message).join("\n")}
      onClick={async () => {
        setBusy(true);
        // Oldest first, so a failed insert is retried before the edits behind it.
        for (const [, f] of mine) await f.retry();
        setBusy(false);
      }}
      className="inline-flex h-11 items-center gap-1.5 rounded-full bg-bad px-4 text-sm font-semibold text-white disabled:opacity-60"
    >
      {busy ? "Saving…" : `${label} · Retry`}
    </button>
  );
}

/**
 * App-wide: any failed save, from any screen, shows here until it's retried.
 * Also asks before closing the tab while saves are pending or failed.
 */
export function UnsavedBanner() {
  const { failed, pending } = useSaves();
  const [busy, setBusy] = useState(false);
  const failedCount = Object.keys(failed).length;
  const unsaved = failedCount + Object.keys(pending).length > 0;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  if (!failedCount) return null;
  return (
    // Bottom-left, beside the "+" (in thumb reach, never over the header). The
    // wrapper ignores taps so it can't block anything; only the button is live.
    <div
      role="alert"
      className="pointer-events-none fixed z-30 flex"
      style={{
        left: "max(1rem, env(safe-area-inset-left))",
        right: "calc(max(1rem, env(safe-area-inset-right)) + 5rem)",
        bottom: "calc(max(1rem, env(safe-area-inset-bottom)) + 0.625rem)",
      }}
    >
      <button
        type="button"
        disabled={busy}
        title={Object.values(failed)
          .map((f) => f.message)
          .join("\n")}
        onClick={async () => {
          setBusy(true);
          await store.retryAll();
          setBusy(false);
        }}
        className="pointer-events-auto inline-flex min-h-11 items-center rounded-full bg-bad px-4 py-2 text-left text-sm font-semibold text-white shadow-lg disabled:opacity-60"
      >
        {busy ? "Saving…" : `${failedCount} change${failedCount === 1 ? "" : "s"} not saved · Retry`}
      </button>
    </div>
  );
}
