-- Rig List: the Tuesday slice. Notes → highlights, and re-checking rigs
-- against the list's criteria (with tape measurements as evidence).
--
--   list_criteria.revision      goes up when a criterion's name, description
--                               or kind changes (not its position).
--   rig_criteria.criterion_revision
--                               the revision an answer was given against,
--                               stamped on every write. An AI answer stamped
--                               with an older revision reads "?" on the card
--                               until the rig is re-checked.
--   rig_highlights              short facts pulled from a note by the AI;
--                               members pin or dismiss them, only the server
--                               writes them.
--   rigs.recheck_*              the re-check job's state, server-only like
--                               research_*.
--   research_runs.kind          research, recheck or highlights: each AI job
--                               is metered, and only research counts against
--                               the research budget.
--
--   claim_recheck(list, rigs, limit)  marks up to `limit`-left rigs running
--   apply_recheck(rig, started_at, payload)
--   fail_recheck(rig, started_at, error)
--   apply_highlights(note, body, texts)
-- All service-role only.

-- ---------------------------------------------------------------------------
-- Criterion revisions
-- ---------------------------------------------------------------------------

alter table public.list_criteria add column revision int not null default 1;

create function public.bump_criterion_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.name is distinct from old.name
     or new.description is distinct from old.description
     or new.kind is distinct from old.kind then
    new.revision := old.revision + 1;
  else
    new.revision := old.revision; -- never set by hand
  end if;
  return new;
end;
$$;

create trigger list_criteria_revision before update on public.list_criteria
  for each row execute function public.bump_criterion_revision();

alter table public.rig_criteria add column criterion_revision int;

-- Every answer (ours, research, re-check) is stamped with the revision it was
-- given against. Nobody sets this by hand.
create function public.stamp_criterion_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select lc.revision into new.criterion_revision from public.list_criteria lc where lc.id = new.criterion_id;
  return new;
end;
$$;

create trigger rig_criteria_revision before insert or update on public.rig_criteria
  for each row execute function public.stamp_criterion_revision();

-- Everything on the cards today was answered against today's criteria.
update public.rig_criteria rc set criterion_revision = 1 where criterion_revision is null;

-- ---------------------------------------------------------------------------
-- Metering: every AI job is a research_runs row; budgets count their own kind.
-- ---------------------------------------------------------------------------

alter table public.research_runs
  add column kind text not null default 'research' check (kind in ('research', 'recheck', 'highlights'));
drop index public.research_runs_list_started_idx;
create index research_runs_list_kind_started_idx on public.research_runs (list_id, kind, started_at);

-- As in 20261212000001_research.sql, counting research runs only.
create or replace function public.claim_research(p_rig_id uuid, p_daily_limit int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rig public.rigs%rowtype;
  v_runs int;
  v_started timestamptz := clock_timestamp();
  v_run_id uuid;
begin
  select * into v_rig from public.rigs where id = p_rig_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  update public.rigs
     set research_status = 'failed', research_error = 'Research timed out'
   where list_id = v_rig.list_id
     and research_status = 'running'
     and research_started_at < now() - public.research_stale_after();

  if v_rig.research_status = 'running'
     and v_rig.research_started_at >= now() - public.research_stale_after() then
    return jsonb_build_object('ok', false, 'reason', 'running');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('research:' || v_rig.list_id::text, 0));
  select count(*) into v_runs from public.research_runs
   where list_id = v_rig.list_id and kind = 'research' and started_at > now() - interval '24 hours';
  if v_runs >= p_daily_limit then
    return jsonb_build_object('ok', false, 'reason', 'budget', 'runs', v_runs);
  end if;

  update public.rigs
     set research_status = 'running', research_started_at = v_started, research_error = null
   where id = p_rig_id;
  insert into public.research_runs (list_id, rig_id, started_at, kind)
  values (v_rig.list_id, p_rig_id, v_started, 'research')
  returning id into v_run_id;

  return jsonb_build_object('ok', true, 'run_id', v_run_id, 'started_at', v_started, 'list_id', v_rig.list_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Re-check
-- ---------------------------------------------------------------------------

alter table public.rigs
  add column recheck_status text check (recheck_status in ('running', 'failed')),
  add column recheck_started_at timestamptz,
  add column recheck_error text;
-- Server-only, like research_*: the column grants never included these.

-- p_rig_ids must all be in p_list_id (others are ignored). Rigs already being
-- re-checked or researched are skipped. Returns the rigs it claimed, each
-- with the start time that identifies its run, up to the budget.
create function public.claim_recheck(p_list_id uuid, p_rig_ids uuid[], p_daily_limit int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_runs int;
  v_left int;
  v_started timestamptz := clock_timestamp();
  v_claimed jsonb;
  v_wanted int;
begin
  perform pg_advisory_xact_lock(hashtextextended('recheck:' || p_list_id::text, 0));

  -- Stale runs are failed first, so they can be claimed again.
  update public.rigs
     set recheck_status = 'failed', recheck_error = 'Re-check timed out'
   where list_id = p_list_id and recheck_status = 'running'
     and recheck_started_at < now() - public.research_stale_after();

  select count(*) into v_runs from public.research_runs
   where list_id = p_list_id and kind = 'recheck' and started_at > now() - interval '24 hours';
  v_left := greatest(p_daily_limit - v_runs, 0);

  select count(*) into v_wanted from public.rigs r
   where r.list_id = p_list_id and r.id = any(p_rig_ids)
     and r.recheck_status is distinct from 'running'
     and not (r.research_status = 'running' and r.research_started_at >= now() - public.research_stale_after());

  with picked as (
    select r.id from public.rigs r
     where r.list_id = p_list_id and r.id = any(p_rig_ids)
       and r.recheck_status is distinct from 'running'
       and not (r.research_status = 'running' and r.research_started_at >= now() - public.research_stale_after())
     order by r.id
     limit v_left
     for update
  ), marked as (
    update public.rigs r
       set recheck_status = 'running', recheck_started_at = v_started, recheck_error = null
      from picked where r.id = picked.id
    returning r.id
  ), runs as (
    insert into public.research_runs (list_id, rig_id, started_at, kind)
    select p_list_id, id, v_started, 'recheck' from marked
    returning id, rig_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('rig_id', rig_id, 'run_id', id)), '[]'::jsonb) into v_claimed from runs;

  return jsonb_build_object(
    'ok', true,
    'started_at', v_started,
    'claimed', v_claimed,
    'over_budget', greatest(v_wanted - v_left, 0)
  );
end;
$$;

create function public.fail_recheck(p_rig_id uuid, p_started_at timestamptz, p_error text)
returns boolean
language sql security definer set search_path = '' as $$
  with done as (
    update public.rigs
       set recheck_status = 'failed', recheck_error = left(p_error, 500)
     where id = p_rig_id and recheck_status = 'running' and recheck_started_at = p_started_at
    returning 1
  )
  select exists (select 1 from done);
$$;

-- p_payload:
--   criteria: [ { criterion_id, revision, result, note } ]
--   verdict, tone
-- Never touches an answer or a verdict/tone that's ours (origin 'user'). An
-- answer given against a criterion that has changed since (revision) is
-- dropped: it stays "?" for the next re-check.
create function public.apply_recheck(p_rig_id uuid, p_started_at timestamptz, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rig public.rigs%rowtype;
  v_ours text[];
  v_written text[] := '{}';
  v_answers int;
begin
  select * into v_rig from public.rigs where id = p_rig_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_rig.recheck_status is distinct from 'running' or v_rig.recheck_started_at is distinct from p_started_at then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;

  with given as (
    select distinct on (c.value->>'criterion_id')
           (c.value->>'criterion_id')::uuid as criterion_id,
           c.value->>'result' as result,
           nullif(c.value->>'note', '') as note
      from jsonb_array_elements(coalesce(p_payload->'criteria', '[]'::jsonb)) with ordinality as c
      join public.list_criteria lc
        on lc.id::text = c.value->>'criterion_id'
       and lc.list_id = v_rig.list_id
       and lc.revision = (c.value->>'revision')::int
     where c.value->>'result' in ('yes', 'partial', 'no', 'unknown')
     order by c.value->>'criterion_id', c.ordinality
  ), written as (
    insert into public.rig_criteria (rig_id, criterion_id, result, note, source_url, origin, verified)
    select p_rig_id, criterion_id, result, note, null, 'ai', false from given
    on conflict (rig_id, criterion_id) do update
      set result = excluded.result, note = excluded.note, source_url = null, origin = 'ai', verified = false
      where public.rig_criteria.origin = 'ai'
    returning 1
  )
  select count(*) into v_answers from written;

  select coalesce(array_agg(field), '{}') into v_ours
    from public.rig_field_meta where rig_id = p_rig_id and origin = 'user' and field in ('verdict', 'tone');

  if coalesce(p_payload->>'verdict', '') <> '' and not ('verdict' = any(v_ours)) then
    update public.rigs set verdict = p_payload->>'verdict' where id = p_rig_id;
    v_written := v_written || 'verdict';
  end if;
  if p_payload->>'tone' in ('win', 'maybe', 'no') and not ('tone' = any(v_ours)) then
    update public.rigs set tone = p_payload->>'tone' where id = p_rig_id;
    v_written := v_written || 'tone';
  end if;

  insert into public.rig_field_meta (rig_id, field, origin, source_url, verified, verified_by)
  select p_rig_id, f, 'ai', null, false, null from unnest(v_written) as f
  on conflict (rig_id, field) do update
    set origin = 'ai', source_url = null, verified = false, verified_by = null
    where public.rig_field_meta.origin = 'ai';

  update public.rigs set recheck_status = null, recheck_error = null where id = p_rig_id;

  return jsonb_build_object('ok', true, 'answers', v_answers, 'fields', to_jsonb(v_written));
end;
$$;

-- ---------------------------------------------------------------------------
-- Highlights
-- ---------------------------------------------------------------------------

create table public.rig_highlights (
  id uuid primary key default gen_random_uuid(),
  rig_id uuid not null references public.rigs (id) on delete cascade,
  note_id uuid not null references public.rig_notes (id) on delete cascade,
  text text not null check (length(text) between 1 and 200),
  pinned boolean not null default false,
  dismissed boolean not null default false,
  created_at timestamptz not null default now()
);
create index rig_highlights_rig_id_idx on public.rig_highlights (rig_id);
create index rig_highlights_note_id_idx on public.rig_highlights (note_id);

alter table public.rig_highlights enable row level security;
create policy rig_highlights_select on public.rig_highlights for select to authenticated
  using (public.can_access_rig(rig_id));
create policy rig_highlights_update on public.rig_highlights for update to authenticated
  using (public.can_access_rig(rig_id)) with check (public.can_access_rig(rig_id));

revoke all on public.rig_highlights from anon, authenticated;
grant select on public.rig_highlights to authenticated;
-- Members pin and dismiss; the text and its links are the server's.
grant update (pinned, dismissed) on public.rig_highlights to authenticated;

-- The body the current highlights were pulled from, so an unchanged note
-- isn't sent to the AI again. Server-only (not in the notes update grant).
alter table public.rig_notes add column highlighted_body text;

-- Replaces a note's highlights with `p_texts` (a JSON array of strings) in one
-- step, if the note still says `p_body` (a newer edit gets its own run).
-- Pinned and dismissed highlights stay; a new one that repeats any kept one
-- (ignoring case and spacing) is left out, so a dismissed fact never returns.
create function public.apply_highlights(p_note_id uuid, p_body text, p_texts jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_note public.rig_notes%rowtype;
  v_added int;
begin
  select * into v_note from public.rig_notes where id = p_note_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_note.body is distinct from p_body then
    return jsonb_build_object('ok', false, 'reason', 'changed');
  end if;

  delete from public.rig_highlights where note_id = p_note_id and not pinned and not dismissed;

  with incoming as (
    select distinct on (lower(regexp_replace(btrim(t.value), '\s+', ' ', 'g')))
           left(btrim(t.value), 200) as text,
           lower(regexp_replace(btrim(t.value), '\s+', ' ', 'g')) as norm,
           t.ordinality
      from jsonb_array_elements_text(coalesce(p_texts, '[]'::jsonb)) with ordinality as t
     where btrim(t.value) <> ''
     order by lower(regexp_replace(btrim(t.value), '\s+', ' ', 'g')), t.ordinality
  ), added as (
    insert into public.rig_highlights (rig_id, note_id, text, created_at)
    select v_note.rig_id, p_note_id, i.text, now() + (i.ordinality * interval '1 millisecond')
      from incoming i
     where not exists (
       select 1 from public.rig_highlights h
        where h.note_id = p_note_id and lower(regexp_replace(btrim(h.text), '\s+', ' ', 'g')) = i.norm)
    returning 1
  )
  select count(*) into v_added from added;

  update public.rig_notes set highlighted_body = p_body where id = p_note_id;
  return jsonb_build_object('ok', true, 'added', v_added);
end;
$$;

revoke execute on function
  public.claim_recheck(uuid, uuid[], int),
  public.fail_recheck(uuid, timestamptz, text),
  public.apply_recheck(uuid, timestamptz, jsonb),
  public.apply_highlights(uuid, text, jsonb)
from public, anon, authenticated;
grant execute on function
  public.claim_recheck(uuid, uuid[], int),
  public.fail_recheck(uuid, timestamptz, text),
  public.apply_recheck(uuid, timestamptz, jsonb),
  public.apply_highlights(uuid, text, jsonb)
to service_role;

-- Trigger functions run as triggers only.
revoke execute on function public.bump_criterion_revision(), public.stamp_criterion_revision()
  from public, anon, authenticated;

-- Live: highlights and re-check results reach the other phone.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rig_highlights'
  ) then
    alter publication supabase_realtime add table public.rig_highlights;
  end if;
end $$;
