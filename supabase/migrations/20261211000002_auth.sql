-- Rig List: profiles trigger, access helpers, RPCs and the sign-up gate (slice 2).

-- ---------------------------------------------------------------------------
-- Profile on sign-up
-- ---------------------------------------------------------------------------

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
      split_part(coalesce(new.email, ''), '@', 1)
    )
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Access helpers (used by RLS policies). security definer so a policy on
-- list_members can call them without recursing into list_members' own RLS.
-- ---------------------------------------------------------------------------

create function public.is_list_member(p_list_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.list_members m
    where m.list_id = p_list_id and m.user_id = (select auth.uid())
  );
$$;

create function public.is_list_owner(p_list_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.list_members m
    where m.list_id = p_list_id and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

-- Member of the list this rig belongs to.
create function public.can_access_rig(p_rig_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.rigs r
    join public.list_members m on m.list_id = r.list_id
    where r.id = p_rig_id and m.user_id = (select auth.uid())
  );
$$;

-- The criterion belongs to the same list as the rig.
create function public.criterion_matches_rig(p_rig_id uuid, p_criterion_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.rigs r
    join public.list_criteria c on c.list_id = r.list_id
    where r.id = p_rig_id and c.id = p_criterion_id
  );
$$;

-- The caller and p_user_id are in at least one list together.
create function public.shares_list_with(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.list_members a
    join public.list_members b on b.list_id = a.list_id
    where a.user_id = (select auth.uid()) and b.user_id = p_user_id
  );
$$;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Join a list from an invite link. Returns the list id.
create function public.accept_invite(p_token text) returns uuid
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

  return v_invite.list_id;
end;
$$;

-- First-list bootstrap: return the caller's list, creating "Our rigs" (with
-- them as owner) if they have none. Serialized per user so two tabs can't
-- create two lists.
create function public.bootstrap_list() returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_list uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in.' using errcode = '28000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('bootstrap_list:' || v_uid::text, 0));

  select m.list_id into v_list
  from public.list_members m
  where m.user_id = v_uid
  order by m.created_at
  limit 1;

  if v_list is not null then
    return v_list;
  end if;

  insert into public.lists (name, created_by) values ('Our rigs', v_uid)
  returning id into v_list;
  insert into public.list_members (list_id, user_id, role) values (v_list, v_uid, 'owner');

  return v_list;
end;
$$;

-- Lock every function down, then grant only what's needed.
revoke execute on function
  public.handle_new_user(),
  public.is_list_member(uuid),
  public.is_list_owner(uuid),
  public.can_access_rig(uuid),
  public.criterion_matches_rig(uuid, uuid),
  public.shares_list_with(uuid),
  public.accept_invite(text),
  public.bootstrap_list(),
  public.set_updated_at()
from public, anon, authenticated;

grant execute on function
  public.is_list_member(uuid),
  public.is_list_owner(uuid),
  public.can_access_rig(uuid),
  public.criterion_matches_rig(uuid, uuid),
  public.shares_list_with(uuid),
  public.accept_invite(text),
  public.bootstrap_list()
to authenticated;

-- ---------------------------------------------------------------------------
-- Sign-up gate
-- ---------------------------------------------------------------------------

-- Not exposed through the Data API. Written from the ALLOWED_SIGNUP_EMAILS and
-- OPEN_SIGNUP env vars by scripts/sync-signup-config.ts (via the RPC below).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.signup_config (
  id boolean primary key default true check (id), -- single row
  allowed_emails text[] not null default '{}',
  open_signup boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into private.signup_config default values;

create function public.set_signup_config(p_allowed_emails text[], p_open_signup boolean)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update private.signup_config
  set allowed_emails = coalesce(
        (select array_agg(distinct lower(trim(e)) order by lower(trim(e)))
         from unnest(p_allowed_emails) as e
         where trim(e) <> ''),
        '{}'),
      open_signup = coalesce(p_open_signup, false),
      updated_at = now()
  where id;
end;
$$;
revoke execute on function public.set_signup_config(text[], boolean) from public, anon, authenticated;
grant execute on function public.set_signup_config(text[], boolean) to service_role;

-- "Before user created" auth hook. Enable it in the dashboard:
-- Authentication → Hooks → Before User Created → Postgres → public.hook_before_user_created.
-- Allows the sign-up if open sign-up is on, the email is on the allow-list,
-- or the sign-up metadata carries a valid invite_token. Only runs when a user
-- is created, so existing users signing in are never blocked.
-- Not security definer (per Supabase's guidance): supabase_auth_admin gets
-- explicit, read-only grants instead.
create function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(event -> 'user' ->> 'email', '')));
  v_token text := nullif(trim(coalesce(
    event -> 'user' -> 'user_metadata' ->> 'invite_token',
    event -> 'user' -> 'raw_user_meta_data' ->> 'invite_token',
    ''
  )), '');
  v_open boolean;
  v_allowed text[];
begin
  select c.open_signup, c.allowed_emails into v_open, v_allowed
  from private.signup_config c
  where c.id;

  if coalesce(v_open, false) then
    return '{}'::jsonb;
  end if;

  if v_email <> '' and v_email = any (coalesce(v_allowed, '{}')) then
    return '{}'::jsonb;
  end if;

  if v_token is not null and exists (
    select 1 from public.list_invites i
    where i.token = v_token and i.revoked_at is null and i.expires_at > now()
  ) then
    return '{}'::jsonb;
  end if;

  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Rig List is invite-only for now.'
    )
  );
end;
$$;

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
grant usage on schema public to supabase_auth_admin;
grant usage on schema private to supabase_auth_admin;
grant select on private.signup_config to supabase_auth_admin;
grant select on public.list_invites to supabase_auth_admin;
