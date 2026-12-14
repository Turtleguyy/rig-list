-- Cleanup after the research speed pass: the live site now writes research
-- in parts (apply_research_part). The whole-run apply_research was kept only
-- for the site that was live while 20261216000001_research_parts.sql landed.

drop function public.apply_research(uuid, timestamptz, jsonb);
