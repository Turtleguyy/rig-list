-- Research in parts (speed pass). A run is three web lookups at once (specs,
-- listings, tour) and then a verdict step. Each part writes as soon as it
-- lands, so the card fills in while the rest is still working, and the run
-- says what it's doing in rigs.research_progress.
--
-- apply_research stays for now: the site that's live while this migration
-- lands still calls it. It can go once the new code is deployed.

-- {at, steps: {specs, listings, tour, verdict}, now}: server-only, like the
-- other research_* columns (the column update grants never include it).
alter table public.rigs add column research_progress jsonb;

-- Writes one part of a running research run. Same rules as apply_research:
-- only while this run is the rig's live run, never over a field, answer or
-- detail line that's ours. p_payload:
--   fields:   {field: {value, source_url}}, written as unverified AI values
--   criteria: [{criterion_id, result, note, source_url}], upserted
--   sections: the detail sections this part owns: their AI lines are
--             replaced by `details` (lines in other sections are ignored)
--   details:  [{section, label, value, source_url}]
--   finish:   true on the run's last write: AI answers not in `criteria` go,
--             AI lines outside `keep_sections` (the parts' sections) go, and
--             the run ends: done, or failed with `error`
create function public.apply_research_part(p_rig_id uuid, p_started_at timestamptz, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rig public.rigs%rowtype;
  v_fields jsonb := coalesce(p_payload->'fields', '{}'::jsonb);
  v_set jsonb := '{}'::jsonb;
  v_key text;
  v_ours text[];
  v_written text[] := '{}';
  v_sections text[];
  v_base int;
  v_finish boolean := coalesce((p_payload->>'finish')::boolean, false);
  v_error text := nullif(p_payload->>'error', '');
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

  if v_set <> '{}'::jsonb then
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
                             then array(select jsonb_array_elements_text(v_set->'found_tour_urls')) else r.found_tour_urls end
    where r.id = p_rig_id;

    insert into public.rig_field_meta (rig_id, field, origin, source_url, verified, verified_by)
    select p_rig_id, f, 'ai', v_fields->f->>'source_url', false, null
      from unnest(v_written) as f
    on conflict (rig_id, field) do update
      set origin = 'ai', source_url = excluded.source_url, verified = false, verified_by = null
      where public.rig_field_meta.origin = 'ai';
  end if;

  -- Criteria: only this list's criteria, and never a result we set ourselves.
  if p_payload ? 'criteria' then
    insert into public.rig_criteria (rig_id, criterion_id, result, note, source_url, origin, verified)
    select distinct on (c.value->>'criterion_id')
           p_rig_id, (c.value->>'criterion_id')::uuid, c.value->>'result', nullif(c.value->>'note', ''),
           c.value->>'source_url', 'ai', false
      from jsonb_array_elements(p_payload->'criteria') with ordinality as c
     where c.value->>'result' in ('yes', 'partial', 'no', 'unknown')
       and exists (
         select 1 from public.list_criteria lc
          where lc.list_id = v_rig.list_id and lc.id::text = c.value->>'criterion_id')
     order by c.value->>'criterion_id', c.ordinality
    on conflict (rig_id, criterion_id) do update
      set result = excluded.result, note = excluded.note, source_url = excluded.source_url,
          origin = 'ai', verified = false
      where public.rig_criteria.origin = 'ai';

    -- The run's last write gives every answer: earlier AI answers it didn't
    -- give go, so a card shows one run's answers.
    if v_finish then
      delete from public.rig_criteria rc
       where rc.rig_id = p_rig_id and rc.origin = 'ai'
         and not exists (
           select 1 from jsonb_array_elements(p_payload->'criteria') as c
            where c->>'criterion_id' = rc.criterion_id::text);
    end if;
  end if;

  -- Details: replace this part's previous AI lines; skip any line we already
  -- have under the same section and label.
  v_sections := array(select lower(s) from jsonb_array_elements_text(coalesce(p_payload->'sections', '[]'::jsonb)) as s);
  if cardinality(v_sections) > 0 then
    delete from public.rig_details
     where rig_id = p_rig_id and origin = 'ai' and lower(section) = any(v_sections);
    select coalesce(max(position) + 1, 0) into v_base from public.rig_details where rig_id = p_rig_id;
    insert into public.rig_details (rig_id, section, label, value, source_url, origin, verified, position)
    select p_rig_id, d.value->>'section', coalesce(d.value->>'label', ''), d.value->>'value', d.value->>'source_url',
           'ai', false, v_base + d.ordinality::int
      from jsonb_array_elements(coalesce(p_payload->'details', '[]'::jsonb)) with ordinality as d
     where coalesce(d.value->>'value', '') <> ''
       and lower(d.value->>'section') = any(v_sections)
       and not exists (
         select 1 from public.rig_details u
          where u.rig_id = p_rig_id and u.origin = 'user'
            and lower(u.section) = lower(d.value->>'section')
            and lower(u.label) = lower(coalesce(d.value->>'label', '')));
  end if;

  -- Older runs could write lines under any section; the parts own theirs.
  if v_finish and p_payload ? 'keep_sections' then
    delete from public.rig_details
     where rig_id = p_rig_id and origin = 'ai'
       and lower(section) <> all(array(
         select lower(s) from jsonb_array_elements_text(p_payload->'keep_sections') as s));
  end if;

  if v_finish then
    update public.rigs set
      research_status   = case when v_error is null then 'done' else 'failed' end,
      research_error    = left(v_error, 500),
      researched_at     = now(),
      research_progress = null
    where id = p_rig_id;
  end if;

  return jsonb_build_object('ok', true, 'fields', to_jsonb(v_written));
end;
$$;

revoke execute on function public.apply_research_part(uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.apply_research_part(uuid, timestamptz, jsonb) to service_role;
