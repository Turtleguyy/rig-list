"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { createFlagStore, parseFlags } from "@/lib/flag-store";

const store = createFlagStore(() => (typeof window === "undefined" ? null : window.localStorage));

function subscribe(onChange: () => void) {
  const unsubscribe = store.subscribe(onChange);
  const onStorage = (e: StorageEvent) => store.externalChange(e.key);
  window.addEventListener("storage", onStorage);
  return () => {
    unsubscribe();
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * A small map of booleans remembered in localStorage (e.g. which sections are
 * open). The server render and first paint use the defaults; stored values
 * apply right after hydration. Works without storage, just unremembered.
 */
export function useStoredFlags(key: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => store.read(key),
    () => null,
  );
  const flags = useMemo(() => parseFlags(raw), [raw]);
  const setFlag = useCallback((name: string, value: boolean) => store.setFlag(key, name, value), [key]);
  return { flags, setFlag };
}
