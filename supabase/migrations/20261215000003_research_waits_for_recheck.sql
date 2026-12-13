-- Research and a re-check must not run on one rig at once: the one that
-- lands last would write over the other's answers, verdict and tone.
-- claim_recheck already skips rigs being researched; this makes claim_research
-- refuse a rig being re-checked. Otherwise as in 20261215000001_tuesday.sql.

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

  -- A re-check on this rig would write over research's answers (or research
  -- over the re-check's): one at a time.
  if v_rig.recheck_status = 'running'
     and v_rig.recheck_started_at >= now() - public.research_stale_after() then
    return jsonb_build_object('ok', false, 'reason', 'rechecking');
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
