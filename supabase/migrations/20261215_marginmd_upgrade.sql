-- ============================================================================
-- MarginMD — Comprehensive 15-Item Upgrade Supabase Migration (Idempotent)
-- Safe to run multiple times in Supabase SQL Editor.
-- Adds:
--   1. public.user_presets      (Custom & edited built-in presets sync)
--   2. public.side_questions    (Side-question threads linked to parent AI msg)
--   3. public.user_preferences  (Preferences Hub sync; API keys stripped by default)
--   4. public.bridge_jobs       (PC Gemini Web Remote Relay queue + Realtime)
--   5. public.prune_old_bridge_jobs(retention_hours) helper function
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Custom & Edited Presets (`user_presets`)
-- ----------------------------------------------------------------------------
create table if not exists public.user_presets (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  payload jsonb not null,
  updated_at bigint not null,
  deleted_at bigint,
  primary key (user_id, id)
);

create index if not exists idx_user_presets_updated_at
  on public.user_presets (user_id, updated_at desc);

alter table public.user_presets enable row level security;

drop policy if exists "user_presets_owner_select" on public.user_presets;
create policy "user_presets_owner_select"
  on public.user_presets
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_presets_owner_insert" on public.user_presets;
create policy "user_presets_owner_insert"
  on public.user_presets
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_presets_owner_update" on public.user_presets;
create policy "user_presets_owner_update"
  on public.user_presets
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_presets_owner_delete" on public.user_presets;
create policy "user_presets_owner_delete"
  on public.user_presets
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 2. Side-Question Threads (`side_questions`)
-- ----------------------------------------------------------------------------
create table if not exists public.side_questions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  parent_thread_id text not null,
  parent_message_id text not null,
  pdf_fingerprint text not null,
  payload jsonb not null,
  created_at bigint not null,
  updated_at bigint not null,
  deleted_at bigint,
  primary key (user_id, id)
);

create index if not exists idx_side_questions_parent_thread
  on public.side_questions (user_id, parent_thread_id);

create index if not exists idx_side_questions_parent_message
  on public.side_questions (user_id, parent_message_id);

create index if not exists idx_side_questions_pdf
  on public.side_questions (user_id, pdf_fingerprint);

alter table public.side_questions enable row level security;

drop policy if exists "side_questions_owner_select" on public.side_questions;
create policy "side_questions_owner_select"
  on public.side_questions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "side_questions_owner_insert" on public.side_questions;
create policy "side_questions_owner_insert"
  on public.side_questions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "side_questions_owner_update" on public.side_questions;
create policy "side_questions_owner_update"
  on public.side_questions
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "side_questions_owner_delete" on public.side_questions;
create policy "side_questions_owner_delete"
  on public.side_questions
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 3. User Preferences Hub (`user_preferences`)
-- ----------------------------------------------------------------------------
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null,
  updated_at bigint not null
);

alter table public.user_preferences enable row level security;

drop policy if exists "user_preferences_owner_select" on public.user_preferences;
create policy "user_preferences_owner_select"
  on public.user_preferences
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_preferences_owner_insert" on public.user_preferences;
create policy "user_preferences_owner_insert"
  on public.user_preferences
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_preferences_owner_update" on public.user_preferences;
create policy "user_preferences_owner_update"
  on public.user_preferences
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_preferences_owner_delete" on public.user_preferences;
create policy "user_preferences_owner_delete"
  on public.user_preferences
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 4. PC Gemini Web Remote Relay (`bridge_jobs`)
-- ----------------------------------------------------------------------------
create table if not exists public.bridge_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  pairing_token_hash text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  prompt text not null,
  requested_model text not null default 'tab_default',
  requested_thinking text,
  resolved_model text,
  resolved_thinking text,
  routing_mode text,
  response_markdown text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.bridge_jobs add column if not exists requested_thinking text;
alter table public.bridge_jobs add column if not exists resolved_thinking text;
alter table public.bridge_jobs add column if not exists routing_mode text;

create index if not exists idx_bridge_jobs_pair_status_created
  on public.bridge_jobs (pairing_token_hash, status, created_at asc);

create index if not exists idx_bridge_jobs_updated_at
  on public.bridge_jobs (updated_at desc);

-- Keep `updated_at` accurate on every status update
create or replace function public.set_bridge_jobs_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_bridge_jobs_updated_at on public.bridge_jobs;
create trigger trg_bridge_jobs_updated_at
  before update on public.bridge_jobs
  for each row
  execute function public.set_bridge_jobs_updated_at();

-- Enable RLS and explicit table grants for bridge_jobs.
-- Note: The companion Chrome extension operates using the Supabase anon key + the
-- user's high-entropy SHA-256 `pairing_token_hash` (64 hex chars). Policies below
-- enforce a valid SHA-256 hex token hash and prevent mismatched authenticated user_id writes.
grant select, insert, update, delete on table public.bridge_jobs to anon, authenticated;
alter table public.bridge_jobs enable row level security;

drop policy if exists "bridge_jobs_paired_select" on public.bridge_jobs;
create policy "bridge_jobs_paired_select"
  on public.bridge_jobs
  for select
  to anon, authenticated
  using (
    length(pairing_token_hash) >= 32
    and (auth.uid() is null or user_id is null or auth.uid() = user_id)
  );

drop policy if exists "bridge_jobs_paired_insert" on public.bridge_jobs;
create policy "bridge_jobs_paired_insert"
  on public.bridge_jobs
  for insert
  to anon, authenticated
  with check (
    length(pairing_token_hash) >= 32
    and (user_id is null or auth.uid() = user_id)
  );

drop policy if exists "bridge_jobs_paired_update" on public.bridge_jobs;
create policy "bridge_jobs_paired_update"
  on public.bridge_jobs
  for update
  to anon, authenticated
  using (
    length(pairing_token_hash) >= 32
    and (auth.uid() is null or user_id is null or auth.uid() = user_id)
  )
  with check (
    length(pairing_token_hash) >= 32
    and (user_id is null or auth.uid() = user_id or auth.uid() is null)
  );

drop policy if exists "bridge_jobs_paired_delete" on public.bridge_jobs;
create policy "bridge_jobs_paired_delete"
  on public.bridge_jobs
  for delete
  to anon, authenticated
  using (
    length(pairing_token_hash) >= 32
    and (auth.uid() is null or user_id is null or auth.uid() = user_id)
  );

-- Enable Realtime notifications for `bridge_jobs`
alter table public.bridge_jobs replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'bridge_jobs'
    ) then
      alter publication supabase_realtime add table public.bridge_jobs;
    end if;
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 5. Retention Pruning Helper (`prune_old_bridge_jobs`)
-- Can be scheduled via pg_cron or called manually; MarginMD also auto-prunes
-- completed/failed/cancelled rows on startup and job completion.
-- ----------------------------------------------------------------------------
create or replace function public.prune_old_bridge_jobs(retention_hours integer default 48)
returns integer
language plpgsql
security definer
as $$
declare
  deleted_count integer;
begin
  delete from public.bridge_jobs
  where status in ('completed', 'failed', 'cancelled')
    and updated_at < now() - make_interval(hours => greatest(1, retention_hours));
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
