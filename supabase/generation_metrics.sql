-- DevMind Phase 5: per-generation observability metrics.
-- Run in Supabase SQL Editor after review.
create table if not exists public.generation_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  request_id text not null unique,
  kind text not null check (kind in ('generate', 'edit')),
  outcome text not null check (outcome in ('completed', 'failed')),
  total_latency_ms int,
  ai_calls int not null default 0,
  fixer_attempts int not null default 0,
  repairs_accepted int not null default 0,
  repairs_rejected int not null default 0,
  rollbacks int not null default 0,
  static_passed boolean,
  runtime_verification text not null default 'offline',
  functional_verification text not null default 'offline',
  token_usage jsonb,
  agent_durations jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.generation_metrics enable row level security;
drop policy if exists "Users can view own metrics" on public.generation_metrics;
create policy "Users can view own metrics"
  on public.generation_metrics for select using (auth.uid() = user_id);
drop policy if exists "Users can insert own metrics" on public.generation_metrics;
create policy "Users can insert own metrics"
  on public.generation_metrics for insert with check (auth.uid() = user_id);
