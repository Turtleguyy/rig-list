-- Rig List: Row Level Security (slice 2).
-- Everything is members-only. anon gets nothing. Owners manage invites and
-- members. Notes and drafts are editable only by their author. Loan prefs are
-- private to their user. Policies call the security-definer helpers from the
-- _auth migration.

-- ---------------------------------------------------------------------------
-- Table privileges: anon gets nothing; authenticated gets what RLS then narrows.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon;

-- Column-level update grants keep ownership and identity columns fixed.
revoke update on public.lists from authenticated;
grant update (name, default_loan, context) on public.lists to authenticated;

revoke update on public.list_members from authenticated;
grant update (role) on public.list_members to authenticated;

revoke update on public.list_invites from authenticated;
grant update (revoked_at, expires_at) on public.list_invites to authenticated;

revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;

-- Research runs are written by the server with the secret key only.
revoke insert, update, delete on public.research_runs from authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------

alter table public.profiles           enable row level security;
alter table public.lists              enable row level security;
alter table public.list_criteria      enable row level security;
alter table public.list_members       enable row level security;
alter table public.list_invites       enable row level security;
alter table public.groups             enable row level security;
alter table public.rigs               enable row level security;
alter table public.rig_field_meta     enable row level security;
alter table public.rig_details        enable row level security;
alter table public.rig_criteria       enable row level security;
alter table public.rig_measurements   enable row level security;
alter table public.measurement_drafts enable row level security;
alter table public.rig_groups         enable row level security;
alter table public.rig_notes          enable row level security;
alter table public.user_list_prefs    enable row level security;
alter table public.research_runs      enable row level security;

-- ---------------------------------------------------------------------------
-- profiles: see yourself and people you share a list with; edit only yourself.
-- Rows are created by the on_auth_user_created trigger.
-- ---------------------------------------------------------------------------

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.shares_list_with(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- lists: members read and edit (rename, context, default loan). Lists are
-- created only through bootstrap_list(); nothing deletes them yet.
-- ---------------------------------------------------------------------------

create policy lists_select on public.lists for select to authenticated
  using (public.is_list_member(id));
create policy lists_update on public.lists for update to authenticated
  using (public.is_list_member(id)) with check (public.is_list_member(id));

-- ---------------------------------------------------------------------------
-- list_members: members see who's in the list; only owners manage it, and an
-- owner can't change or remove their own row (no locking yourself out).
-- Invitees join through accept_invite().
-- ---------------------------------------------------------------------------

create policy list_members_select on public.list_members for select to authenticated
  using (public.is_list_member(list_id));
create policy list_members_insert on public.list_members for insert to authenticated
  with check (public.is_list_owner(list_id));
create policy list_members_update on public.list_members for update to authenticated
  using (public.is_list_owner(list_id) and user_id <> (select auth.uid()))
  with check (public.is_list_owner(list_id) and user_id <> (select auth.uid()));
create policy list_members_delete on public.list_members for delete to authenticated
  using (public.is_list_owner(list_id) and user_id <> (select auth.uid()));

-- ---------------------------------------------------------------------------
-- list_invites: owners only. Never selectable by anyone else.
-- The sign-up hook (supabase_auth_admin) may read them to validate a token.
-- ---------------------------------------------------------------------------

create policy list_invites_select on public.list_invites for select to authenticated
  using (public.is_list_owner(list_id));
create policy list_invites_insert on public.list_invites for insert to authenticated
  with check (public.is_list_owner(list_id) and created_by = (select auth.uid()));
create policy list_invites_update on public.list_invites for update to authenticated
  using (public.is_list_owner(list_id)) with check (public.is_list_owner(list_id));
create policy list_invites_delete on public.list_invites for delete to authenticated
  using (public.is_list_owner(list_id));
create policy list_invites_auth_hook on public.list_invites for select to supabase_auth_admin
  using (true);

-- ---------------------------------------------------------------------------
-- Shared list content: every member reads and writes.
-- Rig delete is allowed for members; the UI puts it behind a confirm.
-- ---------------------------------------------------------------------------

create policy groups_all on public.groups for all to authenticated
  using (public.is_list_member(list_id)) with check (public.is_list_member(list_id));

create policy list_criteria_all on public.list_criteria for all to authenticated
  using (public.is_list_member(list_id)) with check (public.is_list_member(list_id));

create policy rigs_select on public.rigs for select to authenticated
  using (public.is_list_member(list_id));
create policy rigs_insert on public.rigs for insert to authenticated
  with check (public.is_list_member(list_id) and created_by = (select auth.uid()));
create policy rigs_update on public.rigs for update to authenticated
  using (public.is_list_member(list_id)) with check (public.is_list_member(list_id));
create policy rigs_delete on public.rigs for delete to authenticated
  using (public.is_list_member(list_id));

-- rig_groups: the composite FKs already force rig and group into the same list.
create policy rig_groups_all on public.rig_groups for all to authenticated
  using (public.is_list_member(list_id)) with check (public.is_list_member(list_id));

-- Per-rig tables: member of the rig's list.
create policy rig_field_meta_all on public.rig_field_meta for all to authenticated
  using (public.can_access_rig(rig_id)) with check (public.can_access_rig(rig_id));

create policy rig_details_all on public.rig_details for all to authenticated
  using (public.can_access_rig(rig_id)) with check (public.can_access_rig(rig_id));

create policy rig_measurements_all on public.rig_measurements for all to authenticated
  using (public.can_access_rig(rig_id)) with check (public.can_access_rig(rig_id));

-- rig_criteria: also the criterion must belong to the rig's list.
create policy rig_criteria_select on public.rig_criteria for select to authenticated
  using (public.can_access_rig(rig_id));
create policy rig_criteria_insert on public.rig_criteria for insert to authenticated
  with check (public.can_access_rig(rig_id) and public.criterion_matches_rig(rig_id, criterion_id));
create policy rig_criteria_update on public.rig_criteria for update to authenticated
  using (public.can_access_rig(rig_id))
  with check (public.can_access_rig(rig_id) and public.criterion_matches_rig(rig_id, criterion_id));
create policy rig_criteria_delete on public.rig_criteria for delete to authenticated
  using (public.can_access_rig(rig_id));

-- ---------------------------------------------------------------------------
-- Author-owned rows: every member reads; only the author writes.
-- (Imported notes have a null author, so they're read-only for everyone.)
-- ---------------------------------------------------------------------------

create policy rig_notes_select on public.rig_notes for select to authenticated
  using (public.can_access_rig(rig_id));
create policy rig_notes_insert on public.rig_notes for insert to authenticated
  with check (author_id = (select auth.uid()) and public.can_access_rig(rig_id));
create policy rig_notes_update on public.rig_notes for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()) and public.can_access_rig(rig_id));
create policy rig_notes_delete on public.rig_notes for delete to authenticated
  using (author_id = (select auth.uid()));

create policy measurement_drafts_select on public.measurement_drafts for select to authenticated
  using (public.can_access_rig(rig_id));
create policy measurement_drafts_insert on public.measurement_drafts for insert to authenticated
  with check (author_id = (select auth.uid()) and public.can_access_rig(rig_id));
create policy measurement_drafts_update on public.measurement_drafts for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()) and public.can_access_rig(rig_id));
create policy measurement_drafts_delete on public.measurement_drafts for delete to authenticated
  using (author_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- user_list_prefs: private to the user (and only for lists they're in).
-- ---------------------------------------------------------------------------

create policy user_list_prefs_select on public.user_list_prefs for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_list_prefs_insert on public.user_list_prefs for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_list_member(list_id));
create policy user_list_prefs_update on public.user_list_prefs for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_list_member(list_id));
create policy user_list_prefs_delete on public.user_list_prefs for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- research_runs: members can read their list's usage; only the server writes.
-- ---------------------------------------------------------------------------

create policy research_runs_select on public.research_runs for select to authenticated
  using (public.is_list_member(list_id));
