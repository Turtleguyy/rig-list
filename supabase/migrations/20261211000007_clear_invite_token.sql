-- Rig List: don't keep the sign-up invite token in the user's metadata.
-- The invite page passes it in signInWithOtp options.data so the "before user
-- created" hook can read it, but Supabase then stores it in
-- auth.users.raw_user_meta_data, and from there it goes into every JWT's
-- user_metadata. Once the invite is accepted it has no further use.

-- Same as 20261211000002_auth.sql, plus the metadata cleanup. `create or
-- replace` keeps the existing grants (authenticated only).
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

  -- The sign-up hook has already read it; drop it. New JWTs (next refresh)
  -- no longer carry it.
  update auth.users u
  set raw_user_meta_data = u.raw_user_meta_data - 'invite_token'
  where u.id = v_uid and u.raw_user_meta_data ? 'invite_token';

  return v_invite.list_id;
end;
$$;

-- Users who already signed up through an invite.
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'invite_token'
where raw_user_meta_data ? 'invite_token';
