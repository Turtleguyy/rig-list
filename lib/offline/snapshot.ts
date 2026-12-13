// The last list this phone loaded, kept so the app opens with no signal and
// shows it read-only. Written by the list screen, cleared on sign-out.
import type { ListData } from "../list-data";
import { kv } from "./idb";

const KEY = "snapshot";
const VERSION = 1;

export type OfflineSnapshot = {
  v: typeof VERSION;
  /** Whose list this is: only that user's queued changes are laid over it. */
  me: string;
  /** When it was saved (epoch ms, this phone's clock). */
  savedAt: number;
  data: ListData;
};

export function saveSnapshot(me: string, data: ListData) {
  const snapshot: OfflineSnapshot = { v: VERSION, me, savedAt: Date.now(), data };
  return kv.set(KEY, snapshot);
}

export async function loadSnapshot(): Promise<OfflineSnapshot | null> {
  const s = await kv.get<OfflineSnapshot>(KEY);
  // An older shape (after an update) is ignored rather than misread.
  if (!(s && s.v === VERSION && s.data && typeof s.me === "string")) return null;
  // Copies saved before highlights existed are still good: they just have none.
  return { ...s, data: { ...s.data, highlights: s.data.highlights ?? [] } };
}

export function clearSnapshot() {
  return kv.delete(KEY);
}
