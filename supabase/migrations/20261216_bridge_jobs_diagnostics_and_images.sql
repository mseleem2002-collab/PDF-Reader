-- ============================================================================
-- MarginMD — Incremental Idempotent Migration for Relay Diagnostics & Images
-- Safe to run multiple times in Supabase SQL Editor.
-- Adds:
--   1. Structured diagnostic columns on `public.bridge_jobs`:
--      `actual_model`, `actual_thinking`, `error_code`, `error_detail`
--   2. Dedicated `relay-images` Supabase Storage bucket + RLS policies for
--      compressed PC Relay inline images (WebP / JPEG, max 2 MB per image).
-- ============================================================================

-- 1. Structured diagnostic fields on public.bridge_jobs
alter table if exists public.bridge_jobs
  add column if not exists actual_model text;

alter table if exists public.bridge_jobs
  add column if not exists actual_thinking text;

alter table if exists public.bridge_jobs
  add column if not exists error_code text;

alter table if exists public.bridge_jobs
  add column if not exists error_detail text;

grant select, insert, update, delete on table public.bridge_jobs to anon, authenticated;

-- 2. Dedicated `relay-images` Storage bucket (public read with unguessable paths)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'relay-images',
  'relay-images',
  true,
  2097152,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 3. Storage RLS policies for `relay-images`
-- Companion extension uploads using the Supabase anon key into
-- `<userId_or_tokenHashPrefix>/<jobId>/img_<n>_<rand>.<ext>`.
drop policy if exists "relay_images_public_select" on storage.objects;
create policy "relay_images_public_select"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'relay-images');

drop policy if exists "relay_images_paired_insert" on storage.objects;
create policy "relay_images_paired_insert"
  on storage.objects
  for insert
  to anon, authenticated
  with check (
    bucket_id = 'relay-images'
    and array_length(storage.foldername(name), 1) >= 2
  );

drop policy if exists "relay_images_paired_update" on storage.objects;
create policy "relay_images_paired_update"
  on storage.objects
  for update
  to anon, authenticated
  using (bucket_id = 'relay-images')
  with check (bucket_id = 'relay-images');

drop policy if exists "relay_images_paired_delete" on storage.objects;
create policy "relay_images_paired_delete"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'relay-images');
