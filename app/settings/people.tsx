"use client";

import { capture } from "@/lib/analytics";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { db } from "@/lib/supabase/client";
import { expectRow, useSaves } from "@/app/_ui/saves";
import { settle } from "@/lib/save-queue";
import { ConfirmSheet, buttonClass, inputClass } from "@/app/_ui/sheet";
import { Section } from "./section";

export type Person = { user_id: string; role: "owner" | "editor"; display_name: string };
export type Invite = { id: string; token: string; expires_at: string };

const noSubscribe = () => () => {};
/** This site's origin, for invite links ("" while rendering on the server). */
function useOrigin() {
  return useSyncExternalStore(noSubscribe, () => location.origin, () => "");
}

export function inviteUrl(origin: string, token: string) {
  return `${origin}/invite/${encodeURIComponent(token)}`;
}

const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/**
 * Who's in the list, your name, and (owners) invite links: create, copy,
 * share and revoke, plus removing someone.
 */
export function People({
  listId,
  me,
  people: initialPeople,
  invites: initialInvites,
}: {
  listId: string;
  me: string;
  people: Person[];
  invites: Invite[];
}) {
  const origin = useOrigin();
  const { save } = useSaves();
  const [people, setPeople] = useState(initialPeople);
  const [invites, setInvites] = useState(initialInvites);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const isOwner = people.some((p) => p.user_id === me && p.role === "owner");
  const myName = people.find((p) => p.user_id === me)?.display_name ?? "";
  const [sentName, setSentName] = useState(myName);

  function saveName(value: string) {
    const name = value.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name || name === sentName) return;
    setPeople((prev) => prev.map((p) => (p.user_id === me ? { ...p, display_name: name } : p)));
    // Remembered as sent only once saved, so the same name typed again retries a failure.
    void save("profile:name", () =>
      expectRow(db().from("profiles").update({ display_name: name }).eq("id", me).select("id")),
    ).then((ok) => {
      if (ok) setSentName(name);
    });
  }

  async function createInvite() {
    setCreating(true);
    setError(null);
    const { data, error } = await settleData(() =>
      db().from("list_invites").insert({ list_id: listId }).select("id, token, expires_at").single(),
    );
    setCreating(false);
    if (error || !data) return setError(`Couldn't make a link: ${error?.message ?? "no answer"}. Try again.`);
    setInvites((prev) => [data as Invite, ...prev]);
    void capture("invite_created", me, { list_id: listId });
  }

  async function revoke(invite: Invite) {
    setError(null);
    const { error } = await settle(() =>
      expectRow(
        db().from("list_invites").update({ revoked_at: new Date().toISOString() }).eq("id", invite.id).select("id"),
      ),
    );
    if (error) return setError(`Couldn't turn that link off: ${error.message}`);
    setInvites((prev) => prev.filter((i) => i.id !== invite.id));
  }

  async function remove(person: Person) {
    setRemoveBusy(true);
    setRemoveError(null);
    const { error } = await settle(() =>
      expectRow(db().from("list_members").delete().eq("list_id", listId).eq("user_id", person.user_id).select("user_id")),
    );
    setRemoveBusy(false);
    if (error) return setRemoveError(error.message);
    setPeople((prev) => prev.filter((p) => p.user_id !== person.user_id));
    setRemoving(null);
  }

  return (
    <Section id="people" title="People" hint="Everyone here sees and edits the same list.">

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Your name</span>
        <input
          defaultValue={myName}
          maxLength={40}
          autoComplete="given-name"
          autoCapitalize="words"
          onBlur={(e) => {
            if (!e.currentTarget.value.trim()) e.currentTarget.value = sentName;
            else saveName(e.currentTarget.value);
          }}
          className={inputClass}
        />
        <span className="text-xs text-muted">Shown on your notes.</span>
      </label>

      <ul className="flex flex-col divide-y divide-line" aria-label="In this list">
        {people.map((p) => (
          <li key={p.user_id} className="flex min-h-14 items-center gap-3 py-1.5">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-band text-sm font-semibold text-band-ink"
            >
              {initial(p.display_name)}
            </span>
            <span className="min-w-0 flex-1 wrap-anywhere">
              {p.display_name || "Member"}
              {p.user_id === me ? <span className="text-muted"> (you)</span> : null}
            </span>
            <span className="rounded-full bg-sunken px-2 py-0.5 text-xs font-medium text-muted">
              {p.role === "owner" ? "Owner" : "Member"}
            </span>
            {isOwner && p.user_id !== me ? (
              <button
                type="button"
                onClick={() => {
                  setRemoveError(null);
                  setRemoving(p);
                }}
                className="h-11 px-2 text-sm text-bad"
              >
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>

      <h3 className="mt-2 border-t border-line pt-4 text-base font-semibold">Invite links</h3>
      {isOwner ? (
        <>
          <p className="text-sm text-muted">
            Anyone with a link can join this list and edit it. Links work for 7 days; turn one off any time.
          </p>
          <ul className="flex flex-col gap-3">
            {invites.map((invite) => (
              <InviteRow key={invite.id} url={inviteUrl(origin, invite.token)} invite={invite} onRevoke={() => revoke(invite)} />
            ))}
          </ul>
          <button type="button" onClick={createInvite} disabled={creating} className={buttonClass("primary")}>
            {creating ? "Making a link…" : invites.length ? "Make another link" : "Make an invite link"}
          </button>
        </>
      ) : (
        <p className="text-sm text-muted">Only the list&apos;s owner can invite people.</p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}

      <ConfirmSheet
        open={removing !== null}
        title="Remove from this list?"
        body={
          <p>
            <span className="font-semibold">{removing?.display_name || "This person"}</span> loses access to the list
            right away. Their notes stay. You can invite them again later.
          </p>
        }
        confirmLabel={`Remove ${removing?.display_name || "them"}`}
        busy={removeBusy}
        error={removeError}
        onConfirm={() => removing && void remove(removing)}
        onCancel={() => setRemoving(null)}
      />
    </Section>
  );
}

function InviteRow({ url, invite, onRevoke }: { url: string; invite: Invite; onRevoke: () => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const [busy, setBusy] = useState(false);
  const canShare = useSyncExternalStore(noSubscribe, () => typeof navigator.share === "function", () => false);

  return (
    <li className="flex flex-col gap-2 rounded-xl bg-sunken p-3">
      <p className="text-sm break-all select-all" aria-label="Invite link">
        {url}
      </p>
      <p className="text-xs text-muted">Works until {dateFmt.format(new Date(invite.expires_at))}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              clearTimeout(copiedTimer.current);
              copiedTimer.current = setTimeout(() => setCopied(false), 2000);
            } catch {
              // Clipboard blocked: the link is selectable above.
            }
          }}
          className="h-11 rounded-lg border border-line bg-surface px-3 text-base"
        >
          {copied ? "Copied ✓" : "Copy link"}
        </button>
        {canShare ? (
          <button
            type="button"
            onClick={() => void navigator.share({ title: "Join our Rig List", url }).catch(() => {})}
            className="h-11 rounded-lg border border-line bg-surface px-3 text-base"
          >
            Share…
          </button>
        ) : null}
        <span className="flex-1" />
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onRevoke();
            setBusy(false);
          }}
          className="h-11 px-2 text-base text-bad disabled:opacity-60"
        >
          {busy ? "Turning off…" : "Turn off"}
        </button>
      </div>
    </li>
  );
}

/** Like settle(), for a query that returns a row. */
async function settleData<T>(
  run: () => PromiseLike<{ data: T | null; error: { message: string } | null }>,
): Promise<{ data: T | null; error: { message: string } | null }> {
  try {
    return await run();
  } catch (err) {
    return { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
  }
}

/** First letter of a name for the little avatar ("?" before they've set one). */
function initial(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}
