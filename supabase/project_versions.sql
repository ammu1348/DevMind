-- DevMind Phase 4: persistent version history.
-- Run this in Supabase SQL Editor. Review before applying.
-- NOTE: ON DELETE CASCADE means deleting a project deletes its version
-- history too. Existing project deletion behaviour is preserved.
create table if not exists public.project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  version_number int not null check (version_number > 0),
  prompt text not null,
  requirements text not null,
  files jsonb not null,
  plan jsonb not null,
  test_results jsonb not null default '[]'::jsonb,
  repair_report jsonb,
  created_at timestamptz not null default now(),
  unique (project_id, version_number)
);

alter table public.project_versions enable row level security;

drop policy if exists "Users can view own versions" on public.project_versions;
create policy "Users can view own versions"
  on public.project_versions for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own versions" on public.project_versions;
create policy "Users can insert own versions"
  on public.project_versions for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.user_id = auth.uid()
    )
  );
-- No update/delete policies: history is append-only.
-- Restore creates a new version instead of deleting history.
