"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { db } from "@/lib/supabase/client";
import type { Criterion, Group } from "@/lib/rig-types";
import { orderGroups, reorder } from "@/lib/sections";
import { newId } from "@/lib/uuid";
import { listPath } from "@/lib/lists";
import { expectRow, useSaves } from "@/app/_ui/saves";
import { settle } from "@/lib/save-queue";
import { ConfirmSheet, buttonClass, inputClass } from "@/app/_ui/sheet";
import { signOut } from "@/app/auth/actions";
import { clearSnapshot } from "@/lib/offline/snapshot";
import { outbox } from "@/lib/offline/outbox-store";
import { People, type Invite, type Person } from "./people";
import { Section } from "./section";
import { Band } from "@/app/_ui/band";

export type SettingsData = {
  list: { id: string; name: string; context: string };
  groups: Group[];
  criteria: Criterion[];
  rigsPerGroup: Record<string, number>;
  answersPerCriterion: Record<string, number>;
  me: string;
  people: Person[];
  /** Live invite links (owners only; empty for everyone else). */
  invites: Invite[];
};

type Pending =
  | { kind: "group"; item: Group }
  | { kind: "criterion"; item: Criterion }
  | null;

export function SettingsView({ data }: { data: SettingsData }) {
  const listId = data.list.id;
  const [name, setName] = useState(data.list.name);
  const [groups, setGroupsState] = useState(() => orderGroups(data.groups));
  const [criteria, setCriteriaState] = useState(() => orderGroups(data.criteria));
  const [pending, setPending] = useState<Pending>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { save, enqueue, discard } = useSaves();

  // Last value sent for the list's name and context: a blur saves only when
  // the text differs from it (not from the page-load value), so renaming
  // A → B → A saves both times.
  const sent = useRef({ name: data.list.name, context: data.list.context });

  // Groups and criteria. Every write for a table goes through that table's
  // queue, so a rename or reorder can't reach the server before the row's
  // insert; updates must match a row (expectRow), so none vanish silently.
  // `latest` is what's on screen; `confirmed` is the positions the server has
  // acknowledged, so an order save writes only the rows that differ.
  const latest = useRef({ groups, list_criteria: criteria });
  const confirmed = useRef({
    groups: new Map(data.groups.map((g) => [g.id, g.position])),
    list_criteria: new Map(data.criteria.map((c) => [c.id, c.position])),
  });
  const setGroups = (next: Group[]) => {
    latest.current.groups = next;
    setGroupsState(next);
  };
  const setCriteria = (next: Criterion[]) => {
    latest.current.list_criteria = next;
    setCriteriaState(next);
  };

  type Table = "groups" | "list_criteria";

  function syncOrder(table: Table) {
    void save(
      `${table}:order`,
      async () => {
        for (const item of latest.current[table]) {
          const known = confirmed.current[table].get(item.id);
          if (known === undefined || known === item.position) continue; // not inserted yet, or already right
          const out = await expectRow(
            db().from(table).update({ position: item.position }).eq("id", item.id).select("id"),
          );
          if (out.error) return out;
          confirmed.current[table].set(item.id, item.position);
        }
        return { error: null };
      },
      table,
    );
  }

  /** Inserts with the client id. Fields and position are read when it runs, so edits made meanwhile go in. */
  function insertRow(table: Table, id: string) {
    void save(
      `${table}:${id}:insert`,
      async () => {
        const current = latest.current[table].find((item) => item.id === id);
        if (!current) return { error: null }; // deleted before it was saved
        const row: Partial<Group | Criterion> = { ...current };
        delete row.created_at; // the database sets it
        if ("revision" in row) delete row.revision; // and owns this
        const { error } = await db().from(table).upsert(row, { onConflict: "id", ignoreDuplicates: true });
        if (!error) confirmed.current[table].set(id, current.position);
        return { error };
      },
      table,
    );
  }

  function updateRow(table: Table, id: string, field: string, value: string) {
    void save(
      `${table}:${id}:${field}`,
      () => expectRow(db().from(table).update({ [field]: value }).eq("id", id).select("id")),
      table,
    );
  }

  const nextPosition = (items: { position: number }[]) =>
    items.length ? Math.max(...items.map((i) => i.position)) + 1 : 0;

  // ---- list ----
  function saveListField(field: "name" | "context", value: string) {
    if (value === sent.current[field]) return;
    sent.current[field] = value;
    void save(`list:${field}`, () =>
      expectRow(db().from("lists").update({ [field]: value }).eq("id", listId).select("id")),
    );
  }

  // ---- groups ----
  function addGroup(groupName: string) {
    const group: Group = {
      id: newId(),
      list_id: listId,
      name: groupName,
      position: nextPosition(groups),
      created_at: new Date().toISOString(),
    };
    setGroups([...groups, group]);
    insertRow("groups", group.id);
  }
  function renameGroup(id: string, value: string) {
    setGroups(groups.map((g) => (g.id === id ? { ...g, name: value } : g)));
    updateRow("groups", id, "name", value);
  }
  function moveGroup(index: number, step: -1 | 1) {
    const { order, writes } = reorder(groups, index, step);
    if (!writes.length) return;
    setGroups(order);
    syncOrder("groups");
  }

  // ---- criteria ----
  function addCriterion(criterionName: string, kind: Criterion["kind"]) {
    const criterion: Criterion = {
      id: newId(),
      list_id: listId,
      name: criterionName,
      description: "",
      kind,
      position: nextPosition(criteria),
      revision: 1,
      created_at: new Date().toISOString(),
    };
    setCriteria([...criteria, criterion]);
    insertRow("list_criteria", criterion.id);
  }
  function updateCriterion(id: string, patch: Partial<Pick<Criterion, "name" | "description" | "kind">>) {
    setCriteria(criteria.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    for (const [field, value] of Object.entries(patch)) updateRow("list_criteria", id, field, value);
  }
  function moveCriterion(index: number, step: -1 | 1) {
    const { order, writes } = reorder(criteria, index, step);
    if (!writes.length) return;
    setCriteria(order);
    syncOrder("list_criteria");
  }

  /** Opens a delete confirm, never with a previous one's error. */
  function askDelete(next: NonNullable<Pending>) {
    setDeleteError(null);
    setPending(next);
  }

  async function confirmDelete() {
    if (!pending) return;
    const table: Table = pending.kind === "group" ? "groups" : "list_criteria";
    const id = pending.item.id;
    setDeleteError(null);
    setDeleting(true);
    // Behind the table's pending writes, so it can't run before the insert.
    const { error } = await enqueue(table, () => settle(() => db().from(table).delete().eq("id", id)));
    setDeleting(false);
    if (error) return setDeleteError(`Couldn't delete: ${error.message}`);
    if (table === "groups") setGroups(latest.current.groups.filter((g) => g.id !== id));
    else setCriteria(latest.current.list_criteria.filter((c) => c.id !== id));
    confirmed.current[table].delete(id);
    discard(`${table}:${id}:`);
    setDeleteError(null);
    setPending(null);
  }

  return (
    <>
      <Band className="flex flex-col gap-4 pb-6">
        <Link
          href={listPath(listId)}
          className="flex h-11 w-fit items-center rounded-full border border-band-ink/30 bg-band-ink/10 px-4 text-base font-medium transition-colors hover:bg-band-ink/20"
        >
          ← Back to the list
        </Link>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-[0.6875rem] font-semibold tracking-[0.18em] wrap-anywhere uppercase opacity-70">
            {name.trim() || data.list.name}
          </p>
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">List settings</h1>
          <p className="text-sm opacity-80">
            {[
              countLine(criteria.length, "criterion", "criteria"),
              countLine(groups.length, "group", "groups"),
              countLine(data.people.length, "person", "people"),
            ].join(" · ")}
          </p>
        </div>
      </Band>

      <Section title="List name">
        <input
          aria-label="List name"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          onBlur={() => {
            const value = name.trim();
            if (!value) return setName(sent.current.name);
            saveListField("name", value);
          }}
          className={inputClass}
        />
      </Section>

      <Section
        title="What matters to us"
        id="matters"
        hint="Who's shopping, how you'll live in it, and what every rig gets checked against."
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">About us</span>
          <textarea
            defaultValue={data.list.context}
            onBlur={(e) => saveListField("context", e.currentTarget.value.trim())}
            rows={4}
            placeholder="e.g. Two adults full-time with a dog; one works remotely from the rig."
            className={inputClass}
          />
        </label>

        <span className="text-xs text-muted">The AI reads this for every rig.</span>

        <h3 className="mt-2 border-t border-line pt-4 text-base font-semibold">Criteria</h3>
        {criteria.length === 0 ? (
          <p className="text-sm text-muted">
            Add your must-haves and nice-to-haves. Every card answers them at a glance.
          </p>
        ) : null}
        <ol className="flex flex-col gap-3">
          {criteria.map((c, i) => (
            <li key={c.id} className="flex flex-col gap-2 rounded-xl bg-sunken p-3">
              <div className="flex items-center gap-2">
                <input
                  aria-label="Criterion name"
                  defaultValue={c.name}
                  onBlur={(e) => {
                    const value = e.currentTarget.value.trim();
                    if (!value) e.currentTarget.value = c.name;
                    else if (value !== c.name) updateCriterion(c.id, { name: value });
                  }}
                  className={`${inputClass} font-medium`}
                />
              </div>
              <textarea
                aria-label={`What counts for ${c.name}`}
                defaultValue={c.description}
                onBlur={(e) => {
                  const value = e.currentTarget.value.trim();
                  if (value !== c.description) updateCriterion(c.id, { description: value });
                }}
                rows={2}
                placeholder="What counts? e.g. A real bedroom with a door, not a loft"
                className={inputClass}
              />
              <div className="flex items-center gap-2">
                <KindToggle value={c.kind} onChange={(kind) => updateCriterion(c.id, { kind })} />
                <span className="flex-1" />
                <MoveButtons
                  label={c.name}
                  canUp={i > 0}
                  canDown={i < criteria.length - 1}
                  onMove={(step) => moveCriterion(i, step)}
                />
                <IconButton label={`Delete ${c.name}`} onClick={() => askDelete({ kind: "criterion", item: c })}>
                  🗑
                </IconButton>
              </div>
            </li>
          ))}
        </ol>
        <AddCriterion onAdd={addCriterion} />
      </Section>

      <Section title="Groups" hint="Shown in this order on the list, above “Everything else”.">
        <ol className="flex flex-col gap-2">
          {groups.map((g, i) => (
            <li key={g.id} className="flex items-center gap-2">
              <input
                aria-label="Group name"
                defaultValue={g.name}
                onBlur={(e) => {
                  const value = e.currentTarget.value.trim();
                  if (!value) e.currentTarget.value = g.name;
                  else if (value !== g.name) renameGroup(g.id, value);
                }}
                className={`${inputClass} min-w-0 flex-1`}
              />
              <MoveButtons
                label={g.name}
                canUp={i > 0}
                canDown={i < groups.length - 1}
                onMove={(step) => moveGroup(i, step)}
              />
              <IconButton label={`Delete ${g.name}`} onClick={() => askDelete({ kind: "group", item: g })}>
                🗑
              </IconButton>
            </li>
          ))}
        </ol>
        <AddRow placeholder="New group, e.g. Two bedrooms" button="Add group" onAdd={addGroup} />
      </Section>

      <People listId={listId} me={data.me} people={data.people} invites={data.invites} />

      {/* The copy of the list kept for offline use goes with the session. */}
      <Section title="Account">
        <form action={signOut} onSubmit={forgetOnSignOut} className="flex flex-col gap-2">
          <button type="submit" className={`${buttonClass("secondary")} w-full text-bad`}>
            Sign out
          </button>
          <p className="text-xs text-muted">Signing out also removes the offline copy of the list from this device.</p>
        </form>
      </Section>

      <ConfirmSheet
        open={pending !== null}
        title={pending?.kind === "group" ? "Delete this group?" : "Delete this criterion?"}
        body={
          pending?.kind === "group" ? (
            <p>
              <span className="font-semibold">“{pending.item.name}”</span> goes away for both of you.{" "}
              {countLine(data.rigsPerGroup[pending.item.id] ?? 0, "rig in it moves", "rigs in it move")} to
              “Everything else”. No rigs are deleted.
            </p>
          ) : pending?.kind === "criterion" ? (
            <p>
              <span className="font-semibold">“{pending.item.name}”</span> goes away for both of you, along with{" "}
              {countLine(data.answersPerCriterion[pending.item.id] ?? 0, "answer", "answers")} on your rigs.
            </p>
          ) : null
        }
        confirmLabel="Delete"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          setPending(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDelete}
      />
    </>
  );
}

function countLine(n: number, one: string, many: string) {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

function IconButton({ label, onClick, disabled, children }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line text-lg disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function MoveButtons({ label, canUp, canDown, onMove }: {
  label: string;
  canUp: boolean;
  canDown: boolean;
  onMove: (step: -1 | 1) => void;
}) {
  return (
    <>
      <IconButton label={`Move ${label} up`} disabled={!canUp} onClick={() => onMove(-1)}>
        ↑
      </IconButton>
      <IconButton label={`Move ${label} down`} disabled={!canDown} onClick={() => onMove(1)}>
        ↓
      </IconButton>
    </>
  );
}

function KindToggle({ value, onChange }: { value: Criterion["kind"]; onChange: (kind: Criterion["kind"]) => void }) {
  return (
    <div role="radiogroup" aria-label="Must-have or nice to have" className="flex w-fit rounded-lg border border-line p-0.5">
      {(["must", "nice"] as const).map((kind) => (
        <button
          key={kind}
          type="button"
          role="radio"
          aria-checked={value === kind}
          aria-label={kind === "must" ? "Must-have" : "Nice to have"}
          onClick={() => value !== kind && onChange(kind)}
          className={`h-11 min-w-14 rounded-md px-3 text-sm font-medium ${value === kind ? "bg-accent text-accent-ink" : ""}`}
        >
          {kind === "must" ? "Must" : "Nice"}
        </button>
      ))}
    </div>
  );
}

function AddRow({ placeholder, button, onAdd }: { placeholder: string; button: string; onAdd: (v: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        if (!v) return;
        onAdd(v);
        setValue("");
      }}
    >
      <input
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${inputClass} min-w-0 flex-1`}
      />
      <button type="submit" className={`${buttonClass("secondary")} shrink-0`}>
        {button}
      </button>
    </form>
  );
}

function AddCriterion({ onAdd }: { onAdd: (name: string, kind: Criterion["kind"]) => void }) {
  const [kind, setKind] = useState<Criterion["kind"]>("must");
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line p-3">
      <KindToggle value={kind} onChange={setKind} />
      <AddRow placeholder="New criterion, e.g. Washer / dryer" button="Add" onAdd={(name) => onAdd(name, kind)} />
    </div>
  );
}

/**
 * Nothing of yours stays on the phone after sign-out: the offline copy and
 * anything still queued go. Unsent changes would be lost, so ask first.
 */
function forgetOnSignOut(e: FormEvent<HTMLFormElement>) {
  const waiting = outbox.items().length;
  if (
    waiting &&
    !window.confirm(
      `${waiting} change${waiting === 1 ? " hasn't" : "s haven't"} been sent yet. Sign out anyway and lose ${waiting === 1 ? "it" : "them"}?`,
    )
  ) {
    e.preventDefault();
    return;
  }
  void clearSnapshot();
  void outbox.clear();
}
