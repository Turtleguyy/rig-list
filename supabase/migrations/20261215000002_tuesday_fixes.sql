-- Fixes to the Tuesday migration, found by its database tests.
--
-- 1. service_role had no access to rig_highlights: the grants migration's
--    "all tables" grant covered only the tables that existed then.
-- 2. apply_recheck appended to a text[] with ||, which reads the field name as
--    an array literal and fails. array_append instead.

grant select, insert, update, delete on public.rig_highlights to service_role;

create or replace function public.apply_recheck(p_rig_id uuid, p_started_at timestamptz, p_payload jsonb)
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
    v_written := array_append(v_written, 'verdict');
  end if;
  if p_payload->>'tone' in ('win', 'maybe', 'no') and not ('tone' = any(v_ours)) then
    update public.rigs set tone = p_payload->>'tone' where id = p_rig_id;
    v_written := array_append(v_written, 'tone');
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
