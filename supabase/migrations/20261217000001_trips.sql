create table public.trips (
 id uuid primary key default gen_random_uuid(),
 list_id uuid not null references public.lists(id) on delete cascade,
 name text not null check (length(trim(name)) between 1 and 200),
 created_at timestamptz not null default now(),
 unique (id, list_id)
);
create table public.trip_rigs (
 id uuid primary key default gen_random_uuid(),
 list_id uuid not null,
 trip_id uuid not null,
 rig_id uuid not null,
 toured boolean not null default false,
 unique (trip_id, rig_id),
 foreign key (trip_id, list_id) references public.trips(id, list_id) on delete cascade,
 foreign key (rig_id, list_id) references public.rigs(id, list_id) on delete cascade
);
create index trips_list_idx on public.trips(list_id);
create index trip_rigs_list_idx on public.trip_rigs(list_id);
create index trip_rigs_rig_idx on public.trip_rigs(rig_id);
alter table public.trips enable row level security;
alter table public.trip_rigs enable row level security;
create policy trips_members on public.trips for all to authenticated using (public.is_list_member(list_id)) with check (public.is_list_member(list_id));
create policy trip_rigs_members on public.trip_rigs for all to authenticated using (public.is_list_member(list_id)) with check (public.is_list_member(list_id));
revoke all on public.trips, public.trip_rigs from anon, authenticated;
grant select, insert, delete on public.trips, public.trip_rigs to authenticated;
grant update (name) on public.trips to authenticated;
grant update (toured) on public.trip_rigs to authenticated;
grant select, insert, update, delete on public.trips, public.trip_rigs to service_role;
alter publication supabase_realtime add table public.trips, public.trip_rigs;
