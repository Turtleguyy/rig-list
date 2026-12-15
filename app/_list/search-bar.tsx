"use client";

import type { Ref } from "react";

/**
 * Quick search, under the band. Filters the list as you type; Escape or ×
 * clears it. 16px text so iPhones don't zoom on focus.
 */
export function SearchBar({
  value,
  onChange,
  matched,
  total,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Rigs that match (meaningful only while there's a query). */
  matched: number;
  total: number;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const query = value.trim();
  return (
    <div role="search" className="flex flex-col gap-1.5">
      <div className="relative">
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="m13 13 4.5 4.5" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label="Search rigs"
          placeholder="Search rigs, places, notes…"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onChange("");
              e.currentTarget.blur();
            } else if (e.key === "Enter") {
              e.currentTarget.blur(); // puts the phone keyboard away to show the results
            }
          }}
          // Clears the compact bar when it's scrolled to.
          className="h-11 w-full scroll-mt-[calc(env(safe-area-inset-top)+3.75rem)] rounded-xl border border-line bg-surface pr-11 pl-10 text-base shadow-sm placeholder:text-muted focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {value ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onChange("")}
            className="absolute top-0 right-0 flex h-11 w-11 items-center justify-center rounded-r-xl text-lg text-muted hover:text-foreground"
          >
            ×
          </button>
        ) : null}
      </div>
      {/* Always in the page, so screen readers hear each new count. */}
      <p role="status" className="px-1 text-sm text-muted empty:hidden">
        {query ? (matched ? `${matched} of ${total} ${total === 1 ? "rig" : "rigs"}` : `No rigs match “${query}”.`) : ""}
      </p>
    </div>
  );
}
