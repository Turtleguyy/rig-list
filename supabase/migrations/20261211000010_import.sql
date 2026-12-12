-- Rig List: what the old-tracker import (slice 3b) needs.
--   rigs.legacy_id      the old tracker's doc id, so re-running the import
--                       updates the same rigs instead of adding copies.
--   rig_notes.imported  notes carried over from the old tracker ("From the
--                       old tracker"); they have no author.
--   rig-photos bucket   private; members read their list's photos through
--                       signed URLs. Only the server writes (secret key).
-- No family data here: the import script reads that from import/.

alter table public.rigs add column legacy_id text;
alter table public.rigs add constraint rigs_list_legacy_id_key unique (list_id, legacy_id);

alter table public.rig_notes add column imported boolean not null default false;
alter table public.rig_notes add constraint rig_notes_imported_no_author
  check (not imported or author_id is null);

-- Members can insert rigs and notes, so pin the import-only columns: a
-- member's row can't claim a legacy id or pose as an imported note.
-- (UPDATE is already column-granted, and neither column is in that list.)
revoke insert on public.rigs, public.rig_notes from authenticated;
grant insert (
  id, list_id, name_raw, year, make, model, type, price, location, seller,
  listing_urls, tour_urls, found_tour_urls,
  length_ft, dry_weight_lb, gvwr_lb, pin_weight_lb, sleeps, truck_class,
  photo_path, photo_source_url, master, verdict, tone, status,
  research_status, research_error, research_started_at, researched_at, created_by
) on public.rigs to authenticated;
grant insert (id, rig_id, author_id, body) on public.rig_notes to authenticated;

-- ---------------------------------------------------------------------------
-- Photos: rig-photos/<list_id>/<rig_id>.jpg
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rig-photos', 'rig-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- The list id is the first folder of the path. A malformed path reads as no
-- list (null), which is_list_member() refuses, instead of failing the cast.
create function public.rig_photo_list_id(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end;
$$;

create policy rig_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'rig-photos' and public.is_list_member(public.rig_photo_list_id(name)));
