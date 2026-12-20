-- Run only if Render log shows 403 permission denied for project_versions.
-- RLS policies stay enabled and unchanged; this only grants table access
-- to logged-in users, still restricted by the own-row policies.
grant select, insert on public.project_versions to authenticated;
