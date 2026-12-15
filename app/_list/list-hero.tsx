"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Summary } from "@/lib/sections";
import { formatShortMoney } from "@/lib/format";
import { Band } from "@/app/_ui/band";

/**
 * The top of the list: a full-width band (edge to edge on any screen, up
 * under the notch) with the list's name, Settings, and the numbers that
 * matter at a glance: lowest active price, how many are active, favorites.
 * Group counts sit below as quieter chips, so a long group name can't crowd
 * the headline numbers.
 */
export function ListHero({
  name,
  summary,
  settingsHref,
  offline,
  loan,
  onSearch,
}: {
  name: string;
  summary: Summary;
  settingsHref: string;
  offline: boolean;
  /** The loan line, at the foot of the band. */
  loan?: ReactNode;
  /** Goes to the search field (from the compact bar). */
  onSearch?: () => void;
}) {
  // Once the band has scrolled away, a thin bar with the list's name stays
  // at the top; tapping it goes back up.
  const sentinel = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setCompact(!entry.isIntersecting && entry.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
    <Band className="flex flex-col gap-5 pb-5 lg:gap-7 lg:pt-10! lg:pb-7">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5 pt-1">
          <p className="text-[0.6875rem] font-semibold tracking-[0.18em] uppercase opacity-70">Rig List</p>
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight wrap-anywhere lg:text-4xl">{name}</h1>
        </div>
        {offline ? (
          <span
            aria-disabled="true"
            className="flex h-11 shrink-0 items-center rounded-full border border-band-ink/30 px-4 text-base opacity-60"
          >
            Settings
          </span>
        ) : (
          <Link
            href={settingsHref}
            className="flex h-11 shrink-0 items-center rounded-full border border-band-ink/30 bg-band-ink/10 px-4 text-base font-medium transition-colors hover:bg-band-ink/20"
          >
            Settings
          </Link>
        )}
      </div>

      {/* Phone: figures over the group chips. Desktop: side by side. */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-12">
      <ul aria-label="Summary" className="grid grid-cols-3 divide-x divide-band-ink/20 lg:w-[32rem] lg:shrink-0">
        <Figure
          value={summary.lowestActivePrice !== null ? formatShortMoney(summary.lowestActivePrice) : "—"}
          label={summary.lowestActivePrice !== null ? "Lowest price" : "No prices yet"}
        />
        <Figure value={summary.active} extra={`of ${summary.total}`} label="Active" />
        <Figure value={summary.favorites} label={summary.favorites === 1 ? "Favorite" : "Favorites"} />
      </ul>

      {summary.perGroup.length ? (
        <ul aria-label="Active rigs by group" className="flex flex-wrap gap-2 lg:justify-end">
          {summary.perGroup.map((g) => (
            <li
              key={g.groupId}
              className="flex max-w-full items-baseline gap-1.5 rounded-full bg-band-ink/10 px-3 py-1 text-sm"
            >
              <span className="min-w-0 wrap-anywhere opacity-85">{g.name}</span>
              <span className="font-semibold tabular-nums">{g.count}</span>
            </li>
          ))}
        </ul>
      ) : null}
      </div>

      {loan}
      {/* Bottom of the band: once it's above the screen, show the compact bar. */}
      <div ref={sentinel} aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px" />
    </Band>
    <div
      aria-hidden={!compact}
      className={`fixed inset-x-0 top-0 z-20 bg-band/95 text-band-ink shadow-md backdrop-blur transition-transform duration-200 ${
        compact ? "translate-y-0" : "pointer-events-none -translate-y-full"
      }`}
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="mx-auto flex h-11 max-w-xl items-center px-[max(0.75rem,env(safe-area-inset-left))] sm:px-5 lg:max-w-6xl lg:px-8">
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label={`${name}: back to top`}
          tabIndex={compact ? 0 : -1}
          className="flex h-11 min-w-0 flex-1 items-center gap-2"
        >
          <span className="min-w-0 flex-1 truncate text-left text-base font-semibold">{name}</span>
          {summary.lowestActivePrice !== null ? (
            <span className="shrink-0 text-sm tabular-nums opacity-80">
              from {formatShortMoney(summary.lowestActivePrice)}
            </span>
          ) : null}
          <span aria-hidden="true" className="shrink-0 text-sm opacity-80">
            ↑
          </span>
        </button>
        {onSearch ? (
          <button
            type="button"
            onClick={onSearch}
            aria-label="Search rigs"
            tabIndex={compact ? 0 : -1}
            className="-mr-2 ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-band-ink/15"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="m13 13 4.5 4.5" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
    </>
  );
}

function Figure({ value, extra, label }: { value: string | number; extra?: string; label: string }) {
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-3 first:pl-0 last:pr-0">
      {/* Every part leading-none, so the labels line up across the three. */}
      <span className="flex items-baseline gap-1">
        <span className="text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums sm:text-4xl lg:text-5xl">{value}</span>
        {extra ? <span className="text-sm leading-none whitespace-nowrap tabular-nums opacity-70">{extra}</span> : null}
      </span>
      <span className="text-[0.6875rem] font-medium tracking-[0.12em] uppercase opacity-75">{label}</span>
    </li>
  );
}
