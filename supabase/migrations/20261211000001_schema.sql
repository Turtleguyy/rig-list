-- Rig List: core schema (slice 2).
-- Access rules live in the _auth and _rls migrations. No family data here.

-- ---------------------------------------------------------------------------
-- People and lists
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table public.lists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  default_loan jsonb not null
    default '{"down": 30000, "apr": 8.5, "termYears": 10, "payoffYears": 5}'::jsonb,
  context text not null default '',
  created_at timestamptz not null default now()
);

create table public.list_criteria (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  name text not null,
  description text not null default '',
  kind text not null check (kind in ('must', 'nice')),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (id, list_id)
);
create index list_criteria_list_id_idx on public.list_criteria (list_id, position);

create table public.list_members (
  list_id uuid not null references public.lists (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'editor' check (role in ('owner', 'editor')),
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);
create index list_members_user_id_idx on public.list_members (user_id);

create table public.list_invites (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  -- 32 random bytes, URL-safe.
  token text not null unique
    default translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_'),
  role text not null default 'editor' check (role in ('owner', 'editor')),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index list_invites_list_id_idx on public.list_invites (list_id);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  name text not null,
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (id, list_id)
);
create index groups_list_id_idx on public.groups (list_id, position);

-- ---------------------------------------------------------------------------
-- Rigs
-- ---------------------------------------------------------------------------

create table public.rigs (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  name_raw text not null,
  year int,
  make text,
  model text,
  type text,
  price numeric, -- null = "Ask"
  location text,
  seller text,
  listing_urls text[] not null default '{}',
  tour_urls text[] not null default '{}',
  found_tour_urls text[] not null default '{}',
  length_ft numeric,
  dry_weight_lb numeric,
  gvwr_lb numeric,
  pin_weight_lb numeric,
  sleeps int,
  truck_class text check (truck_class in ('half', '3/4', '1-ton', '1-ton dually')),
  photo_path text,
  photo_source_url text,
  master text,
  verdict text,
  tone text check (tone in ('win', 'maybe', 'no')),
  status text not null default 'New'
    check (status in ('New', 'Contacted', 'Seen', 'Favorite', 'Pass', 'Sold')),
  research_status text not null default 'pending'
    check (research_status in ('pending', 'running', 'done', 'failed')),
  research_error text,
  research_started_at timestamptz,
  researched_at timestamptz,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, list_id)
);
create index rigs_list_id_idx on public.rigs (list_id);

create table public.rig_field_meta (
  rig_id uuid not null references public.rigs (id) on delete cascade,
  field text not null,
  origin text not null check (origin in ('ai', 'user')),
  source_url text,
  verified boolean not null default false,
  verified_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (rig_id, field)
);

create table public.rig_details (
  id uuid primary key default gen_random_uuid(),
  rig_id uuid not null references public.rigs (id) on delete cascade,
  section text not null,
  label text not null,
  value text not null default '',
  source_url text,
  origin text not null default 'user' check (origin in ('ai', 'user')),
  verified boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index rig_details_rig_id_idx on public.rig_details (rig_id, section, position);

create table public.rig_criteria (
  rig_id uuid not null references public.rigs (id) on delete cascade,
  criterion_id uuid not null references public.list_criteria (id) on delete cascade,
  result text not null default 'unknown' check (result in ('yes', 'partial', 'no', 'unknown')),
  note text,
  source_url text,
  origin text not null default 'user' check (origin in ('ai', 'user')),
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (rig_id, criterion_id)
);
create index rig_criteria_criterion_id_idx on public.rig_criteria (criterion_id);

create table public.rig_measurements (
  id uuid primary key default gen_random_uuid(),
  rig_id uuid not null references public.rigs (id) on delete cascade,
  area text not null,
  dimension text not null
    check (dimension in ('width', 'length', 'height', 'depth', 'headroom', 'other')),
  value_in numeric not null,
  note text,
  source text not null check (source in ('tape', 'spec')),
  origin text not null check (origin in ('ai', 'user')),
  verified boolean not null default false,
  taken_by uuid references auth.users (id) on delete set null,
  taken_at timestamptz,
  created_at timestamptz not null default now(),
  -- Tape rows are always ours and verified.
  check (source <> 'tape' or (origin = 'user' and verified))
);
create index rig_measurements_rig_id_idx on public.rig_measurements (rig_id);

create table public.measurement_drafts (
  id uuid primary key default gen_random_uuid(),
  rig_id uuid not null references public.rigs (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null default auth.uid(),
  raw_text text not null,
  status text not null default 'pending'
    check (status in ('pending', 'parsed', 'saved', 'failed')),
  parsed jsonb,
  created_at timestamptz not null default now()
);
create index measurement_drafts_rig_id_idx on public.measurement_drafts (rig_id);

-- One group per rig for now (unique (rig_id)); drop that to allow several.
-- The composite FKs guarantee rig and group belong to the same list.
create table public.rig_groups (
  rig_id uuid not null,
  group_id uuid not null,
  list_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (rig_id, group_id),
  unique (rig_id),
  foreign key (rig_id, list_id) references public.rigs (id, list_id) on delete cascade,
  foreign key (group_id, list_id) references public.groups (id, list_id) on delete cascade
);
create index rig_groups_group_id_idx on public.rig_groups (group_id);
create index rig_groups_list_id_idx on public.rig_groups (list_id);

create table public.rig_notes (
  id uuid primary key default gen_random_uuid(),
  rig_id uuid not null references public.rigs (id) on delete cascade,
  author_id uuid references auth.users (id) on delete cascade default auth.uid(),
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rig_id, author_id) -- nulls (imported notes) don't collide
);

create table public.user_list_prefs (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  down numeric not null,
  apr numeric not null,
  term_years int not null,
  payoff_years int not null default 0, -- 0 = none
  created_at timestamptz not null default now(),
  primary key (user_id, list_id)
);

create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  rig_id uuid references public.rigs (id) on delete set null,
  started_at timestamptz not null default now(),
  input_tokens int,
  output_tokens int,
  searches int,
  created_at timestamptz not null default now()
);
create index research_runs_list_started_idx on public.research_runs (list_id, started_at);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------

create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger rigs_set_updated_at before update on public.rigs
  for each row execute function public.set_updated_at();
create trigger rig_notes_set_updated_at before update on public.rig_notes
  for each row execute function public.set_updated_at();
