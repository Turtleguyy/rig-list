"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import {
  STATUSES,
  type Criterion,
  type CriterionResult,
  type FieldMeta,
  type Group,
  type Highlight,
  type Member,
  type Rig,
  type RigCriterion,
  type RigDetail,
  type RigNote,
  type Status,
} from "@/lib/rig-types";
import { httpUrl, rigTitle, splitVerdict, tiktokUrl } from "@/lib/rig-name";
import { CARGO_LB, TRUCK_LABELS, formatMoney, formatNumber } from "@/lib/format";
import { NotSavedChip } from "@/app/_ui/saves";
import { selectClass } from "@/app/_ui/sheet";
import { CriterionSheet } from "./criterion-sheet";
import { EditSheet } from "./edit-sheet";
import { MARKS } from "./marks";
import type { RigPatch } from "@/lib/rig-edit";
import { assumptionsLine, computeLoan, type LoanTerms } from "@/lib/loan";
import { researchView } from "@/lib/research-status";
import { RESEARCH_STEPS, STEP_LABELS, readProgress, type ResearchProgress, type StepState } from "@/lib/research/progress";
import { answerView, needsRecheck, recheckView } from "@/lib/recheck/rules";
import { Highlights } from "./highlights";
import { AiValue, DetailSheet, SourceSheet, UnverifiedTag, type SourceItem } from "./sources";
import { MeasureSheet, type MeasureActions } from "./measure-sheet";
import {
  measurementLines,
  measurementPeek,
  reviewLabel,
  type Measurement,
  type MeasurementDraft,
} from "@/lib/measurements";
import { formatInches, formatLength } from "@/lib/units";

export type RigActions = MeasureActions & {
  setStatus(rigId: string, status: Status): void;
  setGroup(rigId: string, groupId: string | null): void;
  setCriterion(rigId: string, criterionId: string, result: CriterionResult, note: string | null): void;
  saveNote(rigId: string, body: string): void;
  updateRig(rigId: string, patch: RigPatch): void;
  /** Resolves to an error message, or null once deleted. */
  deleteRig(rigId: string): Promise<string | null>;
  /** Start research again (failed, timed out, or never started). */
  research(rigId: string): void;
  /** The AI's values are right: they become ours. */
  confirmFields(rigId: string, fields: string[]): void;
  confirmCriterion(rigId: string, criterionId: string): void;
  /** null = confirm the detail line as is */
  saveDetail(detail: RigDetail, value: string | null): void;
  removePhoto(rigId: string): void;
  deleteMeasurement(m: Measurement): void;
  /** Judge the rig against the criteria again from what's stored (no web search). */
  recheck(rigId: string): void;
  setHighlight(h: Highlight, patch: Partial<Pick<Highlight, "pinned" | "dismissed">>): void;
};

const FIELD_LABELS: Record<string, string> = {
  year: "Year",
  make: "Make",
  model: "Model",
  type: "Type",
  seller: "Seller",
  location: "Location",
  price: "Price",
  length_ft: "Length",
  dry_weight_lb: "Dry weight",
  sleeps: "Sleeps",
  master: "Master",
  truck_class: "Truck",
  verdict: "Verdict",
  tone: "Tone",
};

function fieldText(rig: Rig, field: string): string {
  const v = (rig as Record<string, unknown>)[field];
  if (v === null || v === undefined || v === "") return "—";
  if (field === "price") return formatMoney(v as number);
  if (field === "length_ft") return `${formatNumber(v as number)} ft`;
  if (field === "dry_weight_lb") return `${formatNumber(v as number)} lb`;
  if (field === "truck_class") return TRUCK_LABELS[v as keyof typeof TRUCK_LABELS] ?? String(v);
  return String(v);
}

const STATUS_BORDER: Record<Status, string> = {
  New: "border-l-line",
  Contacted: "border-l-accent",
  Seen: "border-l-accent",
  Favorite: "border-l-fav",
  Pass: "border-l-line opacity-70",
  Sold: "border-l-line opacity-70",
};

const TONE = {
  win: { dot: "bg-[#2e9e5b]", label: "Strong pick", text: "text-good" },
  maybe: { dot: "bg-[#e3a21b]", label: "Worth a look", text: "text-warn" },
  no: { dot: "bg-[#d64545]", label: "Not a fit", text: "text-bad" },
} as const;

/** Small all-caps section label inside a card (same treatment as the band's labels). */
const EYEBROW = "text-[0.6875rem] font-semibold tracking-[0.12em] text-muted uppercase";

/** Shown above the title; New needs no label. */
const STATUS_EYEBROW: Partial<Record<Status, { label: string; className: string }>> = {
  Favorite: { label: "★ Favorite", className: "text-fav" },
  Contacted: { label: "Contacted", className: "text-accent" },
  Seen: { label: "Seen", className: "text-accent" },
  Pass: { label: "Passed", className: "text-muted" },
  Sold: { label: "Sold", className: "text-muted" },
};

export function RigCard({
  instanceSuffix = "",
  tripControls,
  rig,
  flash,
  groups,
  groupId,
  criteria,
  rigCriteria,
  details,
  fieldMeta,
  now,
  notes,
  members,
  me,
  loan,
  failed,
  actions,
  measurements,
  drafts,
  offline,
  queued,
  highlights,
}: {
  instanceSuffix?: string;
  tripControls?: ReactNode;
  rig: Rig;
  flash: boolean;
  groups: Group[];
  groupId: string | null;
  criteria: Criterion[];
  rigCriteria: RigCriterion[];
  details: RigDetail[];
  fieldMeta: FieldMeta[];
  now: number;
  notes: RigNote[];
  members: Member[];
  me: string;
  loan: LoanTerms;
  failed: Parameters<typeof NotSavedChip>[0]["failed"];
  actions: RigActions;
  /** Every measurement in the list (the card picks its own). */
  measurements: Measurement[];
  /** Your unconfirmed measurement drafts in the list. */
  drafts: MeasurementDraft[];
  /** No signal: the card is read-only except Measure and your note. */
  offline: boolean;
  /** Added on this phone and not on the server yet. */
  queued: boolean;
  /** Every highlight in the list (the card picks its own). */
  highlights: Highlight[];
}) {
  const [criterionOpen, setCriterionOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [sourceFields, setSourceFields] = useState<string[] | null>(null);
  const [detailOpen, setDetailOpen] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);

  const meta = new Map(fieldMeta.filter((m) => m.rig_id === rig.id).map((m) => [m.field, m]));
  const unverified = (...fields: string[]) =>
    fields.filter((f) => {
      const m = meta.get(f);
      return m?.origin === "ai" && !m.verified;
    });
  const isUnverified = (...fields: string[]) => unverified(...fields).length > 0;
  const showSource = (...fields: string[]) => setSourceFields(unverified(...fields));
  const sourceItems: SourceItem[] = (sourceFields ?? []).map((f) => ({
    label: FIELD_LABELS[f] ?? f,
    value: fieldText(rig, f),
    source_url: meta.get(f)?.source_url ?? null,
  }));
  const research = researchView(rig, now);
  const recheckState = recheckView(rig, now);
  const rigMeasurements = measurements.filter((m) => m.rig_id === rig.id);
  const myDrafts = drafts.filter((d) => d.rig_id === rig.id);
  const toReview = reviewLabel(myDrafts);

  const title = rigTitle(rig);
  const tiktok = tiktokUrl(rig);
  const metaLine = [rig.type, rig.seller ? `${rig.seller} seller` : null, rig.location].filter(Boolean).join(" · ");
  const results = new Map(rigCriteria.filter((rc) => rc.rig_id === rig.id).map((rc) => [rc.criterion_id, rc]));
  const mine = details.filter((d) => d.rig_id === rig.id);
  const sections = [...new Set(mine.map((d) => d.section))];
  const rigNotes = notes.filter((n) => n.rig_id === rig.id);
  const myNote = rigNotes.find((n) => n.author_id === me);
  const otherNotes = rigNotes.filter((n) => n.author_id !== me);
  const nameOf = (id: string | null) =>
    id === null ? "From the old tracker" : (members.find((m) => m.user_id === id)?.display_name ?? "Former member");
  const rigHighlights = highlights.filter((h) => h.rig_id === rig.id);
  // A criterion with no answer, or the AI's answer to an older version of it.
  const stale = needsRecheck(rig, criteria, results, mine.length > 0 || rigMeasurements.length > 0);

  // [label, value, the field it comes from]
  const specs: [string, string, string][] = [];
  if (rig.length_ft !== null) specs.push(["Length", `${formatNumber(rig.length_ft)} ft`, "length_ft"]);
  if (rig.dry_weight_lb !== null) {
    specs.push(["Dry weight", `${formatNumber(rig.dry_weight_lb)} lb`, "dry_weight_lb"]);
    specs.push(["Loaded est.", `${formatNumber(rig.dry_weight_lb + CARGO_LB)} lb`, "dry_weight_lb"]);
  }
  if (rig.sleeps !== null) specs.push(["Sleeps", String(rig.sleeps), "sleeps"]);
  if (rig.master) specs.push(["Master", rig.master, "master"]);
  if (rig.truck_class) specs.push(["Truck", TRUCK_LABELS[rig.truck_class], "truck_class"]);

  const tours = rig.tour_urls.map((url, i) => ({
    key: `tour-${i}-${url}`,
    url,
    label: rig.tour_urls.length > 1 ? `Tour ${i + 1}` : "Watch tour",
    found: false,
  }));
  const found = rig.found_tour_urls.map((url, i) => ({
    key: `found-${i}-${url}`,
    url,
    label: rig.found_tour_urls.length > 1 ? `Found ${i + 1}` : "Found tour",
    found: true,
  }));

  const activeCriterion = criteria.find((c) => c.id === criterionOpen) ?? null;
  const activeDetail = mine.find((d) => d.id === detailOpen) ?? null;
  const photoUnverified = isUnverified("photo_path");

  return (
    <article
      id={`rig-${rig.id}${instanceSuffix}`}
      className={`flex scroll-mt-[calc(env(safe-area-inset-top)+3.75rem)] flex-col gap-4 rounded-2xl border border-l-4 border-line bg-surface p-4 shadow-sm ${STATUS_BORDER[rig.status]} ${
        flash ? "ring-2 ring-accent" : ""
      }`}
    >
      {rig.photo_path && rig.photo_url ? (
        <Banner
          key={rig.photo_path}
          src={rig.photo_url}
          href={httpUrl(rig.photo_source_url)}
          footer={
            photoUnverified && !offline ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
                <span className="flex items-center gap-1 text-muted">
                  <UnverifiedTag /> photo found by the AI
                </span>
                <button
                  type="button"
                  onClick={() => actions.removePhoto(rig.id)}
                  className="inline-flex min-h-11 items-center font-medium text-bad"
                >
                  Wrong photo · remove
                </button>
              </div>
            ) : null
          }
        />
      ) : null}

      {queued ? (
        <p className="flex min-h-11 items-center gap-2 text-sm text-muted">
          Saved on this phone. Research starts when you have signal.
        </p>
      ) : research.kind === "busy" ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <p className="flex min-h-11 items-center gap-2 text-sm text-muted">
            <span className="h-2 w-2 rounded-full bg-accent motion-safe:animate-pulse" aria-hidden="true" />
            {research.label}
          </p>
          <ResearchSteps progress={readProgress(rig.research_progress)} />
          {!rig.verdict ? (
            <div className="flex flex-col gap-1.5" aria-hidden="true">
              <span className="h-3 w-4/5 rounded bg-line motion-safe:animate-pulse" />
              <span className="h-3 w-3/5 rounded bg-line motion-safe:animate-pulse" />
              <span className="h-3 w-2/3 rounded bg-line motion-safe:animate-pulse" />
            </div>
          ) : null}
        </div>
      ) : research.kind === "idle" ? (
        <div className="flex items-center gap-3 text-sm text-muted">
          <p className="min-w-0 flex-1">Not researched yet.</p>
          <button
            type="button"
            disabled={offline}
            onClick={() => actions.research(rig.id)}
            className="inline-flex h-11 shrink-0 items-center rounded-lg border border-line px-3 font-medium text-foreground disabled:opacity-60"
          >
            Research this rig
          </button>
        </div>
      ) : research.kind === "failed" ? (
        <div role="alert" className="flex items-center gap-3 text-sm text-bad">
          <p className="min-w-0 flex-1">Research failed: {research.error}</p>
          <button
            type="button"
            disabled={offline}
            onClick={() => actions.research(rig.id)}
            className="inline-flex h-11 shrink-0 items-center rounded-lg border border-bad px-3 font-semibold disabled:opacity-60"
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {STATUS_EYEBROW[rig.status] ? (
            <p className={`mb-1 text-[0.6875rem] font-semibold tracking-[0.12em] uppercase ${STATUS_EYEBROW[rig.status]!.className}`}>
              {STATUS_EYEBROW[rig.status]!.label}
            </p>
          ) : null}
          <h3 className="text-xl leading-tight font-bold tracking-tight text-balance">
            {tiktok ? (
              <a href={tiktok} target="_blank" rel="noopener" className="border-b border-dotted border-accent">
                {title}
              </a>
            ) : (
              title
            )}
            {isUnverified("year", "make", "model") ? (
              <button
                type="button"
                onClick={() => showSource("year", "make", "model")}
                className="-my-3 inline-flex min-h-11 items-center align-middle"
                aria-label="Unverified name: see source"
              >
                <UnverifiedTag />
              </button>
            ) : null}
          </h3>
          {metaLine ? (
            <p className="mt-1 text-sm text-muted">
              <AiValue unverified={isUnverified("type", "seller", "location")} onOpen={() => showSource("type", "seller", "location")}>
                {metaLine}
              </AiValue>
            </p>
          ) : null}
        </div>
        {/* Narrow, so an "unverified" tag wraps under the price instead of squeezing the name. */}
        <p className="max-w-36 shrink-0 text-right text-2xl leading-tight font-bold tracking-tight tabular-nums">
          {rig.price !== null ? (
            <AiValue unverified={isUnverified("price")} onOpen={() => showSource("price")} align="right">
              {formatMoney(rig.price)}
            </AiValue>
          ) : (
            <span className="text-muted">Ask</span>
          )}
        </p>
      </div>

      {rig.price !== null ? <PriceMath price={rig.price} terms={loan} /> : null}

      {rig.verdict ? (
        <Verdict
          verdict={rig.verdict}
          tone={rig.tone}
          unverified={isUnverified("verdict", "tone")}
          onSource={() => showSource("verdict", "tone")}
        />
      ) : null}

      {criteria.length ? (
        <div className="flex flex-col gap-1">
        <p className={EYEBROW} aria-hidden="true">What matters</p>
        <ul className="-mx-2 flex flex-col" aria-label="What matters to us">
          {criteria.map((c) => {
            const view = answerView(c, results.get(c.id));
            const result = view.result;
            const loud = c.kind === "must" && result === "no";
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setCriterionOpen(c.id)}
                  className={`flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors ${
                    loud ? "bg-bad/15 font-semibold text-bad hover:bg-bad/20" : "hover:bg-sunken"
                  }`}
                >
                  <span className={`w-4 shrink-0 text-center text-base leading-5 ${MARKS[result].className}`} aria-hidden="true">
                    {MARKS[result].mark}
                  </span>
                  <span className="min-w-0 flex-1 leading-5">
                    <span className="sr-only">{MARKS[result].label}: </span>
                    <span className={c.kind === "must" ? "font-semibold" : ""}>{c.name}</span>
                    {loud ? <span className="ml-1 text-xs tracking-wide uppercase">· fails a must</span> : null}
                    {view.note ? (
                      <span className={loud ? "" : view.stale ? "text-muted italic" : "text-muted"}> — {view.note}</span>
                    ) : null}
                    {view.unverified ? <UnverifiedTag /> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        </div>
      ) : null}

      {criteria.length && !queued ? (
        recheckState.kind === "busy" ? (
          <p className="-mt-3 flex min-h-11 items-center gap-2 text-sm text-muted">
            <span className="h-2 w-2 rounded-full bg-accent motion-safe:animate-pulse" aria-hidden="true" />
            Re-checking against what matters…
          </p>
        ) : recheckState.kind === "failed" ? (
          <div role="alert" className="-mt-3 flex items-center gap-3 text-sm text-bad">
            <p className="min-w-0 flex-1">Re-check failed: {recheckState.error}</p>
            <button
              type="button"
              disabled={offline}
              onClick={() => actions.recheck(rig.id)}
              className="inline-flex h-11 shrink-0 items-center rounded-lg border border-bad px-3 font-semibold disabled:opacity-60"
            >
              Retry
            </button>
          </div>
        ) : stale && !offline ? (
          <button
            type="button"
            onClick={() => actions.recheck(rig.id)}
            className="-mt-3 inline-flex min-h-11 items-center self-start text-sm font-medium text-accent"
          >
            ↻ Re-check this rig
          </button>
        ) : null
      ) : null}

      <Highlights
        highlights={rigHighlights}
        noteFor={(h) => {
          const n = rigNotes.find((x) => x.id === h.note_id);
          if (!n) return null;
          const author = n.author_id === me ? "your note" : n.author_id === null ? "the old tracker's note" : `${nameOf(n.author_id)}'s note`;
          return { author, body: n.body };
        }}
        offline={offline}
        onChange={actions.setHighlight}
        onOpenNotes={() => {
          const el = document.getElementById(`notes-${rig.id}${instanceSuffix}`) as HTMLDetailsElement | null;
          if (!el) return;
          el.open = true;
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
      />

      {specs.length ? (
        <dl className="grid grid-cols-3 gap-x-3 gap-y-3 text-sm">
          {specs.map(([label, value, field]) => (
            <div key={label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted uppercase">{label}</dt>
              <dd className="font-medium wrap-anywhere">
                <AiValue unverified={isUnverified(field)} onOpen={() => showSource(field)}>
                  {value}
                </AiValue>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="flex flex-col divide-y divide-line border-y border-line">
          {sections.map((section) => {
            const rows = mine.filter((d) => d.section === section);
            return (
              <Fold key={section} title={section} peek={rows[0]?.value ?? ""}>
                <dl className="flex flex-col gap-1.5 text-sm">
                  {rows.map((d) =>
                    d.origin === "ai" && !d.verified ? (
                      <div key={d.id} className="flex flex-wrap items-baseline wrap-anywhere">
                        {d.label ? <dt className="font-medium">{d.label}:&nbsp;</dt> : null}
                        <dd className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setDetailOpen(d.id)}
                            className="-mx-1 min-h-11 rounded px-1 py-1.5 text-left wrap-anywhere"
                            aria-label={`${d.label ? `${d.label}: ` : ""}${d.value}, unverified: confirm or edit`}
                          >
                            <span className="underline decoration-muted decoration-dotted underline-offset-4">{d.value}</span>
                            <UnverifiedTag />
                          </button>
                        </dd>
                      </div>
                    ) : (
                      <div key={d.id} className="wrap-anywhere">
                        {d.label ? <dt className="inline font-medium">{d.label}: </dt> : null}
                        <dd className="inline">{d.value}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </Fold>
            );
          })}
          <Fold title="Measurements" peek={measurementPeek(rigMeasurements)}>
            <Measurements
              rows={rigMeasurements}
              offline={offline}
              onDelete={actions.deleteMeasurement}
              onMeasure={() => setMeasuring(true)}
            />
          </Fold>
          <Fold
            id={`notes-${rig.id}${instanceSuffix}`}
            title="Notes"
            peek={rigNotes.length ? (myNote ?? rigNotes[0]).body : "Add yours"}
          >
            <div className="flex flex-col gap-3">
              {otherNotes.map((n) => (
                <div key={n.id} className="text-sm">
                  <p className="text-xs font-medium text-muted">{nameOf(n.author_id)}</p>
                  <p className="whitespace-pre-wrap">{n.body}</p>
                </div>
              ))}
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs font-medium text-muted">Your note</span>
                <textarea
                  key={myNote?.updated_at ?? "none"} // refill when fresh data brings a newer copy
                  defaultValue={myNote?.body ?? ""}
                  onBlur={(e) => actions.saveNote(rig.id, e.currentTarget.value)}
                  rows={3}
                  placeholder="What did you notice?"
                  className="w-full rounded-lg border border-line bg-transparent px-3 py-2 text-base outline-none focus:border-accent"
                />
              </label>
            </div>
          </Fold>
      </div>

      {tripControls}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Status"
          disabled={offline}
          value={rig.status}
          onChange={(e) => actions.setStatus(rig.id, e.currentTarget.value as Status)}
          className={selectClass}
        >
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Group"
          disabled={offline}
          value={groupId ?? ""}
          onChange={(e) => actions.setGroup(rig.id, e.currentTarget.value || null)}
          className={`${selectClass} min-w-0 flex-1 basis-32`}
        >
          <option value="">No group</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={offline}
            onClick={() => setEditing(true)}
            className="inline-flex h-11 items-center rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-sunken disabled:opacity-60"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => setMeasuring(true)}
            className="inline-flex h-11 items-center rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-sunken"
          >
            📏 Measure
          </button>
          {rig.listing_urls.map((url, i) => (
            <a
              key={`${i}-${url}`} // research or imports can repeat a URL
              href={url}
              target="_blank"
              rel="noopener"
              className="inline-flex h-11 items-center rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-sunken"
            >
              {rig.listing_urls.length > 1 ? `Listing ${i + 1}` : "Listing"} ↗
            </a>
          ))}
          {[...tours, ...found].map((t) => (
            <a
              key={t.key}
              href={t.url}
              target="_blank"
              rel="noopener"
              className={`inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-bold tracking-wide uppercase ${
                t.found ? "bg-found text-[#0b2e0b]" : "bg-tour text-white"
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
              {t.label}
            </a>
          ))}
      </div>

      {toReview ? (
        <button
          type="button"
          onClick={() => setMeasuring(true)}
          className="-mt-1 inline-flex min-h-11 items-center self-start rounded-full bg-accent/15 px-3 text-sm font-medium text-accent"
        >
          {toReview} ›
        </button>
      ) : null}

      <NotSavedChip failed={failed} prefix={`${rig.id}:`} />

      <CriterionSheet
        criterion={activeCriterion}
        // An answer to an older version of the criterion isn't offered as the answer.
        current={
          activeCriterion && !answerView(activeCriterion, results.get(activeCriterion.id)).stale
            ? (results.get(activeCriterion.id) ?? null)
            : null
        }
        onClose={() => setCriterionOpen(null)}
        onRecheck={
          offline || queued || recheckState.kind === "busy"
            ? undefined
            : () => {
                actions.recheck(rig.id);
                setCriterionOpen(null);
              }
        }
        onSave={(result, note) => {
          if (activeCriterion) actions.setCriterion(rig.id, activeCriterion.id, result, note);
          setCriterionOpen(null);
        }}
        onConfirm={() => {
          if (activeCriterion) actions.confirmCriterion(rig.id, activeCriterion.id);
          setCriterionOpen(null);
        }}
      />
      <SourceSheet
        open={sourceFields !== null && sourceFields.length > 0}
        title={title}
        items={sourceItems}
        onClose={() => setSourceFields(null)}
        onConfirm={() => {
          if (sourceFields?.length) actions.confirmFields(rig.id, sourceFields);
          setSourceFields(null);
        }}
        onEdit={() => {
          setSourceFields(null);
          setEditing(true);
        }}
      />
      <DetailSheet
        detail={activeDetail ? { ...activeDetail, ai: activeDetail.origin === "ai" && !activeDetail.verified } : null}
        onClose={() => setDetailOpen(null)}
        onSave={(value) => {
          if (activeDetail) actions.saveDetail(activeDetail, value);
          setDetailOpen(null);
        }}
      />
      <MeasureSheet
        open={measuring}
        onClose={() => setMeasuring(false)}
        rigId={rig.id}
        title={title}
        drafts={myDrafts}
        offline={offline}
        actions={actions}
      />
      <EditSheet
        open={editing}
        rig={rig}
        title={title}
        onClose={() => setEditing(false)}
        onSave={(patch) => {
          actions.updateRig(rig.id, patch);
          setEditing(false);
        }}
        onDelete={() => actions.deleteRig(rig.id)}
      />
    </article>
  );
}

/** Monthly payment, interest, early payoff, then the assumptions behind them. */
function PriceMath({ price, terms }: { price: number; terms: LoanTerms }) {
  const loan = computeLoan(price, terms);
  return (
    <div className="-mt-1 flex flex-col gap-1 rounded-xl bg-sunken px-3 py-2.5 text-sm tabular-nums">
      {loan.kind === "cash" ? (
        <p className="font-semibold">Pay cash, no loan</p>
      ) : (
        <>
          <p>
            <span className="text-lg font-bold tracking-tight">{formatMoney(loan.monthly)}/mo</span>
            <span className="text-muted"> · {formatMoney(loan.interest)} interest</span>
          </p>
          {loan.payoff ? (
            <p>
              Paid off in {loan.payoff.years} yr:{" "}
              <span className="font-semibold">{formatMoney(loan.payoff.monthly)}/mo</span>{" "}
              <span className="whitespace-nowrap">(+{formatMoney(loan.payoff.extra)})</span>
              <span className="text-muted">
                {" "}
                · <span className="whitespace-nowrap">saves {formatMoney(loan.payoff.saved)}</span>
              </span>
            </p>
          ) : null}
        </>
      )}
      <p className="text-xs text-muted">{assumptionsLine(terms)}</p>
    </div>
  );
}

function Verdict({
  verdict,
  tone,
  unverified,
  onSource,
}: {
  verdict: string;
  tone: Rig["tone"];
  unverified: boolean;
  onSource: () => void;
}) {
  const tag = unverified ? (
    <button
      type="button"
      onClick={onSource}
      className="-my-3 inline-flex min-h-11 items-center align-middle"
      aria-label="Unverified verdict: confirm or edit"
    >
      <UnverifiedTag />
    </button>
  ) : null;
  const { head, rest } = splitVerdict(verdict);
  const t = tone ? TONE[tone] : null;
  // The AI's take: a tone label ("Strong pick") over the verdict text.
  const label = (
    <span className={`flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-[0.12em] uppercase ${t ? t.text : "text-muted"}`}>
      <span aria-hidden="true" className={`size-2 rounded-full ${t ? t.dot : "bg-muted"}`} />
      {t ? t.label : "The AI's take"}
    </span>
  );
  const box = "flex flex-col gap-1 rounded-xl border border-line px-3 py-2.5 text-[0.9375rem] leading-snug";
  if (!rest) {
    return (
      <div className={box}>
        {label}
        <p>
          {verdict}
          {tag}
        </p>
      </div>
    );
  }
  return (
    <details className={`group ${box}`}>
      <summary className="flex min-h-11 cursor-pointer flex-col gap-1 py-0.5">
        {label}
        <span>
          {head}
          {/* Seen while collapsed too; the tappable tag is inside, since a button can't sit in a summary. */}
          {unverified ? <UnverifiedTag /> : null} <span className="whitespace-nowrap text-accent">more</span>
        </span>
      </summary>
      <p className="mt-1">
        {rest}
        {tag}
      </p>
    </details>
  );
}

function Fold({ id, title, peek, children }: { id?: string; title: string; peek: string; children: ReactNode }) {
  return (
    <details id={id} className="group scroll-mt-4">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2 text-sm hover:text-accent">
        <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
          ›
        </span>
        <span className="shrink-0 font-medium">{title}</span>
        <span className="min-w-0 flex-1 truncate text-muted">{peek}</span>
      </summary>
      <div className="pb-3 pl-4">{children}</div>
    </details>
  );
}

/**
 * The rig's photo, ~180px tall and cropped to fill. Lazy-loaded with a
 * skeleton; if it fails to load it disappears without leaving a gap. Tapping
 * opens the page it came from. Signed (private) URLs skip Next's optimizer.
 *
 * Every list load signs a new URL for the same photo, so the banner keeps the
 * URL it first got (it's keyed on the photo's path): a refresh doesn't blink
 * back to the skeleton or download the photo again. If that URL has expired
 * by the time it loads, it retries once with the newest one.
 */
function Banner({ src, href, footer }: { src: string; href: string | null; footer?: ReactNode }) {
  const [shown, setShown] = useState(src);
  const [state, setState] = useState<"loading" | "ok" | "gone">("loading");
  if (state === "gone") return null;
  const img = (
    <>
      {state === "loading" ? <span className="absolute inset-0 bg-line motion-safe:animate-pulse" aria-hidden="true" /> : null}
      <Image
        src={shown}
        alt=""
        fill
        unoptimized
        sizes="(min-width: 768px) 640px, 100vw"
        className="object-cover"
        onLoad={() => setState("ok")}
        onError={() => (shown !== src ? setShown(src) : setState("gone"))}
      />
    </>
  );
  const box = "relative block h-[180px] overflow-hidden rounded-lg bg-line";
  const banner = href ? (
    <a href={href} target="_blank" rel="noopener" className={box} aria-label="Photo source">
      {img}
    </a>
  ) : (
    <div className={box}>{img}</div>
  );
  if (!footer) return banner;
  return (
    <div className="flex flex-col">
      {banner}
      {footer}
    </div>
  );
}

/** The Measurements section: each area, tape beside spec ("6′5″ tape · 6′8″ spec"). */
function Measurements({
  rows,
  offline,
  onDelete,
  onMeasure,
}: {
  rows: Measurement[];
  offline: boolean;
  onDelete: (m: Measurement) => void;
  onMeasure: () => void;
}) {
  if (!rows.length) {
    return (
      <button type="button" onClick={onMeasure} className="min-h-11 text-sm text-accent">
        Nothing measured yet. Tap 📏 Measure.
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      {measurementLines(rows).map((group) => (
        <div key={group.area}>
          <p className="font-medium">{group.area}</p>
          <ul className="flex flex-col">
            {group.lines.map((line) => (
              <li key={line.key} className="flex min-h-11 items-center gap-2">
                <span className="w-20 shrink-0 text-muted capitalize">{line.dimension}</span>
                <span className="min-w-0 flex-1 wrap-anywhere tabular-nums">
                  {line.tape ? (
                    <>
                      <span className="font-medium">{formatLength(line.tape.value_in)}</span>
                      <span className="text-muted"> ({formatInches(line.tape.value_in)}) tape</span>
                    </>
                  ) : null}
                  {line.tape && line.spec ? <span className="text-muted"> · </span> : null}
                  {line.spec ? (
                    <span className={line.tape ? "text-muted" : ""}>
                      {formatLength(line.spec.value_in)} spec
                      {line.spec.origin === "ai" && !line.spec.verified ? <UnverifiedTag /> : null}
                    </span>
                  ) : null}
                  {line.tape?.note ? <span className="block text-xs text-muted">{line.tape.note}</span> : null}
                </span>
                {line.tape && !offline ? (
                  <button
                    type="button"
                    onClick={() => onDelete(line.tape!)}
                    aria-label={`Delete ${group.area} ${line.dimension} measurement`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl leading-none text-muted"
                  >
                    ×
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

const STEP_MARK: Record<StepState, string> = { done: "✓", failed: "✕", working: "", waiting: "" };
const STEP_SAY: Record<StepState, string> = { done: "found", failed: "failed", working: "working", waiting: "waiting" };
const STEP_CLASS: Record<StepState, string> = {
  done: "border-accent/40 bg-accent/10 text-foreground",
  failed: "border-bad/40 text-bad",
  working: "border-line text-foreground",
  waiting: "border-line text-muted",
};

/** A running research run's parts, as they land, and what it's doing right now. */
function ResearchSteps({ progress }: { progress: ResearchProgress | null }) {
  if (!progress) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <ul aria-label="Research steps" className="flex flex-wrap gap-1.5">
        {RESEARCH_STEPS.map((step) => {
          const state = progress.steps[step];
          return (
            <li
              key={step}
              aria-label={`${STEP_LABELS[step]}: ${STEP_SAY[state]}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${STEP_CLASS[state]}`}
            >
              {state === "working" ? (
                <span className="h-1.5 w-1.5 rounded-full bg-accent motion-safe:animate-pulse" aria-hidden="true" />
              ) : STEP_MARK[state] ? (
                <span aria-hidden="true">{STEP_MARK[state]}</span>
              ) : null}
              {STEP_LABELS[step]}
            </li>
          );
        })}
      </ul>
      {progress.now ? <p className="text-sm wrap-anywhere text-muted">{progress.now}</p> : null}
    </div>
  );
}
