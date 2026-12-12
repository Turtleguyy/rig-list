"use client";

import { useState, type ReactNode } from "react";
import { TONES, TRUCK_CLASSES, type Rig } from "@/lib/rig-types";
import { TRUCK_LABELS } from "@/lib/format";
import {
  INTEGER_FIELDS,
  NUMBER_FIELDS,
  TEXT_FIELDS,
  URL_FIELDS,
  CHOICE_FIELDS,
  diffRigEdit,
  initialEditValues,
  type EditField,
  type EditValues,
  type RigPatch,
} from "@/lib/rig-edit";
import { ConfirmSheet, Sheet, buttonClass, inputClass, selectClass } from "@/app/_ui/sheet";

type NumberField = (typeof NUMBER_FIELDS)[number];
type TextField = (typeof TEXT_FIELDS)[number];
type UrlField = (typeof URL_FIELDS)[number];
const ALL_FIELDS: EditField[] = [...TEXT_FIELDS, ...NUMBER_FIELDS, ...URL_FIELDS, ...CHOICE_FIELDS];

/** Edit every card value by hand. Only changed fields are written. */
export function EditSheet({
  open,
  rig,
  title,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  rig: Rig;
  title: string;
  onClose: () => void;
  onSave: (patch: RigPatch) => void;
  onDelete: () => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  return (
    <>
      {/* Stays mounted behind the delete confirm, so Cancel returns to the edits as typed. */}
      <Sheet open={open && !confirming} keepMounted={open && confirming} onClose={onClose} title="Edit rig">
        <EditForm
          rig={rig}
          onSave={onSave}
          onAskDelete={() => {
            setDeleteError(null); // a fresh confirm never shows an old error
            setConfirming(true);
          }}
        />
      </Sheet>
      <ConfirmSheet
        open={open && confirming}
        title="Delete this rig?"
        body={
          <>
            <p>
              <span className="font-semibold">“{title}”</span> and its notes, criteria answers and details will be
              gone for both of you. This can&apos;t be undone.
            </p>
            <p className="mt-2 text-sm text-muted">To just drop it from the list, set its status to Pass or Sold.</p>
          </>
        }
        confirmLabel="Delete for good"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          setConfirming(false);
          setDeleteError(null);
        }}
        onConfirm={async () => {
          setDeleteError(null);
          setDeleting(true);
          const error = await onDelete();
          setDeleting(false);
          if (error) setDeleteError(`Couldn't delete: ${error}`);
          // On success the card (and this sheet) unmounts.
        }}
      />
    </>
  );
}

function EditForm({
  rig,
  onSave,
  onAskDelete,
}: {
  rig: Rig;
  onSave: (patch: RigPatch) => void;
  onAskDelete: () => void;
}) {
  const [errors, setErrors] = useState<Partial<Record<EditField, string>>>({});
  // The inputs render exactly these strings, so "untouched" is exact.
  const [initial] = useState(() => initialEditValues(rig));

  const numberInput = (field: NumberField, label: string, suffix?: string) => (
    <Field label={label} error={errors[field]}>
      <div className="flex items-center gap-2">
        <input
          name={field}
          inputMode={INTEGER_FIELDS.includes(field) ? "numeric" : "decimal"}
          defaultValue={initial[field]}
          placeholder={field === "price" ? "Ask" : ""}
          className={inputClass}
        />
        {suffix ? <span className="shrink-0 text-sm text-muted">{suffix}</span> : null}
      </div>
    </Field>
  );
  const textInput = (field: TextField, label: string) => (
    <Field label={label}>
      <input name={field} defaultValue={initial[field]} className={inputClass} />
    </Field>
  );
  const urlInput = (field: UrlField, label: string) => (
    <Field label={label} hint="One link per line">
      <textarea
        name={field}
        defaultValue={initial[field]}
        rows={2}
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={inputClass}
      />
    </Field>
  );

  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const submitted = Object.fromEntries(ALL_FIELDS.map((f) => [f, String(data.get(f) ?? "")])) as EditValues;
    const { patch, errors: nextErrors } = diffRigEdit(rig, submitted, initial);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    onSave(patch);
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <Field label="Full name" error={errors.name_raw}>
        <textarea name="name_raw" defaultValue={initial.name_raw} rows={2} className={inputClass} />
      </Field>
      {numberInput("price", "Price")}
      <div className="grid grid-cols-2 gap-3">
        {numberInput("year", "Year")}
        {textInput("type", "Type")}
      </div>
      {textInput("make", "Make")}
      {textInput("model", "Model")}
      <div className="grid grid-cols-2 gap-3">
        {textInput("seller", "Seller")}
        {textInput("location", "Location")}
      </div>
      <Field label="Verdict">
        <textarea name="verdict" defaultValue={initial.verdict} rows={3} className={inputClass} />
      </Field>
      <Field label="Tone">
        <select name="tone" defaultValue={initial.tone} className={`${selectClass} h-12 w-full`}>
          <option value="">—</option>
          {TONES.map((t) => (
            <option key={t} value={t}>
              {t === "win" ? "Win (green)" : t === "maybe" ? "Maybe (amber)" : "No (red)"}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {numberInput("length_ft", "Length", "ft")}
        {numberInput("sleeps", "Sleeps")}
        {numberInput("dry_weight_lb", "Dry weight", "lb")}
        {numberInput("gvwr_lb", "GVWR", "lb")}
        {numberInput("pin_weight_lb", "Pin weight", "lb")}
      </div>
      {textInput("master", "Master")}
      <Field label="Truck">
        <select name="truck_class" defaultValue={initial.truck_class} className={`${selectClass} h-12 w-full`}>
          <option value="">—</option>
          {TRUCK_CLASSES.map((t) => (
            <option key={t} value={t}>
              {TRUCK_LABELS[t]}
            </option>
          ))}
        </select>
      </Field>
      {urlInput("listing_urls", "Listings")}
      {urlInput("tour_urls", "Our tours")}
      {urlInput("found_tour_urls", "Found tours")}

      <div
        className="sticky bottom-0 -mx-4 border-t border-line bg-surface px-4 pt-3"
        style={{ paddingBottom: "0.25rem" }}
      >
        {Object.keys(errors).length ? (
          <p role="alert" className="mb-2 text-sm text-bad">
            Check the highlighted fields.
          </p>
        ) : null}
        <button type="submit" className={`${buttonClass("primary")} w-full`}>
          Save changes
        </button>
      </div>

      <button type="button" onClick={onAskDelete} className="mt-4 h-11 self-start text-base text-bad underline">
        Delete this rig…
      </button>
    </form>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-medium">
        {label}
        {hint ? <span className="font-normal text-muted"> · {hint}</span> : null}
      </span>
      {children}
      {error ? <span className="text-sm text-bad">{error}</span> : null}
    </label>
  );
}
