// Rig edits not yet confirmed saved, per rig. Edits share one save key per
// rig, and a later save under a key replaces the earlier one (its failure
// clears on the later one's success; its old retry becomes a no-op). Each
// edit only sends the fields it changed, so on its own a later edit would
// drop an earlier failed one. Instead, every edit write carries all of the
// rig's unsaved fields at their newest values: the latest save is always a
// superset, so letting it replace the earlier ones loses nothing.
import type { Rig } from "./rig-types";
import type { RigPatch } from "./rig-edit";

export function createPendingEdits() {
  const byRig = new Map<string, RigPatch>();

  return {
    /** Records `patch` and returns everything unsaved for the rig: what the write must send. */
    add(rigId: string, patch: RigPatch): RigPatch {
      const all = { ...byRig.get(rigId), ...patch };
      byRig.set(rigId, all);
      return all;
    },

    /**
     * `written` reached the server. Forgets each field still holding the
     * value written; a field edited again since keeps its newer value, which
     * the write queued behind this one carries.
     */
    saved(rigId: string, written: RigPatch) {
      const current = byRig.get(rigId);
      if (!current) return;
      const rest: Record<string, unknown> = { ...current };
      for (const [field, value] of Object.entries(written)) {
        if (Object.is(rest[field], value)) delete rest[field];
      }
      if (Object.keys(rest).length) byRig.set(rigId, rest as RigPatch);
      else byRig.delete(rigId);
    },

    /** The rig is gone: nothing left to save. */
    drop(rigId: string) {
      byRig.delete(rigId);
    },

    get(rigId: string): RigPatch | undefined {
      return byRig.get(rigId);
    },

    /** Server rows with unsaved edits laid over, for a screen built from fresh data. */
    apply(rigs: Rig[]): Rig[] {
      if (byRig.size === 0) return rigs;
      return rigs.map((r) => {
        const patch = byRig.get(r.id);
        return patch ? { ...r, ...patch } : r;
      });
    },
  };
}
