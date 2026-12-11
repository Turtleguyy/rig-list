-- Rig List: limit UPDATE to editable columns.
-- Table-level UPDATE let a member rewrite identity and ownership columns
-- (rigs.created_by, rigs.list_id, rig_details.rig_id, …). RLS only checks
-- membership, so moving a rig to another list or forging attribution passed.
-- Now ids, list/rig links, authors and timestamps are fixed after insert.
-- (updated_at is still set by its trigger; column grants don't apply to that.)
--
-- Exception: tables keyed for upsert (rig_field_meta, rig_criteria, rig_notes,
-- user_list_prefs, rig_groups) keep UPDATE on their key columns, because
-- PostgREST's upsert re-sets every supplied column, keys included. Their RLS
-- WITH CHECK already pins those keys: the row must stay yours (author/user =
-- you), inside a list you belong to, with the criterion in the rig's list and
-- the group in the rig's list (composite FKs).

revoke update on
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
from authenticated;

grant update (name, description, kind, position) on public.list_criteria to authenticated;

grant update (name, position) on public.groups to authenticated;

grant update (
  name_raw, year, make, model, type, price, location, seller,
  listing_urls, tour_urls, found_tour_urls,
  length_ft, dry_weight_lb, gvwr_lb, pin_weight_lb, sleeps, truck_class,
  photo_path, photo_source_url, master, verdict, tone, status,
  research_status, research_error, research_started_at, researched_at
) on public.rigs to authenticated;

grant update (rig_id, field, origin, source_url, verified, verified_by) on public.rig_field_meta to authenticated;

grant update (section, label, value, source_url, origin, verified, position)
  on public.rig_details to authenticated;

grant update (rig_id, criterion_id, result, note, source_url, origin, verified) on public.rig_criteria to authenticated;

grant update (area, dimension, value_in, note, source, origin, verified, taken_by, taken_at)
  on public.rig_measurements to authenticated;

grant update (raw_text, status, parsed) on public.measurement_drafts to authenticated;

-- Re-filing a rig changes its group; the composite FK keeps it in the same list.
grant update (rig_id, group_id, list_id) on public.rig_groups to authenticated;

grant update (rig_id, author_id, body) on public.rig_notes to authenticated;

grant update (user_id, list_id, down, apr, term_years, payoff_years) on public.user_list_prefs to authenticated;
