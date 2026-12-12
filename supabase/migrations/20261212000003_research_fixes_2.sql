-- Rig List: research review fixes, round 2 (slice 5).
--
-- apply_research: a criterion answered twice in one payload takes the first
-- answer instead of failing the whole write ("ON CONFLICT DO UPDATE command
-- cannot affect row a second time"), which would lose the run. The job
-- already sends one answer per criterion; this is the backstop.
--
-- Otherwise unchanged from 20261212000002_research_fixes.sql.

create or replace function public.apply_research(p_rig_id uuid, p_started_at timestamptz, p_payload jsonb)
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
  select distinct on (c.value->>'criterion_id')
         p_rig_id, (c.value->>'criterion_id')::uuid, c.value->>'result', nullif(c.value->>'note', ''),
         c.value->>'source_url', 'ai', false
    from jsonb_array_elements(coalesce(p_payload->'criteria', '[]'::jsonb)) with ordinality as c
   where exists (
     select 1 from public.list_criteria lc
      where lc.list_id = v_rig.list_id and lc.id::text = c.value->>'criterion_id')
   order by c.value->>'criterion_id', c.ordinality
  on conflict (rig_id, criterion_id) do update
    set result = excluded.result, note = excluded.note, source_url = excluded.source_url,
        origin = 'ai', verified = false
    where public.rig_criteria.origin = 'ai';

  -- Earlier AI answers this run didn't give go: a card shows one run's answers.
  delete from public.rig_criteria rc
   where rc.rig_id = p_rig_id and rc.origin = 'ai'
     and not exists (
       select 1 from jsonb_array_elements(coalesce(p_payload->'criteria', '[]'::jsonb)) as c
        where c->>'criterion_id' = rc.criterion_id::text);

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
