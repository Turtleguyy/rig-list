// When fresh server data arrives for a list that's already on screen, take it,
// except for rigs with a save still pending or failed: those keep their local
// copy (including a rig whose insert hasn't landed and isn't on the server
// yet), so an unsaved change and its "Not saved · Retry" chip never vanish.
import type { Rig, RigCriterion, RigGroupMap, RigNote } from "./rig-types";

export type RigState = {
  rigs: Rig[];
  rigGroups: RigGroupMap;
  rigCriteria: RigCriterion[];
  notes: RigNote[];
};

export function mergeFresh(local: RigState, fresh: RigState, busy: ReadonlySet<string>): RigState {
  if (busy.size === 0) return fresh;
  const localById = new Map(local.rigs.map((r) => [r.id, r]));
  const freshIds = new Set(fresh.rigs.map((r) => r.id));

  const rigs = [
    ...fresh.rigs.map((r) => (busy.has(r.id) ? (localById.get(r.id) ?? r) : r)),
    ...local.rigs.filter((r) => busy.has(r.id) && !freshIds.has(r.id)),
  ];

  const rigGroups: RigGroupMap = {};
  for (const [rigId, groupId] of Object.entries(fresh.rigGroups)) if (!busy.has(rigId)) rigGroups[rigId] = groupId;
  for (const [rigId, groupId] of Object.entries(local.rigGroups)) if (busy.has(rigId)) rigGroups[rigId] = groupId;

  const keep = <T extends { rig_id: string }>(freshRows: T[], localRows: T[]) => [
    ...freshRows.filter((row) => !busy.has(row.rig_id)),
    ...localRows.filter((row) => busy.has(row.rig_id)),
  ];

  return {
    rigs,
    rigGroups,
    rigCriteria: keep(fresh.rigCriteria, local.rigCriteria),
    notes: keep(fresh.notes, local.notes),
  };
}
