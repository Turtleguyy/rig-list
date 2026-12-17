// How the list screen splits and orders rigs, and the summary header numbers.
import type { Group, RigGroupMap, Status } from "./rig-types";

type Sortable = { id: string; status: Status; price: number | null; name_raw: string };

export function isActive(r: { status: Status }) {
  return r.status !== "Pass" && r.status !== "Sold";
}

/** Favorites first, then cheapest, then no price ("Ask") last; name breaks ties. */
export function compareRigs(a: Sortable, b: Sortable): number {
  const fav = Number(b.status === "Favorite") - Number(a.status === "Favorite");
  if (fav) return fav;
  if (a.price === null && b.price !== null) return 1;
  if (b.price === null && a.price !== null) return -1;
  if (a.price !== null && b.price !== null && a.price !== b.price) return a.price - b.price;
  return a.name_raw.localeCompare(b.name_raw);
}

/** Groups in `position` order (creation order breaks ties). */
export function orderGroups<G extends Pick<Group, "position" | "created_at">>(groups: G[]): G[] {
  return [...groups].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
}

export type Trip = { id: string; list_id: string; name: string; created_at: string };
export type TripRig = { id: string; trip_id: string; rig_id: string; list_id: string; toured: boolean };

export type Section<R> =
  | { kind: "trip"; key: string; tripId: string; title: string; rigs: R[] }
  | { kind: "group"; key: string; groupId: string; title: string; rigs: R[] }
  | { kind: "ungrouped"; key: "ungrouped"; title: string; rigs: R[] }
  | { kind: "closed"; key: "closed"; title: string; rigs: R[] };

/**
 * Every group in order, then "Everything else", then "Passed & sold".
 * Pass/Sold rigs always go to the last section, whatever their group.
 * A rig filed under a group that no longer exists counts as ungrouped.
 */
export function buildSections<R extends Sortable>(
  rigs: R[],
  groups: Group[],
  rigGroups: RigGroupMap,
  trips: Trip[] = [],
  tripRigs: TripRig[] = [],
): Section<R>[] {
  const ordered = orderGroups(groups);
  const known = new Set(ordered.map((g) => g.id));
  const byGroup = new Map<string, R[]>(ordered.map((g) => [g.id, []]));
  const ungrouped: R[] = [];
  const closed: R[] = [];

  for (const r of rigs) {
    if (!isActive(r)) {
      closed.push(r);
      continue;
    }
    const g = rigGroups[r.id];
    if (g && known.has(g)) byGroup.get(g)!.push(r);
    else ungrouped.push(r);
  }

  return [
    ...[...trips].sort((a,b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)).map((trip) => ({
      kind: "trip" as const,
      key: `trip:${trip.id}`,
      tripId: trip.id,
      title: trip.name,
      rigs: rigs.filter((r) => tripRigs.some((m) => m.trip_id === trip.id && m.rig_id === r.id)).sort(compareRigs),
    })),
    ...ordered.map((g) => ({
      kind: "group" as const,
      key: `group:${g.id}`,
      groupId: g.id,
      title: g.name,
      rigs: byGroup.get(g.id)!.sort(compareRigs),
    })),
    { kind: "ungrouped", key: "ungrouped", title: "Everything else", rigs: ungrouped.sort(compareRigs) },
    { kind: "closed", key: "closed", title: "Passed & sold", rigs: closed.sort(compareRigs) },
  ];
}

export type Summary = {
  total: number;
  active: number;
  lowestActivePrice: number | null;
  favorites: number;
  perGroup: { groupId: string; name: string; count: number }[];
};

/** Group counts are active rigs only, matching what each section shows. */
export function summarize(rigs: Sortable[], groups: Group[], rigGroups: RigGroupMap): Summary {
  const active = rigs.filter(isActive);
  const prices = active.map((r) => r.price).filter((p): p is number => p !== null && p > 0);
  return {
    total: rigs.length,
    active: active.length,
    lowestActivePrice: prices.length ? Math.min(...prices) : null,
    favorites: rigs.filter((r) => r.status === "Favorite").length,
    perGroup: orderGroups(groups).map((g) => ({
      groupId: g.id,
      name: g.name,
      count: active.filter((r) => rigGroups[r.id] === g.id).length,
    })),
  };
}

/**
 * Moves item `index` one step up (-1) or down (+1) and returns the position
 * writes needed so positions become 0..n-1 in the new order. Only rows whose
 * position actually changes are returned (usually two), which also repairs
 * duplicate positions (e.g. everything at the default 0).
 */
export function reorder<T extends { id: string; position: number }>(
  ordered: T[],
  index: number,
  step: -1 | 1,
): { order: T[]; writes: { id: string; position: number }[] } {
  const target = index + step;
  if (target < 0 || target >= ordered.length) return { order: ordered, writes: [] };
  const order = [...ordered];
  [order[index], order[target]] = [order[target], order[index]];
  const writes = order
    .map((item, position) => ({ id: item.id, position, changed: item.position !== position }))
    .filter((w) => w.changed)
    .map(({ id, position }) => ({ id, position }));
  return { order: order.map((item, position) => ({ ...item, position })), writes };
}

/**
 * Per group, how many of its rigs would move to "Everything else" if the
 * group were deleted: the active ones. Pass/Sold rigs stay in "Passed & sold".
 */
export function activeRigsPerGroup(filings: { group_id: string; status: Status }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of filings) if (isActive(f)) out[f.group_id] = (out[f.group_id] ?? 0) + 1;
  return out;
}
