"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { db } from "@/lib/supabase/client";
import type { ListData } from "@/lib/list-data";
import type { CriterionResult, FieldMeta, Rig, RigCriterion, RigDetail, RigNote, Status } from "@/lib/rig-types";
import { buildSections, orderGroups, summarize } from "@/lib/sections";
import { extractYear, findDuplicate, rigTitle } from "@/lib/rig-name";
import { formatShortMoney } from "@/lib/format";
import { newId } from "@/lib/uuid";
import { NotSavedChip, expectRow, sequence, useSaves } from "@/app/_ui/saves";
import { settle } from "@/lib/save-queue";
import { busyIds } from "@/lib/save-store";
import { mergeFresh } from "@/lib/merge-fresh";
import { saveDetailLine } from "@/lib/detail-save";
import { confirmCriterionWrite, confirmFieldWrites } from "@/lib/confirm";
import { createPendingEdits } from "@/lib/pending-edits";
import { editWrites, quickAddFields, userFieldMeta, type RigPatch } from "@/lib/rig-edit";
import { useStoredFlags } from "@/app/_ui/use-stored-flags";
import { RigCard, type RigActions } from "./rig-card";
import { QuickAdd, type QuickAddInput } from "./quick-add";
import { LoanControls } from "./loan-controls";
import type { LoanTerms } from "@/lib/loan";
import { acknowledge, localChange, mergeFreshPrefs, type LoanSync } from "@/lib/loan-sync";
import { startResearch } from "@/lib/research-client";
import { awaitingResearch } from "@/lib/research-status";
import { serverNow, syncServerClock } from "@/lib/server-clock";
import { removePhoto } from "./actions";

/**
 * Your latest loan state per user and list, kept for the life of the tab like
 * the save store. Leaving a list unmounts its view; coming back, this (merged
 * with the fresh read) puts an unsaved change back on screen beside its chip.
 */
const loanMemory = new Map<string, LoanSync>();

/**
 * Rig edits not yet saved, for the life of the tab like the save store: every
 * edit write sends all of a rig's unsaved fields (see lib/pending-edits.ts),
 * and a list view built from fresh data lays them back over the server rows.
 */
const pendingEdits = createPendingEdits();
/**
 * Research starts that failed before the server could record them (no
 * signal, a lost request): rig id → error. The server still says 'pending'
 * for these, so a refresh would otherwise hide the error. The route records
 * every refusal it makes on the rig itself (budget, research off).
 */
const startFailures = new Map<string, string>();

/** Lays unrecorded start failures over server rows that still say 'pending'. */
function withStartFailures(rigs: Rig[]): Rig[] {
  if (startFailures.size === 0) return rigs;
  return rigs.map((r) => {
    const error = startFailures.get(r.id);
    if (error === undefined) return r;
    if (r.research_status !== "pending") {
      startFailures.delete(r.id); // the server has moved on
      return r;
    }
    return { ...r, research_status: "failed", research_error: error };
  });
}

/** The mounted view's setter per user and list, so a write that lands later reaches it. */
const loanSetters = new Map<string, Dispatch<SetStateAction<LoanSync>>>();

/** A loan write landed as `version`: tell the mounted view, or the memory if none. */
function acknowledgeLoan(memoryKey: string, version: number) {
  const set = loanSetters.get(memoryKey);
  if (set) set((s) => acknowledge(s, version));
  else {
    const remembered = loanMemory.get(memoryKey);
    if (remembered) loanMemory.set(memoryKey, acknowledge(remembered, version));
  }
}

export function ListView({ data, me }: { data: ListData; me: string }) {
  const { list, criteria, members } = data;
  const router = useRouter();
  const groups = useMemo(() => orderGroups(data.groups), [data.groups]);
  const [rigs, setRigs] = useState(() => withStartFailures(pendingEdits.apply(data.rigs)));
  const [rigGroups, setRigGroups] = useState(data.rigGroups);
  const [rigCriteria, setRigCriteria] = useState(data.rigCriteria);
  const [notes, setNotes] = useState(data.notes);
  const [details, setDetails] = useState(data.details);
  const [fieldMeta, setFieldMeta] = useState(data.fieldMeta);
  // Your loan numbers. The save store is app-wide, so the key names the list:
  // a failure on one list never shows on, or gets cleared by, another.
  const loanKey = `loan:${list.id}`;
  const memoryKey = `${me}:${list.id}`;
  const { failed, snapshot, save, enqueue, discard } = useSaves();
  const loanBusy = !!(snapshot.pending[loanKey] || snapshot.failed[loanKey]);
  const [loanSync, setLoanSync] = useState<LoanSync>(() => {
    const remembered = loanMemory.get(memoryKey);
    return mergeFreshPrefs(remembered ?? { prefs: undefined, since: 0 }, data.prefs, loanBusy);
  });
  useEffect(() => {
    loanMemory.set(memoryKey, loanSync);
  }, [memoryKey, loanSync]);
  useEffect(() => {
    loanSetters.set(memoryKey, setLoanSync);
    return () => {
      if (loanSetters.get(memoryKey) === setLoanSync) loanSetters.delete(memoryKey);
    };
  }, [memoryKey]);
  const loan = loanSync.prefs ?? data.defaultLoan;
  // Fresh server data (e.g. coming back to a route Next kept alive) is merged
  // in, so the partner's changes show, but rigs with a pending or failed save
  // keep their local copy and chip. (A different list remounts instead:
  // page.tsx keys on the list id.)
  const [loaded, setLoaded] = useState(data);
  if (loaded !== data) {
    setLoaded(data);
    const merged = mergeFresh(
      { rigs, rigGroups, rigCriteria, details, fieldMeta, notes },
      data,
      busyIds(snapshot),
      { edits: pendingEdits.get, saving: (key) => !!(snapshot.pending[key] || snapshot.failed[key]), me },
    );
    setRigs(withStartFailures(merged.rigs));
    setRigGroups(merged.rigGroups);
    setRigCriteria(merged.rigCriteria);
    setDetails(merged.details);
    setFieldMeta(merged.fieldMeta);
    setNotes(merged.notes);
    setLoanSync(mergeFreshPrefs(loanSync, data.prefs, loanBusy));
  }
  const { flags: open, setFlag: setOpen } = useStoredFlags(`rig-list:sections:${list.id}`);
  const [toast, setToast] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const sections = useMemo(() => buildSections(rigs, groups, rigGroups), [rigs, groups, rigGroups]);
  const summary = useMemo(() => summarize(rigs, groups, rigGroups), [rigs, groups, rigGroups]);
  const isOpen = useCallback((key: string) => open[key] ?? key !== "closed", [open]);

  const say = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Research runs on the server; its results arrive through realtime on rigs
  // (RLS limits the feed to your lists). A change to a rig's research state
  // or photo re-reads the list, which also brings its details and criteria.
  // Phones drop sockets when locked, so coming back to the app, and a slow
  // poll while anything is researching, catch what realtime missed.
  const rigsRef = useRef(rigs);
  const rigCriteriaRef = useRef(rigCriteria);
  useEffect(() => {
    rigsRef.current = rigs;
    rigCriteriaRef.current = rigCriteria;
  }, [rigs, rigCriteria]);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = useCallback(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => router.refresh(), 300);
  }, [router]);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);

  useEffect(() => {
    const supabase = db();
    let stopped = false;
    // The socket must carry the user's token before joining: without it the
    // join runs as anon, which can't read rigs, and Supabase refuses the
    // subscription ("invalid column for filter list_id"). On first load the
    // session is still being read when this runs, so wait for it.
    const channel = supabase
      .channel(`rigs:${list.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "rigs", filter: `list_id=eq.${list.id}` },
        (payload) => {
          const row = payload.new as Partial<Rig>;
          const local = rigsRef.current.find((r) => r.id === row.id);
          if (!local || local.research_status !== row.research_status || local.photo_path !== row.photo_path) refresh();
        },
      );
    void supabase.realtime
      .setAuth()
      .catch(() => {}) // no token: the poll and the refresh on return still catch results
      .then(() => {
        if (!stopped) channel.subscribe();
      });
    return () => {
      stopped = true;
      void supabase.removeChannel(channel);
    };
  }, [list.id, refresh]);

  // The card's research state depends on the clock (time-outs, a rig whose
  // research never started), so it re-renders every so often while waiting.
  // Times are on the server's clock (lib/server-clock.ts).
  // The first render uses the server's read time, as the server's HTML did.
  const [now, setNow] = useState(data.readAt);
  const researching = rigs.some((r) => awaitingResearch(r, now));
  useEffect(() => {
    void syncServerClock().then(() => setNow(serverNow()));
  }, []);
  useEffect(() => {
    if (!researching) return;
    const tick = setInterval(() => setNow(serverNow()), 15_000);
    return () => clearInterval(tick);
  }, [researching]);

  useEffect(() => {
    if (!researching) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      refresh();
      void syncServerClock();
    };
    document.addEventListener("visibilitychange", onVisible);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 30_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(poll);
    };
  }, [researching, refresh]);

  /** Opens the rig's section, scrolls to its card and highlights it briefly. */
  const reveal = useCallback(
    (rigId: string, sectionKey?: string) => {
      // A rig added this instant isn't in `sections` yet: the caller says where it goes.
      const key = sectionKey ?? sections.find((s) => s.rigs.some((r) => r.id === rigId))?.key;
      if (key && !isOpen(key)) setOpen(key, true);
      setFlash(rigId);
      setTimeout(() => setFlash((f) => (f === rigId ? null : f)), 2000);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document.getElementById(`rig-${rigId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
        ),
      );
    },
    [sections, isOpen, setOpen],
  );

  const patchRig = useCallback((rigId: string, patch: Partial<Rig>) => {
    setRigs((prev) => prev.map((r) => (r.id === rigId ? { ...r, ...patch } : r)));
  }, []);

  /** Local copy of field meta: these fields are ours now (no "unverified" marker). */
  const markOurs = useCallback((rigId: string, fields: string[], keepSource = false) => {
    setFieldMeta((prev) => {
      const old = new Map(prev.filter((m) => m.rig_id === rigId).map((m) => [m.field, m]));
      const mine: FieldMeta[] = fields.map((field) => ({
        rig_id: rigId,
        field,
        origin: "user",
        verified: true,
        source_url: keepSource ? (old.get(field)?.source_url ?? null) : null,
      }));
      return [...prev.filter((m) => !(m.rig_id === rigId && fields.includes(m.field))), ...mine];
    });
  }, []);

  /** Starts (or retries) research. The card shows progress at once; realtime brings the result. */
  const research = useCallback(
    async (rigId: string) => {
      const before = rigs.find((r) => r.id === rigId);
      startFailures.delete(rigId);
      patchRig(rigId, {
        research_status: "running",
        research_error: null,
        research_started_at: new Date(serverNow()).toISOString(),
      });
      const outcome = await startResearch(rigId);
      if (outcome.ok) return;
      if (outcome.status === 409) return; // already running: keep showing it
      startFailures.set(rigId, outcome.error);
      patchRig(rigId, {
        research_status: "failed",
        research_error: outcome.error,
        research_started_at: before?.research_started_at ?? null,
      });
    },
    [rigs, patchRig],
  );

  /**
   * Edited by us: origin 'user', verified, so research never overwrites it.
   * One key per rig; the write carries every unsaved field of the rig, so a
   * later edit replacing an earlier failed one still saves both.
   */
  const editRig = useCallback(
    (rigId: string, patch: RigPatch) => {
      if (!Object.keys(patch).length) return;
      patchRig(rigId, patch);
      const all = pendingEdits.add(rigId, patch);
      const meta = userFieldMeta(rigId, Object.keys(all));
      markOurs(rigId, Object.keys(patch));
      void save(
        `${rigId}:edit`,
        async () => {
          const outcome = await sequence(...editWrites(db(), rigId, all, meta));
          if (!outcome.error) pendingEdits.saved(rigId, all);
          return outcome;
        },
        rigId,
      );
    },
    [patchRig, save, markOurs],
  );

  // Every write for one rig goes through that rig's queue (the rig id), so an
  // edit made right after quick add waits for the insert; updates and deletes
  // of the rig row must match it (expectRow), so nothing vanishes silently.
  const actions: RigActions = useMemo(
    () => ({
      setStatus(rigId: string, status: Status) {
        patchRig(rigId, { status });
        void save(
          `${rigId}:status`,
          () => expectRow(db().from("rigs").update({ status }).eq("id", rigId).select("id")),
          rigId,
        );
      },

      setGroup(rigId: string, groupId: string | null) {
        setRigGroups((prev) => {
          const next = { ...prev };
          if (groupId) next[rigId] = groupId;
          else delete next[rigId];
          return next;
        });
        void save(
          `${rigId}:group`,
          () =>
            groupId
              ? db()
                  .from("rig_groups")
                  .upsert({ rig_id: rigId, group_id: groupId, list_id: list.id }, { onConflict: "rig_id" })
              : db().from("rig_groups").delete().eq("rig_id", rigId),
          rigId,
        );
      },

      setCriterion(rigId: string, criterionId: string, result: CriterionResult, note: string | null) {
        const row: RigCriterion = {
          rig_id: rigId,
          criterion_id: criterionId,
          result,
          note,
          origin: "user",
          verified: true,
          source_url: null,
        };
        setRigCriteria((prev) => [
          ...prev.filter((rc) => !(rc.rig_id === rigId && rc.criterion_id === criterionId)),
          row,
        ]);
        // Ours now: confirmed, and research must never overwrite it.
        void save(
          `${rigId}:criterion:${criterionId}`,
          () =>
            db()
              .from("rig_criteria")
              .upsert(row, { onConflict: "rig_id,criterion_id" }),
          rigId,
        );
      },

      saveNote(rigId: string, body: string) {
        const existing = notes.find((n) => n.rig_id === rigId && n.author_id === me);
        const trimmed = body.trim();
        if ((existing?.body ?? "") === trimmed) return;
        if (!trimmed) {
          setNotes((prev) => prev.filter((n) => n !== existing));
          void save(
            `${rigId}:note`,
            () => db().from("rig_notes").delete().eq("rig_id", rigId).eq("author_id", me),
            rigId,
          );
          return;
        }
        const note: RigNote = {
          id: existing?.id ?? newId(),
          rig_id: rigId,
          author_id: me,
          body: trimmed,
          updated_at: new Date().toISOString(),
        };
        setNotes((prev) => [...prev.filter((n) => n !== existing), note]);
        void save(
          `${rigId}:note`,
          () =>
            db()
              .from("rig_notes")
              .upsert({ rig_id: rigId, author_id: me, body: trimmed }, { onConflict: "rig_id,author_id" }),
          rigId,
        );
      },

      updateRig: editRig,

      research(rigId: string) {
        void research(rigId);
      },

      /**
       * "Looks right": the AI's values become ours (origin 'user', verified),
       * keeping their source link, so research never replaces them.
       */
      confirmFields(rigId: string, fields: string[]) {
        const rig = rigsRef.current.find((r) => r.id === rigId);
        if (!rig) return;
        markOurs(rigId, fields, true);
        void save(
          `${rigId}:confirm:${fields.join(",")}`,
          () => sequence(...confirmFieldWrites(db(), rig, fields)),
          rigId,
        );
      },

      confirmCriterion(rigId: string, criterionId: string) {
        const seen = rigCriteriaRef.current.find((rc) => rc.rig_id === rigId && rc.criterion_id === criterionId);
        if (!seen) return;
        setRigCriteria((prev) =>
          prev.map((rc) => (rc === seen ? { ...rc, origin: "user", verified: true } : rc)),
        );
        void save(`${rigId}:criterion:${criterionId}`, () => confirmCriterionWrite(db(), seen), rigId);
      },

      saveDetail(detail: RigDetail, value: string | null) {
        // null = confirm as is; a string = our edit. Either way it's ours now,
        // and the value we saw is what's saved.
        const line = { ...detail, value: value ?? detail.value };
        setDetails((prev) =>
          prev.map((d) => (d.id === detail.id ? { ...d, value: line.value, origin: "user", verified: true } : d)),
        );
        void save(`${detail.rig_id}:detail:${detail.id}`, () => saveDetailLine(db(), line), detail.rig_id);
      },

      removePhoto(rigId: string) {
        // Ours now: no photo, and research won't put one back.
        patchRig(rigId, { photo_path: null, photo_source_url: null, photo_url: null });
        markOurs(rigId, ["photo_path"]);
        void save(
          `${rigId}:photo`,
          async () => {
            const error = await removePhoto(rigId);
            return { error: error ? { message: error } : null };
          },
          rigId,
        );
      },

      async deleteRig(rigId: string) {
        // Not optimistic: it's behind a confirm, and a "deleted" card that
        // comes back would be worse than a short wait. Queued behind the rig's
        // pending writes, so it can't run before the insert lands.
        const { error } = await enqueue(rigId, () =>
          // No row to delete (its insert never landed) is fine: it's gone either way.
          settle(() => db().from("rigs").delete().eq("id", rigId)),
        );
        if (error) return error.message;
        setRigs((prev) => prev.filter((r) => r.id !== rigId));
        setRigGroups((prev) => {
          const next = { ...prev };
          delete next[rigId];
          return next;
        });
        setRigCriteria((prev) => prev.filter((rc) => rc.rig_id !== rigId));
        setNotes((prev) => prev.filter((n) => n.rig_id !== rigId));
        discard(`${rigId}:`);
        pendingEdits.drop(rigId);
        return null;
      },
    }),
    [save, enqueue, discard, patchRig, editRig, research, markOurs, list.id, notes, me],
  );

  // Every change writes the whole row. Reset (null) writes custom = false, so
  // you follow the list's defaults again; the numbers stored with it are
  // ignored. Same key = same queue, so writes land in order, and each landed
  // write's version keeps older reads from undoing it.
  const { defaultLoan } = data;
  const writeLoan = useCallback(
    (next: LoanTerms | null) => {
      setLoanSync((s) => localChange(s, next));
      const terms = next ?? defaultLoan;
      void save(loanKey, async () => {
        const res = await db()
          .from("user_list_prefs")
          .upsert(
            {
              user_id: me,
              list_id: list.id,
              down: terms.down,
              apr: terms.apr,
              term_years: terms.termYears,
              payoff_years: terms.payoffYears,
              custom: next !== null,
            },
            { onConflict: "user_id,list_id" },
          )
          .select("version")
          .single();
        if (!res.error) acknowledgeLoan(memoryKey, Number(res.data.version));
        return res;
      });
    },
    [save, me, list.id, loanKey, memoryKey, defaultLoan],
  );
  const resetLoan = useCallback(() => writeLoan(null), [writeLoan]);

  const addRig = useCallback(
    (input: QuickAddInput) => {
      const dup = findDuplicate(rigs, input.name, input.tourUrl);
      if (dup.kind === "same-tour") {
        say("That tour link is already on this rig.");
        reveal(dup.rigId);
        return;
      }
      if (dup.kind === "same-name") {
        const rig = rigs.find((r) => r.id === dup.rigId)!;
        if (input.tourUrl === null) {
          say("Already in your list.");
        } else if (dup.tourOn === null) {
          // A link we typed is ours: research must never replace or drop it.
          // Same path as the edit sheet, so the two can't overwrite each other.
          editRig(rig.id, { tour_urls: [...rig.tour_urls, input.tourUrl] });
          say("Already in your list. Added the tour link to it.");
        } else if (dup.tourOn === rig.id) {
          say("Already in your list, and that tour link is already on it.");
        } else {
          const other = rigs.find((r) => r.id === dup.tourOn);
          say(`Already in your list. That tour link is on “${other ? rigTitle(other) : "another rig"}”, so it wasn't added.`);
        }
        reveal(rig.id);
        return;
      }

      const id = newId();
      const row = {
        id,
        list_id: list.id,
        name_raw: input.name,
        year: extractYear(input.name),
        price: input.price,
        tour_urls: input.tourUrl ? [input.tourUrl] : [],
        research_status: "pending" as const,
      };
      const rig: Rig = {
        make: null,
        model: null,
        type: null,
        location: null,
        seller: null,
        listing_urls: [],
        found_tour_urls: [],
        length_ft: null,
        dry_weight_lb: null,
        gvwr_lb: null,
        pin_weight_lb: null,
        sleeps: null,
        truck_class: null,
        photo_path: null,
        photo_source_url: null,
        photo_url: null,
        master: null,
        verdict: null,
        tone: null,
        status: "New",
        research_error: null,
        research_started_at: null,
        created_at: new Date(serverNow()).toISOString(), // the server sets its own; this is close
        ...row,
      };
      setRigs((prev) => [...prev, rig]);
      // What we typed is ours; research fills the rest later.
      const meta = userFieldMeta(id, quickAddFields(input));
      void save(
        `${id}:insert`,
        () =>
          sequence(
            () => db().from("rigs").upsert(row, { onConflict: "id", ignoreDuplicates: true }),
            () => db().from("rig_field_meta").upsert(meta, { onConflict: "rig_id,field" }),
          ),
        id,
      ).then((saved) => {
        // Research starts once the row exists. If this never happens (no
        // signal), the card offers Retry after a minute.
        if (saved) void research(id);
      });
      reveal(id, "ungrouped");
    },
    [rigs, list.id, save, editRig, say, reveal, research],
  );

  return (
    <>
      <header className="flex items-start justify-between gap-3">
        <h1 className="pt-1.5 text-2xl font-semibold tracking-tight">{list.name}</h1>
        <Link
          href={`/settings?list=${encodeURIComponent(list.id)}`}
          className="flex h-11 shrink-0 items-center rounded-xl border border-line bg-surface px-3 text-base"
        >
          Settings
        </Link>
      </header>

      <ul
        aria-label="Summary"
        className="flex flex-wrap gap-x-4 gap-y-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm"
      >
        <Stat label="rigs" value={summary.total} />
        <Stat label="active" value={summary.active} />
        {summary.lowestActivePrice !== null ? (
          <Stat label="lowest" value={formatShortMoney(summary.lowestActivePrice)} />
        ) : null}
        {summary.perGroup.map((g) => (
          <Stat key={g.groupId} label={g.name} value={g.count} />
        ))}
        <Stat label="favorites" value={summary.favorites} />
      </ul>

      <LoanControls
        terms={loan}
        isCustom={!!loanSync.prefs}
        unavailable={loanSync.prefs === undefined}
        onChange={writeLoan}
        onReset={resetLoan}
      />
      <NotSavedChip failed={failed} prefix={loanKey} label="Loan numbers not saved" />

      {criteria.length === 0 ? (
        <Link
          href={`/settings?list=${encodeURIComponent(list.id)}#matters`}
          className="block rounded-xl border border-dashed border-accent bg-surface p-4 text-base"
        >
          <span className="font-medium">Tell the AI what matters to you:</span>{" "}
          <span className="text-muted">who&apos;s living in it, must-haves, deal-breakers.</span>{" "}
          <span className="text-accent">Set it up →</span>
        </Link>
      ) : null}

      {sections.map((section) => {
        const expanded = isOpen(section.key);
        if (section.kind === "closed" && section.rigs.length === 0) return null;
        if (section.kind === "ungrouped" && section.rigs.length === 0 && groups.length > 0) return null;
        return (
          <section key={section.key} aria-labelledby={`h-${section.key}`} className="flex flex-col gap-3">
            <h2 id={`h-${section.key}`} className="text-base">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(section.key, !expanded)}
                className="flex min-h-11 w-full items-center gap-2 text-left font-semibold"
              >
                <span aria-hidden="true" className={`text-muted transition-transform ${expanded ? "rotate-90" : ""}`}>
                  ›
                </span>
                <span className="min-w-0 flex-1">{section.title}</span>
                <span className="text-sm font-normal text-muted">{section.rigs.length}</span>
              </button>
            </h2>
            {expanded ? (
              section.rigs.length ? (
                section.rigs.map((rig) => (
                  <RigCard
                    key={rig.id}
                    rig={rig}
                    flash={flash === rig.id}
                    groups={groups}
                    groupId={rigGroups[rig.id] ?? null}
                    criteria={criteria}
                    rigCriteria={rigCriteria}
                    details={details}
                    fieldMeta={fieldMeta}
                    now={now}
                    notes={notes}
                    members={members}
                    me={me}
                    loan={loan}
                    failed={failed}
                    actions={actions}
                  />
                ))
              ) : (
                <p className="px-1 text-sm text-muted">
                  {section.kind === "group"
                    ? "Nothing here yet. File a rig here with the group menu on its card."
                    : "No rigs yet. Tap + to add one."}
                </p>
              )
            ) : null}
          </section>
        );
      })}

      {toast ? (
        <p
          role="status"
          className="fixed inset-x-4 z-20 mx-auto max-w-md rounded-xl bg-foreground px-4 py-3 text-base text-background shadow-lg"
          style={{ bottom: "calc(max(1rem, env(safe-area-inset-bottom)) + 4.5rem)" }}
        >
          {toast}
        </p>
      ) : null}

      <QuickAdd onAdd={addRig} />
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <li className="flex items-baseline gap-1">
      <span className="font-semibold tabular-nums">{value}</span>
      <span className="text-muted">{label}</span>
    </li>
  );
}
