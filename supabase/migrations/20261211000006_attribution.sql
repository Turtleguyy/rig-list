-- Rig List: "who verified" and "who measured" come from the session, not the client.
-- RLS only checks list membership, so without this any member could write
-- someone else's id into rig_field_meta.verified_by or rig_measurements.taken_by.
--
-- For signed-in users (auth.uid() is set), triggers overwrite those columns:
--   verified_by: you, when a row becomes verified; kept as-is while it stays
--                verified; cleared when it's unverified.
--   taken_by:    you, on insert; never changes afterwards.
-- Server jobs and the import run with the secret key (auth.uid() is null);
-- their values are trusted and kept.

create function public.stamp_verified_by() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return new; -- service role: trusted
  end if;

  if not new.verified then
    new.verified_by := null;
  elsif tg_op = 'INSERT' or not old.verified then
    new.verified_by := v_uid;
  else
    new.verified_by := old.verified_by;
  end if;
  return new;
end;
$$;

create trigger rig_field_meta_stamp_verified_by
  before insert or update on public.rig_field_meta
  for each row execute function public.stamp_verified_by();

create function public.stamp_taken_by() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return new; -- service role: trusted
  end if;

  if tg_op = 'INSERT' then
    new.taken_by := v_uid;
  else
    new.taken_by := old.taken_by;
  end if;
  return new;
end;
$$;

create trigger rig_measurements_stamp_taken_by
  before insert or update on public.rig_measurements
  for each row execute function public.stamp_taken_by();

revoke execute on function public.stamp_verified_by(), public.stamp_taken_by()
  from public, anon, authenticated;
