// When fresh server data arrives for a list that's already on screen, take it,
// keeping only our own unsaved changes for rigs with a save still pending or
// failed, so an unsaved change and its "Not saved · Retry" chip never vanish.
// A rig whose insert hasn't landed isn't on the server yet: it stays as is.
//
// Everything else about a busy rig comes from the server. Research writes to
// rigs while we edit them: its values, criteria answers and detail lines must
// show even if one of our saves on that rig failed and is waiting for Retry.
import type { FieldMeta, Rig, RigCriterion, RigDetail, RigGroupMap, RigNote } from "./rig-types";

export type RigState = {
  rigs: Rig[];
  rigGroups: RigGroupMap;
  rigCriteria: RigCriterion[];
  details: RigDetail[];
  fieldMeta: FieldMeta[];
  notes: RigNote[];
};

/** What's unsaved, beyond which rigs are busy. */
export type Unsaved = {
  /** A rig's edited fields not yet saved (lib/pending-edits.ts). */
  edits?: (rigId: string) => Partial<Rig> | undefined;
  /** True while a save under this key is pending or failed, e.g. `${rigId}:status`. */
  saving?: (key: string) => boolean;
  /** Our user id: the only author whose note can be unsaved here. */
  me?: string;
};

/** Rig columns behind each field meta name that isn't a column itself. */
const META_COLUMNS: Record<string, (keyof Rig)[]> = {
  photo_path: ["photo_path", "photo_source_url", "photo_url"],
};

const sameLine = (a: RigDetail, b: RigDetail) =>
  a.section.toLowerCase() === b.section.toLowerCase() && a.label.toLowerCase() === b.label.toLowerCase();

export function mergeFresh(
  local: RigState,
  fresh: RigState,
  busy: ReadonlySet<string>,
  { edits = () => undefined, saving = () => true, me }: Unsaved = {},
): RigState {
  if (busy.size === 0) return fresh;
  const freshIds = new Set(fresh.rigs.map((r) => r.id));
  // A rig not on the server yet keeps everything local.
  const unsent = (rigId: string) => busy.has(rigId) && !freshIds.has(rigId);
  const onServerBusy = (rigId: string) => busy.has(rigId) && freshIds.has(rigId);

  // Field meta: what we marked as ours (edited, confirmed, typed in quick add)
  // stays ours until the server agrees.
  const metaKey = (m: FieldMeta) => `${m.rig_id}\u0000${m.field}`;
  const freshMeta = new Map(fresh.fieldMeta.map((m) => [metaKey(m), m]));
  const oursOnlyHere = local.fieldMeta.filter(
    (m) => onServerBusy(m.rig_id) && m.origin === "user" && freshMeta.get(metaKey(m))?.origin !== "user",
  );
  const replacedMeta = new Set(oursOnlyHere.map(metaKey));
  const fieldMeta = [
    ...fresh.fieldMeta.filter((m) => !replacedMeta.has(metaKey(m))),
    ...oursOnlyHere,
    ...local.fieldMeta.filter((m) => unsent(m.rig_id)),
  ];

  const localById = new Map(local.rigs.map((r) => [r.id, r]));
  const rigs = [
    ...fresh.rigs.map((r) => {
      const mine = busy.has(r.id) ? localById.get(r.id) : undefined;
      if (!mine) return r;
      const next: Rig = { ...r, ...edits(r.id) };
      // Only our own unsaved status: a partner's change shows otherwise.
      if (saving(`${r.id}:status`)) next.status = mine.status;
      for (const m of oursOnlyHere) {
        if (m.rig_id !== r.id) continue;
        for (const col of META_COLUMNS[m.field] ?? [m.field as keyof Rig]) {
          if (col in mine) (next as Record<string, unknown>)[col] = mine[col];
        }
      }
      return next;
    }),
    ...local.rigs.filter((r) => unsent(r.id)),
  ];

  const rigGroups: RigGroupMap = {};
  // A rig's group (and note, below) stays local only while that save is
  // unsaved, or while the rig isn't on the server yet.
  const groupLocal = (rigId: string) => unsent(rigId) || (busy.has(rigId) && saving(`${rigId}:group`));
  for (const [rigId, groupId] of Object.entries(fresh.rigGroups)) if (!groupLocal(rigId)) rigGroups[rigId] = groupId;
  for (const [rigId, groupId] of Object.entries(local.rigGroups)) if (groupLocal(rigId)) rigGroups[rigId] = groupId;

  // Criteria: our answers (set or confirmed) stay; the AI's come from the server.
  const ourCriteria = local.rigCriteria.filter((rc) => onServerBusy(rc.rig_id) && rc.origin === "user");
  const ourCriterionKeys = new Set(ourCriteria.map((rc) => `${rc.rig_id}\u0000${rc.criterion_id}`));
  const rigCriteria = [
    ...fresh.rigCriteria.filter((rc) => !ourCriterionKeys.has(`${rc.rig_id}\u0000${rc.criterion_id}`)),
    ...ourCriteria,
    ...local.rigCriteria.filter((rc) => unsent(rc.rig_id)),
  ];

  // Detail lines: ours stay, replacing the server's line with the same id or
  // the same section and label (research gives its lines new ids each run).
  const ourDetails = local.details.filter((d) => onServerBusy(d.rig_id) && d.origin === "user");
  const ourDetailIds = new Set(ourDetails.map((d) => d.id));
  const details = [
    ...fresh.details.filter(
      (d) => !ourDetailIds.has(d.id) && !ourDetails.some((o) => o.rig_id === d.rig_id && sameLine(o, d)),
    ),
    ...ourDetails,
    ...local.details.filter((d) => unsent(d.rig_id)),
  ].sort((a, b) => a.position - b.position); // cards pick their own rig's lines, in this order

  // Only our own note can be unsaved; everyone else's comes from the server.
  const noteLocal = (n: RigNote) =>
    (unsent(n.rig_id) || (busy.has(n.rig_id) && saving(`${n.rig_id}:note`))) && (me === undefined || n.author_id === me);
  const notes = [...fresh.notes.filter((n) => !noteLocal(n)), ...local.notes.filter(noteLocal)];

  return { rigs, rigGroups, rigCriteria, details, fieldMeta, notes };
}
