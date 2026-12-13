"use client";

import { useEffect, useRef, useState } from "react";
import { Sheet, buttonClass, inputClass, selectClass } from "@/app/_ui/sheet";
import { DIMENSIONS, QUICK_AREAS, type Dimension, type MeasurementDraft, type ParsedRow } from "@/lib/measurements";
import { formatLength } from "@/lib/units";

export type MeasureActions = {
  /** Saves the raw dictation (on this phone first) and starts reading it. */
  dictate(rigId: string, text: string): void;
  /** Writes confirmed rows; the drafts they came from are done. */
  confirmMeasurements(rigId: string, rows: ParsedRow[], draftIds: string[]): void;
  /** Read a dictation again (it failed, or never got read). */
  retryParse(draftId: string): void;
  discardDraft(draft: MeasurementDraft): void;
};

/**
 * The Measure sheet, built for one hand inside a rig: a big dictation box,
 * the parsed rows to check and confirm, and a manual picker for when talking
 * isn't an option.
 */
export function MeasureSheet({
  open,
  onClose,
  rigId,
  title,
  drafts,
  offline,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  rigId: string;
  title: string;
  /** Your unconfirmed drafts for this rig. */
  drafts: MeasurementDraft[];
  offline: boolean;
  actions: MeasureActions;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={`Measure · ${title}`}>
      <MeasureForm rigId={rigId} drafts={drafts} offline={offline} actions={actions} onDone={onClose} />
    </Sheet>
  );
}

type EditRow = { key: string; area: string; dimension: Dimension; value_in: number | null; note: string | null; draftId: string | null };

let rowSeq = 0;
const toEdit = (r: ParsedRow, draftId: string | null): EditRow => ({ ...r, key: `row-${++rowSeq}`, draftId });

function MeasureForm({
  rigId,
  drafts,
  offline,
  actions,
  onDone,
}: {
  rigId: string;
  drafts: MeasurementDraft[];
  offline: boolean;
  actions: MeasureActions;
  onDone: () => void;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<EditRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  // Drafts whose rows are in the list (rows may since have been removed).
  const [loaded, setLoaded] = useState<string[]>([]);

  // Parsed drafts join the confirm list as they arrive, once each.
  const parsed = drafts.filter((d) => d.status === "parsed" && !loaded.includes(d.id));
  if (parsed.length) {
    setLoaded((prev) => [...prev, ...parsed.map((d) => d.id)]);
    setRows((prev) => [...prev, ...parsed.flatMap((d) => (d.parsed?.rows ?? []).map((r) => toEdit(r, d.id)))]);
  }

  const waiting = drafts.filter((d) => d.status === "pending");
  const failed = drafts.filter((d) => d.status === "failed");

  const save = () => {
    const raw = text.trim();
    if (!raw) return setError("Say or type what you measured.");
    setError(null);
    actions.dictate(rigId, raw);
    setText("");
    setSavedNote(offline ? "Saved on this phone. It'll be read when you have signal." : "Saved. Reading it…");
  };

  const confirm = () => {
    const bad = rows.find((r) => !r.area.trim() || r.value_in === null || !(r.value_in > 0));
    if (bad) return setError("Every row needs an area and a length (or remove it).");
    actions.confirmMeasurements(
      rigId,
      rows.map((r) => ({ area: r.area.trim(), dimension: r.dimension, value_in: r.value_in!, note: r.note })),
      loaded,
    );
    onDone();
  };

  return (
    <div className="flex flex-col gap-4 pt-1 pb-1">
      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Say what you measured</span>
          <textarea
            autoFocus
            value={text}
            onChange={(e) => {
              setText(e.currentTarget.value);
              setSavedNote(null);
            }}
            rows={3}
            autoCapitalize="none"
            placeholder="bunk room 77 by 96, loft headroom 34, dinette 72 wide"
            className={`${inputClass} resize-none`}
          />
        </label>
        <button type="button" onClick={save} className={buttonClass("primary")}>
          Save
        </button>
        {savedNote ? (
          <p role="status" className="text-sm text-muted">
            {savedNote}
          </p>
        ) : null}
      </div>

      {waiting.length || failed.length ? (
        <ul className="flex flex-col gap-2 text-sm">
          {waiting.map((d) => (
            <li key={d.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 wrap-anywhere text-muted">
                “{d.raw_text}” · {offline ? "waiting for signal" : "reading…"}
              </span>
              {!offline ? (
                <button type="button" onClick={() => actions.retryParse(d.id)} className="h-11 shrink-0 px-2 text-accent">
                  Read now
                </button>
              ) : null}
            </li>
          ))}
          {failed.map((d) => (
            <li key={d.id} className="flex flex-col gap-1 rounded-lg border border-line p-2">
              <span className="wrap-anywhere">“{d.raw_text}”</span>
              <span className="text-bad">Couldn&apos;t read it: {d.parsed?.error ?? "unknown error"}</span>
              <span className="flex gap-2">
                <button
                  type="button"
                  disabled={offline}
                  onClick={() => actions.retryParse(d.id)}
                  className="h-11 rounded-lg border border-line px-3 disabled:opacity-60"
                >
                  Try again
                </button>
                <button type="button" onClick={() => actions.discardDraft(d)} className="h-11 rounded-lg px-3 text-bad">
                  Discard
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {rows.length ? (
        <section aria-label="Check and confirm" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Check and confirm</h3>
          <ul className="flex flex-col gap-3">
            {rows.map((r) => (
              <li key={r.key} className="flex flex-col gap-2 rounded-lg border border-line p-2">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Area"
                    value={r.area}
                    onChange={(e) => {
                      const area = e.currentTarget.value;
                      setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, area } : x)));
                    }}
                    className={`${inputClass} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${r.area} ${r.dimension}`}
                    onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none text-muted"
                  >
                    ×
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Dimension"
                    value={r.dimension}
                    onChange={(e) => {
                      const dimension = e.currentTarget.value as Dimension;
                      setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, dimension } : x)));
                    }}
                    className={selectClass}
                  >
                    {DIMENSIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <LengthInput
                    label={`${r.area} ${r.dimension}`}
                    value={r.value_in}
                    onChange={(value_in) => setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, value_in } : x)))}
                  />
                </div>
                {r.note ? <p className="text-xs text-muted">{r.note}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ManualPicker onAdd={(added) => setRows((prev) => [...prev, ...added.map((r) => toEdit(r, null))])} />

      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}

      {rows.length ? (
        <button type="button" onClick={confirm} className={buttonClass("primary")}>
          Confirm {rows.length} measurement{rows.length === 1 ? "" : "s"}
        </button>
      ) : null}
    </div>
  );
}

/** Quick-pick areas with their usual dimensions, each a feet + inches pair. */
function ManualPicker({ onAdd }: { onAdd: (rows: ParsedRow[]) => void }) {
  const [area, setArea] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const [customDim, setCustomDim] = useState<Dimension>("width");
  const [values, setValues] = useState<Partial<Record<Dimension, number | null>>>({});
  const [resetKey, setResetKey] = useState(0);
  const firstField = useRef<HTMLDivElement>(null);

  const isCustom = area === "Custom";
  const dims: Dimension[] = isCustom ? [customDim] : (QUICK_AREAS.find((q) => q.area === area)?.dims ?? []);

  useEffect(() => {
    if (area) firstField.current?.querySelector("input")?.focus();
  }, [area]);

  const add = () => {
    const name = isCustom ? custom.trim() : area;
    if (!name) return;
    const rows = dims.flatMap((d) => {
      const v = values[d];
      return v && v > 0 ? [{ area: name, dimension: d, value_in: v, note: null }] : [];
    });
    if (!rows.length) return;
    onAdd(rows);
    setValues({});
    setResetKey((k) => k + 1);
    setArea(null);
    setCustom("");
  };

  return (
    <section aria-label="Add by hand" className="flex flex-col gap-2 border-t border-line pt-3">
      <h3 className="text-sm font-semibold">Or add by hand</h3>
      <div className="flex flex-wrap gap-2">
        {[...QUICK_AREAS.map((q) => q.area), "Custom"].map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={area === a}
            onClick={() => {
              setArea(area === a ? null : a);
              setValues({});
            }}
            className={`min-h-11 rounded-full border px-3 text-sm ${
              area === a ? "border-accent bg-accent text-accent-ink" : "border-line"
            }`}
          >
            {a === "Custom" ? "+ Custom" : a}
          </button>
        ))}
      </div>
      {area ? (
        <div ref={firstField} key={resetKey} className="flex flex-col gap-2">
          {isCustom ? (
            <div className="flex flex-wrap gap-2">
              <input
                aria-label="Area name"
                value={custom}
                onChange={(e) => setCustom(e.currentTarget.value)}
                placeholder="Area, e.g. Pantry"
                className={`${inputClass} min-w-0 flex-1 basis-40`}
              />
              <select
                aria-label="Dimension"
                value={customDim}
                onChange={(e) => setCustomDim(e.currentTarget.value as Dimension)}
                className={selectClass}
              >
                {DIMENSIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {dims.map((d) => (
            <div key={d} className="flex flex-wrap items-center gap-2">
              <span className="w-20 text-sm capitalize">{d}</span>
              <LengthInput
                label={`${isCustom ? custom || "Custom" : area} ${d}`}
                value={values[d] ?? null}
                onChange={(v) => setValues((prev) => ({ ...prev, [d]: v }))}
              />
            </div>
          ))}
          <button type="button" onClick={add} className={buttonClass("secondary")}>
            Add to list
          </button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Feet and inches, as two number fields (the decimal keypad has no ′ or ″).
 * Inches alone work too: 77 in = 6′5″.
 */
export function LengthInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (inches: number | null) => void;
}) {
  const [ft, setFt] = useState(() => (value === null ? "" : String(Math.floor(value / 12) || "")));
  const [inch, setInch] = useState(() =>
    value === null ? "" : String(Math.round((value - Math.floor(value / 12) * 12) * 100) / 100),
  );
  const update = (f: string, i: string) => {
    const fv = f.trim() === "" ? 0 : Number(f);
    const iv = i.trim() === "" ? 0 : Number(i);
    if (f.trim() === "" && i.trim() === "") return onChange(null);
    if (!Number.isFinite(fv) || !Number.isFinite(iv) || fv < 0 || iv < 0) return onChange(null);
    onChange(Math.round((fv * 12 + iv) * 100) / 100);
  };
  const field = "min-h-11 w-16 rounded-lg border border-line bg-transparent px-2 text-base outline-none focus:border-accent";
  return (
    <span className="flex items-center gap-1.5">
      <input
        aria-label={`${label}, feet`}
        inputMode="decimal"
        value={ft}
        onChange={(e) => {
          setFt(e.currentTarget.value);
          update(e.currentTarget.value, inch);
        }}
        className={field}
      />
      <span className="text-sm text-muted">ft</span>
      <input
        aria-label={`${label}, inches`}
        inputMode="decimal"
        value={inch}
        onChange={(e) => {
          setInch(e.currentTarget.value);
          update(ft, e.currentTarget.value);
        }}
        className={field}
      />
      <span className="text-sm text-muted">in</span>
      {value !== null && value > 0 ? <span className="text-sm text-muted">= {formatLength(value)}</span> : null}
    </span>
  );
}
