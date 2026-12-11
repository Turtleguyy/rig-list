-- Rig List: explicit table privileges for the Data API roles.
-- This project doesn't auto-grant new public tables to authenticated or
-- service_role, so every grant is spelled out here. RLS (the _rls migration)
-- still decides which rows each user sees. anon gets nothing.

-- Server jobs and scripts (secret key): full access, bypasses RLS.
grant select, insert, update, delete on all tables in schema public to service_role;

-- Signed-in users: only the operations their policies allow.
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

grant select on public.lists to authenticated;
grant update (name, default_loan, context) on public.lists to authenticated;

grant select, insert, delete on public.list_members to authenticated;
grant update (role) on public.list_members to authenticated;

grant select, insert, delete on public.list_invites to authenticated;
grant update (revoked_at, expires_at) on public.list_invites to authenticated;

grant select, insert, update, delete on
  public.list_criteria,
  public.groups,
  public.rigs,
  public.rig_field_meta,
  public.rig_details,
  public.rig_criteria,
  public.rig_measurements,
  public.measurement_drafts,
  public.rig_groups,
  public.rig_notes,
  public.user_list_prefs
to authenticated;

grant select on public.research_runs to authenticated;
