// Browser side of POST /api/recheck. Never throws: a failure comes back as a
// message the card can show.
export type RecheckStart =
  | { ok: true; claimed: number; claimedIds: string[]; overBudget: number }
  | { ok: false; status: number; error: string };

export async function startRecheck(rigIds: string[]): Promise<RecheckStart> {
  try {
    const res = await fetch("/api/recheck", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rigIds }),
    });
    const body = (await res.json().catch(() => null)) as
      | { error?: string; claimed?: number; claimedIds?: string[]; overBudget?: number }
      | null;
    if (res.ok) {
      const claimedIds = body?.claimedIds ?? rigIds;
      return { ok: true, claimed: body?.claimed ?? claimedIds.length, claimedIds, overBudget: body?.overBudget ?? 0 };
    }
    return { ok: false, status: res.status, error: body?.error ?? `Couldn't start the re-check (${res.status}).` };
  } catch {
    return { ok: false, status: 0, error: "No connection. Tap Retry when you have signal." };
  }
}
