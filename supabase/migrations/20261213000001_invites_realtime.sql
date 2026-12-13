-- Rig List slice 6: invite preview and live updates.

-- ---------------------------------------------------------------------------
-- What an invite link is for, before you sign in: the list's name and who
-- sent it. Only for a live token (not expired, not revoked); a dead one
-- returns no row, so the page can say so before you type your email.
-- Invite rows stay unselectable for everyone but owners: this returns two
-- strings for a token you already hold (32 random bytes), nothing else.
-- `already_member` lets a signed-in member skip "Join".
-- ---------------------------------------------------------------------------

create function public.invite_preview(p_token text)
returns table (list_name text, invited_by text, already_member boolean)
language sql stable security definer set search_path = '' as $$
  select
    l.name,
    coalesce(nullif(trim(p.display_name), ''), 'Someone'),
    exists (
      select 1 from public.list_members m
      where m.list_id = i.list_id and m.user_id = (select auth.uid())
    )
  from public.list_invites i
  join public.lists l on l.id = i.list_id
  left join public.profiles p on p.id = i.created_by
  where i.token = p_token and i.revoked_at is null and i.expires_at > now();
$$;

revoke execute on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Live updates: the list screen re-reads when anything it shows changes.
-- Realtime applies each table's RLS to inserts and updates, so a member only
-- hears about their own lists. (Deletes carry just the primary key; the
-- screen ignores ids it doesn't show.) rigs joined in slice 5.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'lists', 'list_members', 'groups', 'list_criteria', 'rig_groups', 'rig_criteria',
    'rig_details', 'rig_field_meta', 'rig_notes', 'rig_measurements', 'user_list_prefs',
    -- names on notes; RLS shows only people you share a list with
    'profiles'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- accept_invite: as in 20261211000007_clear_invite_token.sql, and it also
-- drops the display_name an invitee typed at sign-up. The profile trigger
-- already copied it into profiles, which is where names live (and change);
-- a copy left in the metadata would ride in every JWT and go stale.
-- ---------------------------------------------------------------------------

create or replace function public.accept_invite(p_token text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.list_invites;
begin
  if v_uid is null then
    raise exception 'Sign in to accept this invite.' using errcode = '28000';
  end if;

  select * into v_invite
  from public.list_invites i
  where i.token = p_token and i.revoked_at is null and i.expires_at > now();

  if not found then
    raise exception 'This invite link is invalid or has expired.' using errcode = 'P0001';
  end if;

  -- Never downgrade an existing member (e.g. the owner opening their own link).
  insert into public.list_members (list_id, user_id, role)
  values (v_invite.list_id, v_uid, v_invite.role)
  on conflict (list_id, user_id) do nothing;

  -- The sign-up hook and the profile trigger have read these; drop them. New
  -- JWTs (next refresh) no longer carry them.
  update auth.users u
  set raw_user_meta_data = u.raw_user_meta_data - 'invite_token' - 'display_name'
  where u.id = v_uid and (u.raw_user_meta_data ? 'invite_token' or u.raw_user_meta_data ? 'display_name');

  return v_invite.list_id;
end;
$$;
