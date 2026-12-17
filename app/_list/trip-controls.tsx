"use client";

import { useState } from "react";
import { db } from "@/lib/supabase/client";
import type { Trip, TripRig } from "@/lib/sections";

const button = "min-h-11 rounded-lg border border-line px-3 text-sm font-medium";
type Common = { listId: string; trips: Trip[]; offline: boolean; onChange: () => void };

export function TripControls({ listId, trips, offline, onChange }: Common) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function change(id?: string, remove = false) {
    if (busy || offline) return;
    const existing = trips.find((t) => t.id === id);
    const name = remove ? null : window.prompt(id ? "Rename trip" : "Trip name", existing?.name ?? "")?.trim();
    if (remove ? !window.confirm("Delete this trip? All rig cards will remain.") : !name) return;
    setBusy(true); setError("");
    try {
      const result = remove ? await db().from("trips").delete().eq("id", id).eq("list_id", listId)
        : id ? await db().from("trips").update({ name }).eq("id", id).eq("list_id", listId)
        : await db().from("trips").insert({ list_id: listId, name });
      if (result.error) throw new Error(result.error.message);
      onChange();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save trip."); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} disabled={busy || offline} onClick={() => void change()}>+ New trip</button>
      {trips.length > 0 && <details className="min-w-0">
        <summary className="min-h-11 cursor-pointer py-3 text-sm text-muted">Manage trips</summary>
        {trips.map((t) => <div key={t.id} className="flex flex-wrap items-center gap-2 py-1">
          <span className="text-sm wrap-anywhere">{t.name}</span>
          <button type="button" className={button} disabled={busy || offline} onClick={() => void change(t.id)}>Rename</button>
          <button type="button" className={button} disabled={busy || offline} onClick={() => void change(t.id, true)}>Delete trip</button>
        </div>)}
      </details>}
    </div>
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}

export function TripMembership({ listId, rigId, trips, memberships, tripId, offline, onChange }: Common & { rigId: string; memberships: TripRig[]; tripId?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mine = memberships.filter((m) => m.rig_id === rigId);
  const current = mine.find((m) => m.trip_id === tripId);
  async function change(t: string, toured?: boolean) {
    if (busy || offline) return;
    const m = mine.find((row) => row.trip_id === t);
    setBusy(true); setError("");
    try {
      const result = toured !== undefined && m ? await db().from("trip_rigs").update({ toured }).eq("id", m.id).eq("list_id", listId)
        : m ? await db().from("trip_rigs").delete().eq("id", m.id).eq("list_id", listId)
        : await db().from("trip_rigs").insert({ list_id: listId, rig_id: rigId, trip_id: t });
      if (result.error) throw new Error(result.error.message);
      onChange();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save membership."); }
    finally { setBusy(false); }
  }
  if (!trips.length) return null;
  return <div className="flex flex-col gap-1">
    {current && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={current.toured} disabled={busy || offline} onChange={(e) => void change(current.trip_id, e.currentTarget.checked)} /> Toured on this trip</label>}
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-sm text-muted">Manage trips ({mine.length})</summary>
      {trips.map((t) => <label key={t.id} className="flex min-h-11 items-center gap-2 text-sm wrap-anywhere">
        <input type="checkbox" checked={mine.some((m) => m.trip_id === t.id)} disabled={busy || offline} onChange={() => void change(t.id)} />{t.name}
      </label>)}
    </details>
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}
