"use client";

import { useEffect, useRef, useState } from "react";
import { ListView } from "@/app/_list/list-view";
import { loadSnapshot, type OfflineSnapshot } from "@/lib/offline/snapshot";
import { outbox } from "@/lib/offline/outbox-store";
import { safeNext } from "@/lib/safe-next";
import { buttonClass } from "@/app/_ui/sheet";

/** How often to check for signal (the browser's "online" event also triggers a check). */
const CHECK_MS = 3000;
/** A check that takes longer than this counts as still offline (a dealer lot's one bar). */
const CHECK_TIMEOUT_MS = 4000;
/** Bounced back here this many times in a minute: stop going back on our own. */
const MAX_BOUNCES = 2;
const BOUNCES_KEY = "rig-list:offline-bounces";

/** True when the user is in the middle of something a reload would lose. */
function busy(): boolean {
  if (document.querySelector("dialog[open]")) return true;
  const el = document.activeElement;
  return !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "button"));
}

function recentBounces(): number[] {
  try {
    const raw = sessionStorage.getItem(BOUNCES_KEY);
    const list = raw ? (JSON.parse(raw) as number[]) : [];
    return list.filter((t) => Date.now() - t < 60_000);
  } catch {
    return [];
  }
}

function recordBounce() {
  try {
    sessionStorage.setItem(BOUNCES_KEY, JSON.stringify([...recentBounces(), Date.now()]));
  } catch {
    // storage blocked: no loop protection, the timeout still applies
  }
}

/**
 * The list kept on this phone, read-only, until there's signal again; then
 * back to the live page (unless you're typing or a sheet is open: it waits).
 */
export function SavedList() {
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null | undefined>(undefined);
  const [backOnline, setBackOnline] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    void Promise.all([loadSnapshot(), outbox.ready()]).then(([s]) => setSnapshot(s));
  }, []);

  useEffect(() => {
    const next = safeNext(new URLSearchParams(location.search).get("next"), "/");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const check = async () => {
      clearTimeout(timer);
      if (stopped || leaving.current) return;
      const ctrl = new AbortController();
      const abort = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT_MS);
      let online = false;
      try {
        // Any answer from the server means signal, even a 401 (session
        // expired): the live page then sends you to sign in.
        await fetch("/api/time", { cache: "no-store", signal: ctrl.signal });
        online = true;
      } catch {
        online = false;
      } finally {
        clearTimeout(abort);
      }
      if (stopped) return;
      if (online) {
        setBackOnline(true);
        if (recentBounces().length < MAX_BOUNCES && !busy()) {
          leaving.current = true;
          recordBounce();
          location.replace(next);
          return;
        }
      }
      timer = setTimeout(check, CHECK_MS);
    };

    const onOnline = () => void check();
    window.addEventListener("online", onOnline);
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const reloadBar = backOnline ? (
    <button
      type="button"
      onClick={() => location.replace(safeNext(new URLSearchParams(location.search).get("next"), "/"))}
      className={buttonClass("primary")}
    >
      Back online · Reload
    </button>
  ) : null;

  if (snapshot === undefined) {
    return (
      <div aria-busy="true" aria-label="Loading your saved list" className="flex flex-col gap-4">
        <div className="h-9 w-40 animate-pulse rounded-lg bg-line" />
        <div className="h-48 animate-pulse rounded-xl bg-surface" />
      </div>
    );
  }
  if (snapshot === null) {
    return (
      <div className="flex flex-col gap-3 pt-8">
        <h1 className="text-2xl font-semibold tracking-tight">You&apos;re offline</h1>
        <p className="text-muted">
          There&apos;s no saved copy of your list on this phone yet. Open the app once with signal and it keeps one
          for next time.
        </p>
        {reloadBar}
      </div>
    );
  }
  return (
    <>
      {reloadBar}
      <ListView data={snapshot.data} me={snapshot.me} mode="saved" savedAt={snapshot.savedAt} />
    </>
  );
}
