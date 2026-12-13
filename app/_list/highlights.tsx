"use client";

import { useState } from "react";
import type { Highlight } from "@/lib/rig-types";
import { Sheet, buttonClass } from "@/app/_ui/sheet";

/** Shown before "+N more": pinned ones always show, then the newest. */
const SHOWN = 3;

export type HighlightNote = { author: string; body: string } | null;

/**
 * Facts the AI pulled from our notes, on the card face. Pinned first; a
 * dismissed one is gone for good (the AI won't bring it back). Tapping one
 * shows the note it came from, with Pin, Dismiss and Open the note.
 */
export function Highlights({
  highlights,
  noteFor,
  offline,
  onChange,
  onOpenNotes,
}: {
  /** This rig's highlights, dismissed ones included. */
  highlights: Highlight[];
  noteFor: (h: Highlight) => HighlightNote;
  offline: boolean;
  onChange: (h: Highlight, patch: Partial<Pick<Highlight, "pinned" | "dismissed">>) => void;
  onOpenNotes: () => void;
}) {
  const [all, setAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const live = highlights
    .filter((h) => !h.dismissed)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created_at.localeCompare(a.created_at));
  const open = live.find((h) => h.id === openId) ?? null;
  if (!live.length) return null;
  const pinned = live.filter((h) => h.pinned).length;
  const shown = all ? live : live.slice(0, Math.max(SHOWN, pinned));
  const more = live.length - shown.length;

  return (
    <div className="flex flex-col">
      <p className="text-xs font-medium text-muted">From our notes</p>
      <ul className="flex flex-col" aria-label="From our notes">
        {shown.map((h) => (
          <li key={h.id}>
            <button
              type="button"
              onClick={() => setOpenId(h.id)}
              className="flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm"
            >
              <span aria-hidden="true" className="w-4 shrink-0 text-center leading-5">
                {h.pinned ? "📌" : "•"}
              </span>
              <span className="min-w-0 flex-1 leading-5 wrap-anywhere">
                {h.pinned ? <span className="sr-only">Pinned: </span> : null}
                {h.text}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 || all ? (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="inline-flex min-h-11 items-center self-start px-2 text-sm text-accent"
        >
          {all ? "Show fewer" : `+${more} more`}
        </button>
      ) : null}

      <Sheet open={open !== null} onClose={() => setOpenId(null)} title="From our notes">
        {open ? (
          <HighlightDetail
            key={open.id}
            highlight={open}
            note={noteFor(open)}
            offline={offline}
            onChange={(patch) => {
              onChange(open, patch);
              if (patch.dismissed) setOpenId(null);
            }}
            onOpenNotes={() => {
              setOpenId(null);
              onOpenNotes();
            }}
          />
        ) : null}
      </Sheet>
    </div>
  );
}

function HighlightDetail({
  highlight,
  note,
  offline,
  onChange,
  onOpenNotes,
}: {
  highlight: Highlight;
  note: HighlightNote;
  offline: boolean;
  onChange: (patch: Partial<Pick<Highlight, "pinned" | "dismissed">>) => void;
  onOpenNotes: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 pt-1">
      <p className="text-lg font-medium wrap-anywhere">{highlight.text}</p>
      <div className="flex flex-col gap-1 rounded-xl bg-sunken p-3 text-sm">
        <p className="text-xs font-medium text-muted">
          Pulled by the AI from {note ? note.author : "a note"}
          {note ? "" : " (it has changed since)"}
        </p>
        {note ? <p className="line-clamp-6 whitespace-pre-wrap wrap-anywhere">{note.body}</p> : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={offline}
          onClick={() => onChange({ dismissed: true, pinned: false })}
          className={buttonClass("secondary")}
        >
          Dismiss
        </button>
        <button
          type="button"
          disabled={offline}
          onClick={() => onChange({ pinned: !highlight.pinned })}
          className={buttonClass("primary")}
        >
          {highlight.pinned ? "Unpin" : "Pin"}
        </button>
      </div>
      <button type="button" onClick={onOpenNotes} className={buttonClass("secondary")}>
        Open the notes
      </button>
      {offline ? <p className="text-sm text-muted">Pin and dismiss wait until you have signal.</p> : null}
    </div>
  );
}
