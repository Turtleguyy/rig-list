"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A bottom sheet on a native modal <dialog>: focus stays inside, Escape and a
 * tap on the backdrop close it, and it sits above the home indicator.
 */
export function Sheet({
  open,
  onClose,
  title,
  keepMounted = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Keep the content (and anything typed in it) while closed, e.g. behind a confirm. */
  keepMounted?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Closing it from code (open → false) also fires the dialog's "close" event;
  // only a close the parent didn't ask for should be reported back.
  const openRef = useRef(open);
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    openRef.current = open;
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onClose={() => {
        if (openRef.current) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // Backdrop tap = press and release both on the dialog itself. A drag that
      // starts in the content (selecting text) and ends outside also "clicks"
      // the dialog, and must not close it and lose what was typed.
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const backdrop = pressedBackdrop.current && e.target === e.currentTarget;
        pressedBackdrop.current = false;
        if (backdrop) onClose();
      }}
    >
      <div
        className="flex max-h-[92dvh] flex-col overflow-y-auto overscroll-contain rounded-t-2xl bg-surface px-4 pt-2 shadow-xl sm:rounded-2xl"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mb-1 h-1.5 w-10 shrink-0 rounded-full bg-line" aria-hidden="true" />
        <div className="flex items-center justify-between gap-2">
          {/* A long rig name wraps; it never squeezes the close button. */}
          <h2 className="min-w-0 text-lg font-semibold wrap-anywhere">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none text-muted"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        {open || keepMounted ? children : null}
      </div>
    </dialog>
  );
}

/** "Are you sure?" as a small sheet. The destructive button names the thing. */
export function ConfirmSheet({
  open,
  title,
  body,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    // While the action runs, the sheet stays put (backdrop, ×, Escape do nothing),
    // so its outcome, including an error, is always seen.
    <Sheet open={open} onClose={() => !busy && onCancel()} title={title}>
      <div className="flex flex-col gap-4 pt-2">
        <div className="text-base">{body}</div>
        {error ? (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={onCancel} disabled={busy} className={buttonClass("secondary")}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className={buttonClass("danger")}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

// The class helpers live in a plain module so Server Components can call them
// too (a function exported from a "use client" file can't be called on the server).
import { buttonClass } from "./styles";
export { buttonClass, inputClass, selectClass } from "./styles";
