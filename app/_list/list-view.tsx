"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useOffline } from "next/offline";
import { db } from "@/lib/supabase/client";
import type { ListData } from "@/lib/list-data";
import type { CriterionResult, FieldMeta, Highlight, Rig, RigCriterion, RigDetail, RigNote, Status } from "@/lib/rig-types";
import { TripControls, TripMembership } from "./trip-controls";
import { buildSections, orderGroups, summarize } from "@/lib/sections";
import { extractYear, findDuplicate, rigTitle } from "@/lib/rig-name";
import { newId } from "@/lib/uuid";
import { NotSavedChip, expectRow, sequence, useSaves } from "@/app/_ui/saves";
import { settle, type Outcome } from "@/lib/save-queue";
import { busyIds } from "@/lib/save-store";
import { mergeFresh } from "@/lib/merge-fresh";
import { saveDetailLine } from "@/lib/detail-save";
import { confirmCriterionWrite, confirmFieldWrites } from "@/lib/confirm";
import { createPendingEdits } from "@/lib/pending-edits";
import { editWrites, quickAddFields, userFieldMeta, type RigPatch } from "@/lib/rig-edit";
import { useStoredFlags } from "@/app/_ui/use-stored-flags";
import { RigCard, type RigActions } from "./rig-card";
import { QuickAdd, type QuickAddInput } from "./quick-add";
import { LoanSheet, LoanSummary } from "./loan-controls";
import type { LoanTerms } from "@/lib/loan";
import { acknowledge, localChange, mergeFreshPrefs, type LoanSync } from "@/lib/loan-sync";
import { startResearch } from "@/lib/research-client";
import { awaitingResearch } from "@/lib/research-status";
import { keepNewerProgress } from "@/lib/research/progress";
import { matches, queryWords, searchText } from "@/lib/search";
import { SearchBar } from "./search-bar";
import { serverNow, syncServerClock } from "@/lib/server-clock";
import { removePhoto } from "./actions";
import type { Measurement, MeasurementDraft, ParsedRow } from "@/lib/measurements";
import { outbox } from "@/lib/offline/outbox-store";
import {
  applyQueued,
  itemRigId,
  mergeMeasureRows,
  outboxKey,
  type NewOutboxItem,
  type OutboxItem,
} from "@/lib/offline/outbox";
import { saveSnapshot } from "@/lib/offline/snapshot";
import { OfflineBanner } from "./offline-banner";
import { RecheckBanner } from "./recheck-banner";
import { ListHero } from "./list-hero";
import { capture } from "@/lib/analytics";
import { startRecheck } from "@/lib/recheck-client";
import { recheckView } from "@/lib/recheck/rules";
import { MAX_SKIPPED_READS, mayPredateWrite } from "@/lib/stale-read";
import { LIST_FILTER, LIVE_TABLES, concernsList, pairKey, progressOnly, type Change, type OnScreen } from "@/lib/live";

/** Outbox items being sent right now ("key@seq"), so a flush never sends one twice at once. */
const sending = new Set<string>();
/** Drafts being read right now. */
const parsing = new Set<string>();
/**
 * Removed on this phone this session. A refresh that read the list before
 * the delete landed (or while it's failing) must not bring them back, and
 * the outbox must not send them again.
 */
const deletingRigs = new Set<string>();
const deletedMeasurements = new Set<string>();
const discardedDrafts = new Set<string>();
const NO_ITEMS: OutboxItem[] = [];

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

/**
 * Pin and dismiss changes not yet saved, for the life of the tab like the
 * save store: a list view built from fresh data lays them back over it.
 */
const highlightEdits = new Map<string, Partial<Pick<Highlight, "pinned" | "dismissed">>>();

function withHighlightEdits(rows: Highlight[]): Highlight[] {
  if (highlightEdits.size === 0) return rows;
  return rows.map((h) => (highlightEdits.has(h.id) ? { ...h, ...highlightEdits.get(h.id) } : h));
}

/** How long a saved note must stay unchanged before the AI reads it. */
const HIGHLIGHTS_AFTER_MS = 4000;
const highlightTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Your note on a rig just saved: pull its highlights once it stops changing
 * (another save within the wait starts it over). Best-effort: a lost request
 * just means the next save tries again.
 */
function scheduleHighlights(rigId: string) {
  clearTimeout(highlightTimers.get(rigId));
  highlightTimers.set(
    rigId,
    setTimeout(() => {
      highlightTimers.delete(rigId);
      void fetch("/api/highlights", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rigId }),
      }).catch(() => {});
    }, HIGHLIGHTS_AFTER_MS),
  );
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

/**
 * The list screen. `mode` "saved" = drawn from the copy kept on this phone
 * (no signal at launch, see app/offline): read-only except Measure, your
 * notes and quick add, which queue in the outbox until there's signal.
 */
export function ListView({
  data,
  me,
  mode = "live",
  savedAt,
}: {
  data: ListData;
  me: string;
  mode?: "live" | "saved";
  /** When the saved copy was made (mode "saved"). */
  savedAt?: number;
}) {
  const { list, criteria, members } = data;
  const router = useRouter();
  const live = mode === "live";
  const networkOffline = useOffline();
  const offline = !live || networkOffline;
  const offlineRef = useRef(offline);
  useEffect(() => {
    offlineRef.current = offline;
  }, [offline]);
  const groups = useMemo(() => orderGroups(data.groups), [data.groups]);
  // What's queued on this phone shows right away (it's already in memory
  // when you come back to the list; after a restart, once storage is read).
  const [queuedStart] = useState(() => applyQueued(data, outbox.items(), me, data.list.id));
  const [rigs, setRigs] = useState(() => withStartFailures(pendingEdits.apply(queuedStart.rigs)));
  const [rigGroups, setRigGroups] = useState(data.rigGroups);
  const [rigCriteria, setRigCriteria] = useState(data.rigCriteria);
  const [notes, setNotes] = useState(queuedStart.notes);
  const [measurements, setMeasurements] = useState<Measurement[]>(queuedStart.measurements);
  const [drafts, setDrafts] = useState<MeasurementDraft[]>(queuedStart.drafts);
  const [highlights, setHighlights] = useState(() => withHighlightEdits(data.highlights));
  const queuedItems = useSyncExternalStore(outbox.subscribe, outbox.items, () => NO_ITEMS);
  const myQueue = useMemo(
    () => queuedItems.filter((i) => i.userId === me && i.listId === list.id),
    [queuedItems, me, list.id],
  );
  const queuedRigIds = useMemo(
    () => new Set(myQueue.flatMap((i) => (i.kind === "rig" ? [i.row.id] : []))),
    [myQueue],
  );
  const [details, setDetails] = useState(data.details);
  const [fieldMeta, setFieldMeta] = useState(data.fieldMeta);
  // Your loan numbers. The save store is app-wide, so the key names the list:
  // a failure on one list never shows on, or gets cleared by, another.
  const loanKey = `loan:${list.id}`;
  const memoryKey = `${me}:${list.id}`;
  const { failed, snapshot, save, enqueue, discard, lastWriteAt } = useSaves();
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
  // A read that may have started before our last save finished is skipped
  // and read again (lib/stale-read.ts): merged, it could undo that save on
  // screen, or drop a rig just added.
  // At most twice in a row, so a wrong clock or nonstop editing can't hold
  // off the other person's changes.
  const [reread, setReread] = useState(0);
  const [skipped, setSkipped] = useState(0);
  if (loaded !== data) {
    setLoaded(data);
    if (live && skipped < MAX_SKIPPED_READS && mayPredateWrite(data.readStartedAt, lastWriteAt())) {
      setSkipped((n) => n + 1);
      setReread((n) => n + 1);
    } else {
      setSkipped(0);
      const merged = mergeFresh(
        { rigs, rigGroups, rigCriteria, details, fieldMeta, notes },
        data,
        busyIds(snapshot),
        { edits: pendingEdits.get, saving: (key) => !!(snapshot.pending[key] || snapshot.failed[key]), me },
      );
      const items = outbox.items();
      const measured = mergeMeasureRows(data, { measurements, drafts }, items, me, list.id);
      const queued = applyQueued({ ...merged, ...measured }, items, me, list.id);
      queued.measurements = queued.measurements.filter((m) => !deletedMeasurements.has(m.id));
      queued.drafts = queued.drafts.filter((d) => !discardedDrafts.has(d.id));
      setRigs(keepNewerProgress(withStartFailures(queued.rigs), rigs));
      setRigGroups(merged.rigGroups);
      setRigCriteria(merged.rigCriteria);
      setDetails(merged.details);
      setFieldMeta(merged.fieldMeta);
      setNotes(queued.notes);
      setMeasurements(queued.measurements);
      setDrafts(queued.drafts);
      setHighlights(withHighlightEdits(data.highlights));
      setLoanSync(mergeFreshPrefs(loanSync, data.prefs, loanBusy));
    }
  }
  const { flags: open, setFlag: setOpen } = useStoredFlags(`rig-list:sections:${list.id}`);
  const [toast, setToast] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const trips = useMemo(() => data.trips ?? [], [data.trips]);
  const tripRigs = useMemo(() => data.tripRigs ?? [], [data.tripRigs]);
  const sections = useMemo(() => buildSections(rigs, groups, rigGroups, trips, tripRigs), [rigs, groups, rigGroups, trips, tripRigs]);
  const myDrafts = useMemo(() => drafts.filter((d) => d.author_id === me), [drafts, me]);
  const summary = useMemo(() => summarize(rigs, groups, rigGroups), [rigs, groups, rigGroups]);
  const [loanOpen, setLoanOpen] = useState(false);
  const isOpen = useCallback((key: string) => open[key] ?? key !== "closed", [open]);

  // Quick search: filters every section (Passed & sold too) as you type.
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const searchWords = useMemo(() => queryWords(query), [query]);
  const searching = searchWords.length > 0;
  const searchIndex = useMemo(() => {
    if (!searching) return null;
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const extra = new Map<string, string[]>();
    const add = (rigId: string, text: string) => extra.set(rigId, [...(extra.get(rigId) ?? []), text]);
    for (const m of tripRigs) { const trip = trips.find((t) => t.id === m.trip_id); if (trip) add(m.rig_id, trip.name); }
    for (const n of notes) add(n.rig_id, n.body);
    for (const h of highlights) if (!h.dismissed) add(h.rig_id, h.text);
    return new Map(rigs.map((r) => [r.id, searchText(r, [groupName.get(rigGroups[r.id] ?? ""), ...(extra.get(r.id) ?? [])])]));
  }, [searching, rigs, groups, rigGroups, notes, highlights, trips, tripRigs]);
  const shownSections = useMemo(
    () =>
      searchIndex
        ? sections.map((s) => ({ ...s, rigs: s.rigs.filter((r) => matches(searchIndex.get(r.id) ?? "", searchWords)) }))
        : sections,
    [sections, searchIndex, searchWords],
  );
  const matched = searchIndex ? new Set(shownSections.flatMap((s) => s.rigs.map((r) => r.id))).size : 0;
  const focusSearch = useCallback(() => {
    const input = searchInput.current;
    if (!input) return;
    input.focus(); // in the tap itself, so a phone opens its keyboard
    input.scrollIntoView({ block: "start", behavior: "smooth" });
  }, []);
  // "/" jumps to search (keyboards), unless you're typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      focusSearch();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [focusSearch]);

  const say = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Live updates: research results and the other person's edits arrive
  // through realtime (RLS limits the feed to your lists; lib/live.ts picks
  // what concerns this one) and re-read the list, which merges them in
  // without losing anything of yours that's unsaved. Phones drop sockets
  // when locked, so a reconnect and coming back to the app re-read it too,
  // and a slow poll runs while anything is researching.
  const rigsRef = useRef(rigs);
  const rigCriteriaRef = useRef(rigCriteria);
  const screenRef = useRef<OnScreen | null>(null);
  useEffect(() => {
    rigsRef.current = rigs;
    rigCriteriaRef.current = rigCriteria;
    screenRef.current = {
      listId: list.id,
      memberIds: new Set(members.map((m) => m.user_id)),
      rigs: new Map(rigs.map((r) => [r.id, r])),
      rigGroups,
      rigCriteria: new Map(rigCriteria.map((rc) => [pairKey(rc.rig_id, rc.criterion_id), rc])),
      fieldMeta: new Map(fieldMeta.map((m) => [pairKey(m.rig_id, m.field), m])),
      notes: new Map(notes.map((n) => [pairKey(n.rig_id, n.author_id), n])),
      details: new Map(details.map((d) => [d.id, d])),
      measurements: new Map(measurements.map((m) => [m.id, m])),
      highlights: new Map(highlights.map((h) => [h.id, h])),
      prefsVersion: loanSync.since,
      rowIds: new Set([
        ...groups.map((g) => g.id),
        ...trips.map((t) => t.id),
        ...tripRigs.map((m) => m.id),
        ...criteria.map((c) => c.id),
        ...details.map((d) => d.id),
        ...notes.map((n) => n.id),
        ...measurements.map((m) => m.id),
        ...highlights.map((h) => h.id),
      ]),
    };
  }, [rigs, rigCriteria, rigGroups, fieldMeta, list.id, members, groups, criteria, details, notes, measurements, highlights, loanSync.since, trips, tripRigs]);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const firstAsked = useRef(0);
  const refresh = useCallback(() => {
    // A burst of changes (research writes many rows) is one re-read, but a
    // steady stream can't hold it off for more than two seconds.
    const now = Date.now();
    if (!firstAsked.current) firstAsked.current = now;
    clearTimeout(refreshTimer.current);
    const wait = Math.max(0, Math.min(400, firstAsked.current + 2000 - now));
    refreshTimer.current = setTimeout(() => {
      firstAsked.current = 0;
      router.refresh();
    }, wait);
  }, [router]);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  useEffect(() => {
    if (reread) refresh();
  }, [reread, refresh]);

  // Shown before: the view was kept while another page was open (Settings,
  // then Back), with its live updates off. Changes made meanwhile (a criterion
  // edited, so answers need a re-check) weren't heard: re-read on rejoining.
  const shownBefore = useRef(false);
  useEffect(() => {
    if (!live) return;
    const supabase = db();
    let stopped = false;
    const reshown = shownBefore.current;
    shownBefore.current = true;
    // One channel per table (all on one socket): if one table can't be
    // joined, the others still bring their changes.
    const channels = LIVE_TABLES.map((table) =>
      supabase.channel(`list:${list.id}:${table}`).on("postgres_changes", { event: "*", schema: "public", table, filter: LIST_FILTER[table]?.(list.id) }, (payload) => {
        const change: Change = {
          table,
          eventType: payload.eventType,
          new: (payload.new ?? {}) as Record<string, unknown>,
          old: (payload.old ?? {}) as Record<string, unknown>,
        };
        if (!screenRef.current) return;
        if (progressOnly(change, screenRef.current)) {
          const { id, research_progress } = change.new;
          setRigs((prev) => prev.map((r) => (r.id === id ? { ...r, research_progress } : r)));
        } else if (concernsList(change, screenRef.current)) refresh();
      }),
    );
    // The socket must carry the user's token before joining: without it the
    // join runs as anon, which can't read anything. On first load the
    // session is still being read when this runs, so wait for it.
    void supabase.realtime
      .setAuth()
      .catch(() => {}) // no token: coming back to the app still re-reads
      .then(() => {
        if (stopped) return;
        for (const channel of channels) {
          let joinedBefore = false;
          channel.subscribe((status, err) => {
            if (status === "CHANNEL_ERROR") console.warn(`Live updates (${channel.topic}):`, err?.message ?? status);
            if (status !== "SUBSCRIBED") return;
            // Rejoined after the socket dropped, or after the view was away:
            // changes made meanwhile were missed. (refresh() runs once for many.)
            if (joinedBefore || reshown) refresh();
            joinedBefore = true;
          });
        }
      });
    return () => {
      stopped = true;
      for (const channel of channels) void supabase.removeChannel(channel);
    };
  }, [list.id, refresh, live]);

  // Back to the app after a while (phone unlocked, app switched back): re-read.
  useEffect(() => {
    if (!live) return;
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      // Offline, nothing to re-read: signal coming back re-reads instead.
      else if (hiddenAt && Date.now() - hiddenAt > 15_000 && !offlineRef.current) refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [live, refresh]);

  // The card's research state depends on the clock (time-outs, a rig whose
  // research never started), so it re-renders every so often while waiting.
  // Times are on the server's clock (lib/server-clock.ts).
  // The first render uses the server's read time, as the server's HTML did.
  const [now, setNow] = useState(data.readAt);
  // Research or a re-check on its way: keep the clock and the slow poll going.
  const researching = rigs.some((r) => awaitingResearch(r, now) || recheckView(r, now).kind === "busy");
  useEffect(() => {
    void syncServerClock().then(() => setNow(serverNow()));
  }, []);
  useEffect(() => {
    if (!researching) return;
    const tick = setInterval(() => setNow(serverNow()), 15_000);
    return () => clearInterval(tick);
  }, [researching]);

  useEffect(() => {
    if (!researching || offline) return;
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
  }, [researching, refresh, offline]);

  /** Opens the rig's section, scrolls to its card and highlights it briefly. */
  const reveal = useCallback(
    (rigId: string, sectionKey?: string) => {
      // A rig added this instant isn't in `sections` yet: the caller says where it goes.
      const key = sectionKey ?? sections.find((s) => s.rigs.some((r) => r.id === rigId))?.key;
      if (key && !isOpen(key)) setOpen(key, true);
      setQuery(""); // a search could be hiding it
      setFlash(rigId);
      setTimeout(() => setFlash((f) => (f === rigId ? null : f)), 2000);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document.getElementById(key?.startsWith("trip:") ? `rig-${rigId}-${key}` : `rig-${rigId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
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
        research_progress: null,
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
   * Re-checks rigs against the criteria (one, or all that need it). The
   * cards show it at once; realtime brings each rig's answers as it lands.
   */
  const recheck = useCallback(
    async (rigIds: string[]) => {
      if (!rigIds.length) return;
      const at = new Date(serverNow()).toISOString();
      const ids = new Set(rigIds);
      setRigs((prev) =>
        prev.map((r) => (ids.has(r.id) ? { ...r, recheck_status: "running", recheck_error: null, recheck_started_at: at } : r)),
      );
      const outcome = await startRecheck(rigIds);
      if (outcome.ok) {
        if (outcome.overBudget) say(`Re-checking ${outcome.claimed}. The other ${outcome.overBudget} wait for tomorrow (daily limit).`);
        // Some weren't started (over budget, being researched, gone): they go
        // back to what the server says.
        if (outcome.claimedIds.length < rigIds.length) refresh();
        return;
      }
      if (outcome.status === 409) return refresh(); // already being checked (by someone else): show theirs
      setRigs((prev) =>
        prev.map((r) =>
          ids.has(r.id) && r.recheck_started_at === at ? { ...r, recheck_status: "failed", recheck_error: outcome.error } : r,
        ),
      );
    },
    [say, refresh],
  );

  const snapshotRef = useRef(snapshot);
  const researchRef = useRef(research);
  const draftsRef = useRef(drafts);
  useEffect(() => {
    snapshotRef.current = snapshot;
    researchRef.current = research;
    draftsRef.current = drafts;
  });

  /** Reads a dictation on the server. No signal: it stays pending, to be read later. */
  const parseDraft = useCallback(async (draftId: string) => {
    if (parsing.has(draftId) || discardedDrafts.has(draftId)) return;
    parsing.add(draftId);
    try {
      const res = await fetch("/api/measure/parse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draftId }),
      });
      const body = (await res.json().catch(() => null)) as { status?: string; rows?: ParsedRow[]; error?: string } | null;
      const status = body?.status;
      if (status === "parsed" || status === "failed") {
        setDrafts((prev) =>
          prev.map((d) =>
            d.id !== draftId
              ? d
              : status === "parsed"
                ? { ...d, status, parsed: { rows: body?.rows ?? [] } }
                : { ...d, status, parsed: { error: body?.error ?? "Couldn't read it." } },
          ),
        );
      }
    } catch {
      // no signal: read it when the connection comes back
    } finally {
      parsing.delete(draftId);
    }
  }, []);

  /**
   * Sends everything queued on this phone, oldest first, each through its
   * rig's save queue (so a rig's insert lands before its note or
   * measurements). An item leaves the outbox only once the server has it; a
   * failure shows "Not saved · Retry" and the item stays queued (and stored).
   */
  const flush = useCallback(() => {
    if (!live || offlineRef.current) return;
    for (const item of outbox.items()) {
      if (item.userId !== me) continue;
      const tag = `${item.key}@${item.seq}`;
      const rigId = itemRigId(item);
      if (sending.has(tag) || deletingRigs.has(rigId)) continue;
      sending.add(tag);
      let key: string;
      let write: () => PromiseLike<Outcome>;
      let after: (() => void) | undefined;
      if (item.kind === "rig") {
        key = `${rigId}:insert`;
        write = () =>
          sequence(
            () => db().from("rigs").upsert(item.row, { onConflict: "id", ignoreDuplicates: true }),
            () => db().from("rig_field_meta").upsert(item.meta, { onConflict: "rig_id,field" }),
          );
        // If this never happens (no signal), the card offers Retry after a minute.
        after = () => void researchRef.current(rigId);
      } else if (item.kind === "note") {
        key = `${rigId}:note`;
        write = () =>
          item.body
            ? db()
                .from("rig_notes")
                .upsert({ rig_id: rigId, author_id: me, body: item.body }, { onConflict: "rig_id,author_id" })
            : db().from("rig_notes").delete().eq("rig_id", rigId).eq("author_id", me);
        // A cleared note takes its highlights with it (cascade); a written one
        // gets them pulled once it stops changing.
        if (item.body) {
          after = () => {
            scheduleHighlights(rigId);
            void capture("note_saved", me, { list_id: list.id });
          };
        }
      } else if (item.kind === "draft") {
        const d = item.draft;
        key = `${rigId}:draft:${d.id}`;
        write = () =>
          db()
            .from("measurement_drafts")
            .upsert({ id: d.id, rig_id: d.rig_id, raw_text: d.raw_text, status: "pending" }, { onConflict: "id", ignoreDuplicates: true });
        after = () => void parseDraft(d.id);
      } else {
        key = `${rigId}:measure:${item.key}`;
        const rows = item.rows.map((m) => ({
          id: m.id,
          rig_id: m.rig_id,
          area: m.area,
          dimension: m.dimension,
          value_in: m.value_in,
          note: m.note,
          source: m.source,
          origin: m.origin,
          verified: m.verified,
          taken_at: m.taken_at,
        }));
        write = () =>
          sequence(
            ...(rows.length
              ? [() => db().from("rig_measurements").upsert(rows, { onConflict: "id", ignoreDuplicates: true })]
              : []),
            ...(item.draftIds.length
              ? [() => db().from("measurement_drafts").update({ status: "saved" }).in("id", item.draftIds)]
              : []),
          );
      }
      void save(
        key,
        async () => {
          const outcome = await write();
          if (!outcome.error) {
            await outbox.remove(item.key, item.seq);
            // Here, not after save() resolves: a save that lands through the
            // Retry chip runs this too.
            after?.();
          }
          return outcome;
        },
        rigId,
      ).finally(() => sending.delete(tag));
    }
    // Dictations on the server that never got read (signal dropped in between).
    const queuedDrafts = new Set(outbox.items().flatMap((i) => (i.kind === "draft" ? [i.draft.id] : [])));
    for (const d of draftsRef.current) {
      if (d.author_id === me && d.status === "pending" && !queuedDrafts.has(d.id)) void parseDraft(d.id);
    }
  }, [live, me, save, parseDraft, list.id]);

  /** On this phone first (it survives a force-quit), then sent if there's signal. */
  const queue = useCallback(
    async (item: NewOutboxItem) => {
      await outbox.put(item);
      flush();
    },
    [flush],
  );

  // After a restart, what's stored comes back on screen, then goes out.
  useEffect(() => {
    let stopped = false;
    void outbox.ready().then(() => {
      if (stopped) return;
      const items = outbox.items();
      setRigs((prev) => applyQueued({ rigs: prev, notes: [], measurements: [], drafts: [] }, items, me, list.id).rigs);
      setNotes((prev) => applyQueued({ rigs: [], notes: prev, measurements: [], drafts: [] }, items, me, list.id).notes);
      setMeasurements((prev) => applyQueued({ rigs: [], notes: [], measurements: prev, drafts: [] }, items, me, list.id).measurements);
      setDrafts((prev) => applyQueued({ rigs: [], notes: [], measurements: [], drafts: prev }, items, me, list.id).drafts);
      flush();
    });
    return () => {
      stopped = true;
    };
  }, [flush, me, list.id]);

  // Signal is back: send what waited, and re-read the list.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (live && wasOffline.current && !offline) {
      flush();
      refresh();
    }
    wasOffline.current = offline;
  }, [live, offline, flush, refresh]);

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
        const note: RigNote | null = trimmed
          ? {
              id: existing?.id ?? newId(),
              rig_id: rigId,
              author_id: me,
              body: trimmed,
              updated_at: new Date().toISOString(),
            }
          : null;
        setNotes((prev) => [...prev.filter((n) => n !== existing), ...(note ? [note] : [])]);
        // On this phone first, so a note typed with no signal survives a force-quit.
        void queue({ kind: "note", key: outboxKey.note(rigId), rigId, body: trimmed, note, userId: me, listId: list.id });
      },

      dictate(rigId: string, text: string) {
        const draft: MeasurementDraft = {
          id: newId(),
          rig_id: rigId,
          author_id: me,
          raw_text: text,
          status: "pending",
          parsed: null,
          created_at: new Date().toISOString(),
        };
        setDrafts((prev) => [...prev, draft]);
        void queue({ kind: "draft", key: outboxKey.draft(draft.id), draft, userId: me, listId: list.id });
      },

      confirmMeasurements(rigId: string, rows: ParsedRow[], draftIds: string[]) {
        const at = new Date().toISOString();
        const full: Measurement[] = rows.map((r) => ({
          id: newId(),
          rig_id: rigId,
          ...r,
          source: "tape",
          origin: "user",
          verified: true,
          taken_by: me,
          taken_at: at,
          created_at: at,
        }));
        setMeasurements((prev) => [...prev, ...full]);
        setDrafts((prev) => prev.filter((d) => !draftIds.includes(d.id)));
        say(`Saved ${full.length} measurement${full.length === 1 ? "" : "s"}${offlineRef.current ? " on this phone" : ""}.`);
        void queue({
          kind: "measurements",
          key: outboxKey.measurements(newId()),
          rigId,
          rows: full,
          draftIds,
          userId: me,
          listId: list.id,
        });
      },

      retryParse(draftId: string) {
        setDrafts((prev) => prev.map((d) => (d.id === draftId ? { ...d, status: "pending", parsed: null } : d)));
        void parseDraft(draftId);
      },

      discardDraft(draft: MeasurementDraft) {
        discardedDrafts.add(draft.id);
        setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
        const insertKey = `${draft.rig_id}:draft:${draft.id}`;
        const queued = outbox.items().find((i) => i.key === outboxKey.draft(draft.id));
        // Tried before (sending now, or failed: its request may still have
        // landed), or already on the server: it needs a delete there too.
        const tried =
          !queued ||
          [...sending].some((t) => t.startsWith(`${queued.key}@`)) ||
          !!(snapshotRef.current.pending[insertKey] || snapshotRef.current.failed[insertKey]);
        if (queued) void outbox.remove(queued.key, queued.seq);
        discard(insertKey); // no Retry for its insert any more
        if (!tried) return; // never left the phone: forgetting it is enough
        // In the rig's queue, so it runs after an insert still in flight.
        void save(
          `${draft.rig_id}:draft-del:${draft.id}`,
          () => db().from("measurement_drafts").delete().eq("id", draft.id),
          draft.rig_id,
        );
      },

      deleteMeasurement(m: Measurement) {
        deletedMeasurements.add(m.id);
        setMeasurements((prev) => prev.filter((x) => x.id !== m.id));
        // Queued in the rig's order: after an insert still in flight.
        void save(`${m.rig_id}:measure-del:${m.id}`, () => db().from("rig_measurements").delete().eq("id", m.id), m.rig_id);
        // Still queued in a batch: send the batch without it. (Kept even if
        // empty: it also marks its drafts saved.)
        const batch = outbox.items().find((i) => i.kind === "measurements" && i.rows.some((r) => r.id === m.id));
        if (batch?.kind === "measurements") {
          void queue({ ...batch, rows: batch.rows.filter((r) => r.id !== m.id) } as NewOutboxItem);
        }
      },

      updateRig: editRig,

      research(rigId: string) {
        void research(rigId);
      },

      recheck(rigId: string) {
        void recheck([rigId]);
      },

      setHighlight(h: Highlight, patch: Partial<Pick<Highlight, "pinned" | "dismissed">>) {
        highlightEdits.set(h.id, { ...highlightEdits.get(h.id), ...patch });
        setHighlights((prev) => prev.map((x) => (x.id === h.id ? { ...x, ...patch } : x)));
        void save(
          `${h.rig_id}:highlight:${h.id}`,
          async () => {
            const all = highlightEdits.get(h.id) ?? patch;
            const outcome = await expectRow(db().from("rig_highlights").update(all).eq("id", h.id).select("id"));
            // Saved, unless a newer change came in meanwhile (it saves itself).
            if (!outcome.error && highlightEdits.get(h.id) === all) highlightEdits.delete(h.id);
            return outcome;
          },
          h.rig_id,
        );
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
        // Nothing queued for it goes out meanwhile (an insert sent after the
        // delete would bring it back).
        deletingRigs.add(rigId);
        const { error } = await enqueue(rigId, () =>
          // No row to delete (its insert never landed) is fine: it's gone either way.
          settle(() => db().from("rigs").delete().eq("id", rigId)),
        );
        if (error) {
          deletingRigs.delete(rigId);
          return error.message;
        }
        // Gone: so is everything queued for it (insert, note, dictations, measurements).
        for (const item of outbox.items()) if (itemRigId(item) === rigId) void outbox.remove(item.key, item.seq);
        setMeasurements((prev) => prev.filter((m) => m.rig_id !== rigId));
        setDrafts((prev) => prev.filter((d) => d.rig_id !== rigId));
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
    [save, enqueue, discard, patchRig, editRig, research, recheck, markOurs, list.id, notes, me, queue, parseDraft, say],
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

  // Keep a copy of the list on this phone, for opening it with no signal.
  // What's on screen, so your own saved changes are in it too.
  useEffect(() => {
    if (!live) return;
    const timer = setTimeout(() => {
      void saveSnapshot(me, {
        ...data,
        rigs,
        rigGroups,
        rigCriteria,
        details,
        fieldMeta,
        notes,
        measurements,
        drafts,
        highlights,
        prefs: { prefs: loanSync.prefs, version: data.prefs.version },
        readAt: serverNow(),
      });
    }, 1000);
    return () => clearTimeout(timer);
  }, [live, me, data, rigs, rigGroups, rigCriteria, details, fieldMeta, notes, measurements, drafts, highlights, loanSync.prefs]);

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
        recheck_status: null,
        recheck_error: null,
        recheck_started_at: null,
        research_started_at: null,
        research_progress: null,
        created_at: new Date(serverNow()).toISOString(), // the server sets its own; this is close
        ...row,
      };
      setRigs((prev) => [...prev, rig]);
      // What we typed is ours; research fills the rest later. Queued on this
      // phone first; research starts once the row is on the server.
      const meta = userFieldMeta(id, quickAddFields(input));
      void queue({ kind: "rig", key: outboxKey.rig(id), row, meta, rig, userId: me, listId: list.id });
      reveal(id, "ungrouped");
      void capture("rig_added", me, {
        list_id: list.id,
        has_tour: !!input.tourUrl,
        has_price: input.price !== null,
        offline: offlineRef.current,
      });
    },
    [rigs, list.id, editRig, say, reveal, queue, me],
  );

  // With no signal, the list is read-only: only Measure, your note and quick
  // add work (they queue on this phone). Controls are disabled too; this
  // catches the rest (e.g. Confirm in a sheet opened before signal dropped).
  const cardActions: RigActions = useMemo(() => {
    if (!offline) return actions;
    const message = "You're offline. That can wait until you have signal.";
    const blocked = () => say(message);
    return {
      ...actions,
      setStatus: blocked,
      setGroup: blocked,
      setCriterion: blocked,
      updateRig: blocked,
      research: blocked,
      confirmFields: blocked,
      confirmCriterion: blocked,
      saveDetail: blocked,
      removePhoto: blocked,
      deleteMeasurement: blocked,
      retryParse: blocked,
      recheck: blocked,
      setHighlight: blocked,
      deleteRig: async () => message,
    };
  }, [offline, actions, say]);

  return (
    <>
      <ListHero
        name={list.name}
        summary={summary}
        settingsHref={`/settings?list=${encodeURIComponent(list.id)}`}
        offline={offline}
        onSearch={focusSearch}
        loan={
          <LoanSummary
            terms={loan}
            unavailable={loanSync.prefs === undefined}
            offline={offline}
            onOpen={() => setLoanOpen(true)}
          />
        }
      />
      {offline ? (
        <OfflineBanner savedAt={live ? null : (savedAt ?? null)} waiting={myQueue.length} />
      ) : null}

      <LoanSheet
        open={loanOpen}
        onClose={() => setLoanOpen(false)}
        terms={loan}
        isCustom={!!loanSync.prefs}
        unavailable={loanSync.prefs === undefined}
        offline={offline}
        examplePrice={summary.lowestActivePrice}
        onChange={writeLoan}
        onReset={resetLoan}
      />
      <NotSavedChip failed={failed} prefix={loanKey} label="Loan numbers not saved" />

      {rigs.length ? (
        <SearchBar value={query} onChange={setQuery} matched={matched} total={rigs.length} inputRef={searchInput} />
      ) : null}

      {criteria.length === 0 && !offline ? (
        <Link
          href={`/settings?list=${encodeURIComponent(list.id)}#matters`}
          className="block rounded-xl border border-dashed border-accent bg-surface p-4 text-base"
        >
          <span className="font-medium">Tell the AI what matters to you:</span>{" "}
          <span className="text-muted">who&apos;s living in it, must-haves, deal-breakers.</span>{" "}
          <span className="text-accent">Set it up →</span>
        </Link>
      ) : null}

      <RecheckBanner
        rigs={rigs}
        criteria={criteria}
        rigCriteria={rigCriteria}
        details={details}
        measurements={measurements}
        now={now}
        offline={offline}
        unsaved={queuedRigIds}
        onRecheck={(ids) => void recheck(ids)}
      />

      <TripControls listId={list.id} trips={trips} offline={offline} onChange={refresh} />
      {shownSections.map((section) => {
        // While searching, every section with a match is open, and the rest hide.
        const expanded = searchIndex ? true : isOpen(section.key);
        if (searchIndex && section.rigs.length === 0) return null;
        if (section.kind === "closed" && section.rigs.length === 0) return null;
        if (section.kind === "ungrouped" && section.rigs.length === 0 && groups.length > 0) return null;
        return (
          <section key={section.key} aria-labelledby={`h-${section.key}`} className="flex flex-col gap-3">
            <h2 id={`h-${section.key}`} className="mt-2">
              {/* Same small all-caps treatment as the band's labels, with a rule out to the count. */}
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => (searchIndex ? undefined : setOpen(section.key, !expanded))}
                disabled={!!searchIndex}
                className="flex min-h-11 w-full items-center gap-2.5 px-1 text-left"
              >
                <span
                  aria-hidden="true"
                  className={`text-sm text-muted transition-transform ${expanded ? "rotate-90" : ""}`}
                >
                  ›
                </span>
                <span className="max-w-[75%] text-[0.75rem] font-semibold tracking-[0.14em] wrap-anywhere text-foreground uppercase">
                  {section.title}
                </span>
                <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-line" />
                <span className="min-w-6 shrink-0 rounded-full bg-surface px-2 py-0.5 text-center text-xs font-semibold text-muted tabular-nums">
                  {section.kind === "trip" ? `${tripRigs.filter((m) => m.trip_id === section.tripId && m.toured).length} toured · ` : ""}{section.rigs.length}
                </span>
              </button>
            </h2>
            {expanded ? (
              section.rigs.length ? (
                // Two columns on desktop; each card keeps its own height.
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start lg:gap-4">
                {section.rigs.map((rig) => (
                  <RigCard
                    key={rig.id}
                    instanceSuffix={section.kind === "trip" ? `-${section.key}` : ""}
                    tripControls={<TripMembership listId={list.id} rigId={rig.id} trips={trips} memberships={tripRigs} tripId={section.kind === "trip" ? section.tripId : undefined} offline={offline || queuedRigIds.has(rig.id)} onChange={refresh} />}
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
                    actions={cardActions}
                    measurements={measurements}
                    drafts={myDrafts}
                    offline={offline}
                    queued={queuedRigIds.has(rig.id)}
                    highlights={highlights}
                  />
                ))}
                </div>
              ) : (
                <p className="px-1 text-sm text-muted">
                  {section.kind === "group"
                    ? "Nothing here yet. File a rig here with the group menu on its card."
                    : section.kind === "trip" ? "Add rigs using Manage trips on any card." : "No rigs yet. Tap + to add one."}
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

