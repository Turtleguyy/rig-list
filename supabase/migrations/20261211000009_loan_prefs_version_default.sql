-- Fix for 20261211000008: a column default runs as the caller, before any
-- trigger, so nextval() there needs the signed-in user to have USAGE on the
-- sequence (they don't, and shouldn't). The security-definer trigger stamps
-- every insert and update anyway, so the default only has to satisfy NOT NULL.
-- Rows that already exist keep the versions they were given.

alter table public.user_list_prefs alter column version set default 0;
