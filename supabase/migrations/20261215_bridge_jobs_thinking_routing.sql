-- ============================================================================
-- MarginMD — Incremental Idempotent Migration for PC Relay Thinking & Routing
-- Safe to run multiple times in Supabase SQL Editor.
-- Adds `requested_thinking`, `resolved_thinking`, and `routing_mode` to
-- `public.bridge_jobs` and ensures anon/authenticated grants exist.
-- ============================================================================

alter table if exists public.bridge_jobs
  add column if not exists requested_thinking text;

alter table if exists public.bridge_jobs
  add column if not exists resolved_thinking text;

alter table if exists public.bridge_jobs
  add column if not exists routing_mode text;

grant select, insert, update, delete on table public.bridge_jobs to anon, authenticated;
