"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import {
  STATUSES,
  type Criterion,
  type CriterionResult,
  type Group,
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

export type RigActions = {
  setStatus(rigId: string, status: Status): void;
  setGroup(rigId: string, groupId: string | null): void;
  setCriterion(rigId: string, criterionId: string, result: CriterionResult, note: string | null): void;
  saveNote(rigId: string, body: string): void;
  updateRig(rigId: string, patch: RigPatch): void;
  /** Resolves to an error message, or null once deleted. */
  deleteRig(rigId: string): Promise<string | null>;
};

const STATUS_BORDER: Record<Status, string> = {
  New: "border-l-line",
  Contacted: "border-l-accent",
  Seen: "border-l-accent",
  Favorite: "border-l-fav",
  Pass: "border-l-line opacity-70",
  Sold: "border-l-line opacity-70",
};

const TONE_DOT = { win: "bg-[#2e9e5b]", maybe: "bg-[#e3a21b]", no: "bg-[#d64545]" } as const;

export function RigCard({
  rig,
  flash,
  groups,
  groupId,
  criteria,
  rigCriteria,
  details,
  notes,
  members,
  me,
  loan,
  failed,
  actions,
}: {
  rig: Rig;
  flash: boolean;
  groups: Group[];
  groupId: string | null;
  criteria: Criterion[];
  rigCriteria: RigCriterion[];
  details: RigDetail[];
  notes: RigNote[];
  members: Member[];
  me: string;
  loan: LoanTerms;
  failed: Parameters<typeof NotSavedChip>[0]["failed"];
  actions: RigActions;
}) {
  const [criterionOpen, setCriterionOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const title = rigTitle(rig);
  const tiktok = tiktokUrl(rig);
  const meta = [rig.type, rig.seller ? `${rig.seller} seller` : null, rig.location].filter(Boolean).join(" · ");
  const results = new Map(rigCriteria.filter((rc) => rc.rig_id === rig.id).map((rc) => [rc.criterion_id, rc]));
  const mine = details.filter((d) => d.rig_id === rig.id);
  const sections = [...new Set(mine.map((d) => d.section))];
  const rigNotes = notes.filter((n) => n.rig_id === rig.id);
  const myNote = rigNotes.find((n) => n.author_id === me);
  const otherNotes = rigNotes.filter((n) => n.author_id !== me);
  const nameOf = (id: string | null) =>
    id === null ? "From the old tracker" : (members.find((m) => m.user_id === id)?.display_name ?? "Former member");

  const specs: [string, string][] = [];
  if (rig.length_ft !== null) specs.push(["Length", `${formatNumber(rig.length_ft)} ft`]);
  if (rig.dry_weight_lb !== null) {
    specs.push(["Dry weight", `${formatNumber(rig.dry_weight_lb)} lb`]);
    specs.push(["Loaded est.", `${formatNumber(rig.dry_weight_lb + CARGO_LB)} lb`]);
  }
  if (rig.sleeps !== null) specs.push(["Sleeps", String(rig.sleeps)]);
  if (rig.master) specs.push(["Master", rig.master]);
  if (rig.truck_class) specs.push(["Truck", TRUCK_LABELS[rig.truck_class]]);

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

  return (
    <article
      id={`rig-${rig.id}`}
      className={`flex scroll-mt-4 flex-col gap-3 rounded-xl border border-l-4 border-line bg-surface p-3.5 ${STATUS_BORDER[rig.status]} ${
        flash ? "ring-2 ring-accent" : ""
      }`}
    >
      {rig.photo_path && rig.photo_url ? (
        <Banner key={rig.photo_path} src={rig.photo_url} href={httpUrl(rig.photo_source_url)} />
      ) : null}

      {rig.research_status === "pending" || rig.research_status === "running" ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />
          {rig.research_status === "running" ? "Researching…" : "Waiting for research"}
        </p>
      ) : rig.research_status === "failed" ? (
        <p role="alert" className="text-sm text-bad">
          Research failed{rig.research_error ? `: ${rig.research_error}` : "."}
        </p>
      ) : null}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-xl leading-tight font-semibold text-balance">
            {tiktok ? (
              <a href={tiktok} target="_blank" rel="noopener" className="border-b border-dotted border-accent">
                {title}
              </a>
            ) : (
              title
            )}
          </h3>
          {meta ? <p className="mt-0.5 text-sm text-muted">{meta}</p> : null}
        </div>
        <p className="shrink-0 text-right text-xl font-semibold tabular-nums">
          {rig.price !== null ? formatMoney(rig.price) : <span className="text-muted">Ask</span>}
        </p>
      </div>

      {rig.price !== null ? <PriceMath price={rig.price} terms={loan} /> : null}

      {rig.verdict ? <Verdict verdict={rig.verdict} tone={rig.tone} /> : null}

      {criteria.length ? (
        <ul className="flex flex-col" aria-label="What matters to us">
          {criteria.map((c) => {
            const rc = results.get(c.id);
            const result = rc?.result ?? "unknown";
            const loud = c.kind === "must" && result === "no";
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setCriterionOpen(c.id)}
                  className={`flex min-h-11 w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm ${
                    loud ? "bg-bad/15 font-semibold text-bad" : ""
                  }`}
                >
                  <span className={`w-4 shrink-0 text-center text-base leading-5 ${MARKS[result].className}`} aria-hidden="true">
                    {MARKS[result].mark}
                  </span>
                  <span className="min-w-0 flex-1 leading-5">
                    <span className="sr-only">{MARKS[result].label}: </span>
                    <span className={c.kind === "must" ? "font-semibold" : ""}>{c.name}</span>
                    {loud ? <span className="ml-1 text-xs tracking-wide uppercase">· fails a must</span> : null}
                    {rc?.note ? <span className={loud ? "" : "text-muted"}> — {rc.note}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {specs.length ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm sm:grid-cols-3">
          {specs.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted">{label}</dt>
              <dd>{value}</dd>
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
                  {rows.map((d) => (
                    <div key={d.id}>
                      {d.label ? <dt className="inline font-medium">{d.label}: </dt> : null}
                      <dd className="inline">{d.value}</dd>
                    </div>
                  ))}
                </dl>
              </Fold>
            );
          })}
          <Fold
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

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Status"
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
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="h-11 rounded-lg border border-line px-3 text-base"
        >
          Edit
        </button>
      </div>

      {rig.listing_urls.length || tours.length || found.length ? (
        <div className="flex flex-wrap gap-2">
          {rig.listing_urls.map((url, i) => (
            <a
              key={`${i}-${url}`} // research or imports can repeat a URL
              href={url}
              target="_blank"
              rel="noopener"
              className="inline-flex h-11 items-center rounded-lg border border-line px-3 text-sm font-medium"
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
      ) : null}

      <NotSavedChip failed={failed} prefix={`${rig.id}:`} />

      <CriterionSheet
        criterion={activeCriterion}
        current={activeCriterion ? (results.get(activeCriterion.id) ?? null) : null}
        onClose={() => setCriterionOpen(null)}
        onSave={(result, note) => {
          if (activeCriterion) actions.setCriterion(rig.id, activeCriterion.id, result, note);
          setCriterionOpen(null);
        }}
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
    <div className="-mt-1 flex flex-col gap-0.5 text-sm tabular-nums">
      {loan.kind === "cash" ? (
        <p className="font-medium">Pay cash, no loan</p>
      ) : (
        <>
          <p>
            <span className="font-semibold">{formatMoney(loan.monthly)}/mo</span>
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

function Verdict({ verdict, tone }: { verdict: string; tone: Rig["tone"] }) {
  const { head, rest } = splitVerdict(verdict);
  const dot = (
    <span
      aria-hidden="true"
      className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${TONE_DOT[tone ?? "maybe"]}`}
    />
  );
  if (!rest) {
    return (
      <p className="flex gap-2 text-sm leading-snug">
        {dot}
        <span>{verdict}</span>
      </p>
    );
  }
  return (
    <details className="text-sm leading-snug">
      <summary className="flex min-h-11 cursor-pointer gap-2 py-1.5">
        {dot}
        <span>
          {head} <span className="whitespace-nowrap text-accent">more</span>
        </span>
      </summary>
      <p className="mt-1 ml-[18px]">{rest}</p>
    </details>
  );
}

function Fold({ title, peek, children }: { title: string; peek: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2 text-sm">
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
function Banner({ src, href }: { src: string; href: string | null }) {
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
  return href ? (
    <a href={href} target="_blank" rel="noopener" className={box} aria-label="Photo source">
      {img}
    </a>
  ) : (
    <div className={box}>{img}</div>
  );
}
