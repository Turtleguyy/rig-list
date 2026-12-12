-- Rig List: AI research (slice 5).
--
-- The research route (app/api/research) checks membership with the user's
-- session, then calls these with the secret key. They are service-role only.
--
--   claim_research(rig, limit)  one step: time out stale runs in the list,
--                               refuse a second run of the same rig, enforce
--                               the daily budget, mark the rig running and
--                               count the run. Returns the run's start time,
--                               which identifies the run from then on.
--   apply_research(rig, started_at, payload)
--                               writes a validated result in one transaction,
--                               never touching a value whose field meta says
--                               origin 'user', and marks the rig done. A run
--                               that's no longer current (timed out, retried)
--                               writes nothing.
--   fail_research(rig, started_at, error)
--                               marks the current run failed.
--
-- Also: research status columns become server-only for updates, and rigs
-- join the realtime publication so cards update when research lands.

-- A run still 'running' this long after it started is treated as failed.
create function public.research_stale_after() returns interval
language sql immutable set search_path = '' as $$ select interval '6 minutes' $$;

create function public.claim_research(p_rig_id uuid, p_daily_limit int)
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

  -- Time out stale runs anywhere in the list, before deciding anything.
  update public.rigs
     set research_status = 'failed', research_error = 'Research timed out'
   where list_id = v_rig.list_id
     and research_status = 'running'
     and research_started_at < now() - public.research_stale_after();

  if v_rig.research_status = 'running'
     and v_rig.research_started_at >= now() - public.research_stale_after() then
    return jsonb_build_object('ok', false, 'reason', 'running');
  end if;

  -- Serialise budget checks per list so two claims can't both squeeze in.
  perform pg_advisory_xact_lock(hashtextextended('research:' || v_rig.list_id::text, 0));
  select count(*) into v_runs from public.research_runs
   where list_id = v_rig.list_id and started_at > now() - interval '24 hours';
  if v_runs >= p_daily_limit then
    return jsonb_build_object('ok', false, 'reason', 'budget', 'runs', v_runs);
  end if;

  update public.rigs
     set research_status = 'running', research_started_at = v_started, research_error = null
   where id = p_rig_id;
  insert into public.research_runs (list_id, rig_id, started_at)
  values (v_rig.list_id, p_rig_id, v_started)
  returning id into v_run_id;

  return jsonb_build_object(
    'ok', true,
    'run_id', v_run_id,
    'started_at', v_started,
    'list_id', v_rig.list_id
  );
end;
$$;

create function public.fail_research(p_rig_id uuid, p_started_at timestamptz, p_error text)
returns boolean
language sql security definer set search_path = '' as $$
  with done as (
    update public.rigs
       set research_status = 'failed', research_error = left(p_error, 500)
     where id = p_rig_id and research_status = 'running' and research_started_at = p_started_at
    returning 1
  )
  select exists (select 1 from done);
$$;

-- p_payload:
--   fields:   { <rigs column>: { value, source_url } }   card values, verdict,
--             tone, listing_urls (array), found_tour_urls (array)
--   criteria: [ { criterion_id, result, note, source_url } ]
--   details:  [ { section, label, value, source_url } ]   in display order
-- Returns { ok, reason?, fields: [written field names] }.
create function public.apply_research(p_rig_id uuid, p_started_at timestamptz, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rig public.rigs%rowtype;
  v_fields jsonb := coalesce(p_payload->'fields', '{}'::jsonb);
  v_set jsonb := '{}'::jsonb;
  v_key text;
  v_ours text[];
  v_written text[] := '{}';
  v_base int;
begin
  select * into v_rig from public.rigs where id = p_rig_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_rig.research_status <> 'running' or v_rig.research_started_at is distinct from p_started_at then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;

  -- Fields we entered ourselves (or imported) are never overwritten.
  select coalesce(array_agg(field), '{}') into v_ours
    from public.rig_field_meta where rig_id = p_rig_id and origin = 'user';

  for v_key in select jsonb_object_keys(v_fields) loop
    if v_key = any(array[
         'year', 'make', 'model', 'type', 'price', 'location', 'seller',
         'length_ft', 'dry_weight_lb', 'gvwr_lb', 'pin_weight_lb', 'sleeps',
         'truck_class', 'master', 'verdict', 'tone', 'listing_urls', 'found_tour_urls'])
       and not (v_key = any(v_ours)) then
      v_set := v_set || jsonb_build_object(v_key, v_fields->v_key->'value');
      v_written := v_written || v_key;
    end if;
  end loop;

  update public.rigs r set
    year            = case when v_set ? 'year'            then (v_set->>'year')::int else r.year end,
    make            = case when v_set ? 'make'            then v_set->>'make' else r.make end,
    model           = case when v_set ? 'model'           then v_set->>'model' else r.model end,
    type            = case when v_set ? 'type'            then v_set->>'type' else r.type end,
    price           = case when v_set ? 'price'           then (v_set->>'price')::numeric else r.price end,
    location        = case when v_set ? 'location'        then v_set->>'location' else r.location end,
    seller          = case when v_set ? 'seller'          then v_set->>'seller' else r.seller end,
    length_ft       = case when v_set ? 'length_ft'       then (v_set->>'length_ft')::numeric else r.length_ft end,
    dry_weight_lb   = case when v_set ? 'dry_weight_lb'   then (v_set->>'dry_weight_lb')::numeric else r.dry_weight_lb end,
    gvwr_lb         = case when v_set ? 'gvwr_lb'         then (v_set->>'gvwr_lb')::numeric else r.gvwr_lb end,
    pin_weight_lb   = case when v_set ? 'pin_weight_lb'   then (v_set->>'pin_weight_lb')::numeric else r.pin_weight_lb end,
    sleeps          = case when v_set ? 'sleeps'          then (v_set->>'sleeps')::int else r.sleeps end,
    truck_class     = case when v_set ? 'truck_class'     then v_set->>'truck_class' else r.truck_class end,
    master          = case when v_set ? 'master'          then v_set->>'master' else r.master end,
    verdict         = case when v_set ? 'verdict'         then v_set->>'verdict' else r.verdict end,
    tone            = case when v_set ? 'tone'            then v_set->>'tone' else r.tone end,
    listing_urls    = case when v_set ? 'listing_urls'
                           then array(select jsonb_array_elements_text(v_set->'listing_urls')) else r.listing_urls end,
    found_tour_urls = case when v_set ? 'found_tour_urls'
                           then array(select jsonb_array_elements_text(v_set->'found_tour_urls')) else r.found_tour_urls end,
    research_status = 'done',
    research_error  = null,
    researched_at   = now()
  where r.id = p_rig_id;

  insert into public.rig_field_meta (rig_id, field, origin, source_url, verified, verified_by)
  select p_rig_id, f, 'ai', v_fields->f->>'source_url', false, null
    from unnest(v_written) as f
  on conflict (rig_id, field) do update
    set origin = 'ai', source_url = excluded.source_url, verified = false, verified_by = null
    where public.rig_field_meta.origin = 'ai';

  -- Criteria: only this list's criteria, and never a result we set ourselves.
  insert into public.rig_criteria (rig_id, criterion_id, result, note, source_url, origin, verified)
  select p_rig_id, (c->>'criterion_id')::uuid, c->>'result', nullif(c->>'note', ''), c->>'source_url', 'ai', false
    from jsonb_array_elements(coalesce(p_payload->'criteria', '[]'::jsonb)) as c
   where exists (
     select 1 from public.list_criteria lc
      where lc.list_id = v_rig.list_id and lc.id::text = c->>'criterion_id')
  on conflict (rig_id, criterion_id) do update
    set result = excluded.result, note = excluded.note, source_url = excluded.source_url,
        origin = 'ai', verified = false
    where public.rig_criteria.origin = 'ai';

  -- Details: replace the previous AI lines; skip any line we already have
  -- under the same section and label.
  delete from public.rig_details where rig_id = p_rig_id and origin = 'ai';
  select coalesce(max(position) + 1, 0) into v_base from public.rig_details where rig_id = p_rig_id;
  insert into public.rig_details (rig_id, section, label, value, source_url, origin, verified, position)
  select p_rig_id, d.value->>'section', coalesce(d.value->>'label', ''), d.value->>'value', d.value->>'source_url',
         'ai', false, v_base + d.ordinality::int
    from jsonb_array_elements(coalesce(p_payload->'details', '[]'::jsonb)) with ordinality as d
   where coalesce(d.value->>'value', '') <> ''
     and not exists (
       select 1 from public.rig_details u
        where u.rig_id = p_rig_id and u.origin = 'user'
          and lower(u.section) = lower(d.value->>'section')
          and lower(u.label) = lower(coalesce(d.value->>'label', '')));

  return jsonb_build_object('ok', true, 'fields', to_jsonb(v_written));
end;
$$;

revoke execute on function
  public.research_stale_after(),
  public.claim_research(uuid, int),
  public.fail_research(uuid, timestamptz, text),
  public.apply_research(uuid, timestamptz, jsonb)
from public, anon, authenticated;
grant execute on function
  public.research_stale_after(),
  public.claim_research(uuid, int),
  public.fail_research(uuid, timestamptz, text),
  public.apply_research(uuid, timestamptz, jsonb)
to service_role;

-- Research state is the server's to change. Members still insert new rigs as
-- 'pending' (insert grant unchanged).
revoke update (research_status, research_error, research_started_at, researched_at)
  on public.rigs from authenticated;

-- Cards update live when research lands.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;
alter publication supabase_realtime add table public.rigs;
