// Browser side of POST /api/research. Never throws: a failure comes back as
// a message the card can show.
export type StartOutcome = { ok: true } | { ok: false; status: number; error: string };

export async function startResearch(rigId: string): Promise<StartOutcome> {
  try {
    const res = await fetch("/api/research", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rigId }),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, status: res.status, error: body?.error ?? `Couldn't start research (${res.status}).` };
  } catch {
    return { ok: false, status: 0, error: "No connection. Tap Retry when you have signal." };
  }
}
