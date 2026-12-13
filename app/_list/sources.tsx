"use client";

import { useState, type ReactNode } from "react";
import { Sheet, buttonClass } from "@/app/_ui/sheet";
import { httpUrl } from "@/lib/rig-name";

/** The small tag that sits next to a value the AI filled and nobody has confirmed. */
export function UnverifiedTag() {
  return (
    <span className="ml-1 inline-block rounded border border-dashed border-muted px-1 align-middle text-[10px] leading-4 font-medium tracking-wide text-muted uppercase">
      unverified
    </span>
  );
}

/**
 * An AI value: dotted underline plus the tag, and tapping it opens its
 * source. Values that are ours render as plain children.
 */
export function AiValue({
  unverified,
  onOpen,
  children,
  className = "",
  align = "left",
}: {
  unverified: boolean;
  onOpen: () => void;
  children: ReactNode;
  className?: string;
  /** How its text lines up when it wraps. */
  align?: "left" | "right";
}) {
  if (!unverified) return <>{children}</>;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`-my-2 inline min-h-11 py-2 ${align === "right" ? "text-right" : "text-left"} underline decoration-muted decoration-dotted underline-offset-4 ${className}`}
    >
      {children}
      <UnverifiedTag />
    </button>
  );
}

export type SourceItem = { label: string; value: string; source_url: string | null };

/** Tap an unverified value: what the AI said, where it read it, then Confirm or Edit. */
export function SourceSheet({
  open,
  title,
  items,
  onClose,
  onConfirm,
  onEdit,
}: {
  open: boolean;
  title: string;
  items: SourceItem[];
  onClose: () => void;
  onConfirm: () => void;
  onEdit: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="flex flex-col gap-4 pt-1">
        <p className="text-sm text-muted">Filled in by the AI. Check it against the source, then confirm or fix it.</p>
        <dl className="flex flex-col gap-3">
          {items.map((item) => (
            <div key={item.label} className="flex flex-col gap-0.5">
              <dt className="text-xs font-medium text-muted">{item.label}</dt>
              <dd className="text-base wrap-anywhere">{item.value}</dd>
              <SourceLink url={item.source_url} />
            </div>
          ))}
        </dl>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onEdit} className={buttonClass("secondary")}>
            Edit
          </button>
          <button type="button" onClick={onConfirm} className={buttonClass("primary")}>
            Confirm
          </button>
        </div>
      </div>
    </Sheet>
  );
}

export function SourceLink({ url }: { url: string | null }) {
  const href = httpUrl(url);
  if (!href) return <span className="text-sm text-muted">No source given</span>;
  let host = href;
  try {
    host = new URL(href).hostname.replace(/^www\./, "");
  } catch {
    // show the raw link
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center text-sm font-medium break-all text-accent"
    >
      Source: {host} ↗
    </a>
  );
}

/** A detail line: the AI's text with its source, Confirm as is, or edit it. */
export function DetailSheet({
  detail,
  onClose,
  onSave,
}: {
  detail: { id: string; section: string; label: string; value: string; source_url: string | null; ai: boolean } | null;
  onClose: () => void;
  /** null = confirm unchanged */
  onSave: (value: string | null) => void;
}) {
  return (
    <Sheet open={detail !== null} onClose={onClose} title={detail ? detail.label || detail.section : ""}>
      {detail ? <DetailForm key={detail.id} detail={detail} onSave={onSave} /> : null}
    </Sheet>
  );
}

function DetailForm({
  detail,
  onSave,
}: {
  detail: { section: string; label: string; value: string; source_url: string | null; ai: boolean };
  onSave: (value: string | null) => void;
}) {
  const [value, setValue] = useState(detail.value);
  const changed = value.trim() !== detail.value.trim();
  return (
    <form
      className="flex flex-col gap-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        onSave(changed ? value.trim() : null);
      }}
    >
      <p className="text-sm text-muted">
        {detail.section}
        {detail.ai ? " · filled in by the AI" : ""}
      </p>
      <textarea
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        rows={4}
        className="w-full rounded-lg border border-line bg-transparent px-3 py-2 text-base outline-none focus:border-accent"
      />
      {detail.ai ? <SourceLink url={detail.source_url} /> : null}
      <button type="submit" disabled={!value.trim()} className={buttonClass("primary")}>
        {changed ? "Save" : detail.ai ? "Confirm" : "Done"}
      </button>
    </form>
  );
}
