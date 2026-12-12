// Small maps of booleans (e.g. which list sections are open), kept in memory
// and mirrored to localStorage when it works. Memory is the source of truth
// for this page: when storage is blocked or full (Safari private mode, quota),
// toggles still work, they just aren't remembered next visit.

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function parseFlags(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === "boolean")) as Record<
      string,
      boolean
    >;
  } catch {
    return {};
  }
}

export function createFlagStore(getStorage: () => StorageLike | null) {
  const memory = new Map<string, string>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  function storage(): StorageLike | null {
    try {
      return getStorage(); // merely touching window.localStorage can throw
    } catch {
      return null;
    }
  }

  /** Raw JSON for `key` (a stable string, for useSyncExternalStore). */
  function read(key: string): string | null {
    if (memory.has(key)) return memory.get(key)!;
    try {
      return storage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  function setFlag(key: string, name: string, value: boolean) {
    const raw = JSON.stringify({ ...parseFlags(read(key)), [name]: value });
    memory.set(key, raw);
    try {
      storage()?.setItem(key, raw);
    } catch {
      // Blocked or full: memory still has it, so the screen stays right.
    }
    notify();
  }

  /** Another tab changed storage: drop our copy and re-read. */
  function externalChange(key: string | null) {
    if (key === null) memory.clear();
    else memory.delete(key);
    notify();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return { read, setFlag, subscribe, externalChange };
}
