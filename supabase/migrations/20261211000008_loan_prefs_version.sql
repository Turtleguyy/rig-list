-- Loan prefs: ordering and reset.
--
-- version: stamped by the database on every insert and update from one
-- sequence, so it only ever grows (even if a row is deleted and made again).
-- A client keeps the version of its own last write and ignores any read older
-- than that, so a refresh fetched before the write landed can't undo it, while
-- a newer write from another phone or tab still comes through.
--
-- custom: false = "follow the list's defaults". Reset is now an upsert with
-- custom = false (so it gets a version too) instead of a delete; the stored
-- numbers are ignored while it's false.

create sequence public.user_list_prefs_version_seq as bigint;

alter table public.user_list_prefs
  add column version bigint not null default nextval('public.user_list_prefs_version_seq'),
  add column custom boolean not null default true;

-- security definer: the caller needs no rights on the sequence.
create function public.stamp_prefs_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.version := nextval('public.user_list_prefs_version_seq');
  return new;
end;
$$;

revoke execute on function public.stamp_prefs_version() from public, anon, authenticated;

create trigger user_list_prefs_stamp_version
  before insert or update on public.user_list_prefs
  for each row execute function public.stamp_prefs_version();

-- version stays server-only (no update grant); custom is the user's to set.
grant update (custom) on public.user_list_prefs to authenticated;
