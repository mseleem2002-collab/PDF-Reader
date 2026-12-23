-- ============================================================================
-- EMERGENCY UNDO for 20261224_relay_access_lockdown.sql. NOT part of setup.
-- Brings the relay back to its old, OPEN rules: people who are not signed in
-- can read and add relay jobs again. Use only if the relay stops working, then
-- run the lockdown file again once the cause is fixed.
-- `relay_pairings` and the clean-up function's restriction are left in place.
-- ============================================================================

begin;

drop policy if exists "bridge_jobs_owner_select" on public.bridge_jobs;
drop policy if exists "bridge_jobs_owner_insert" on public.bridge_jobs;
drop policy if exists "bridge_jobs_owner_update" on public.bridge_jobs;
drop policy if exists "bridge_jobs_owner_delete" on public.bridge_jobs;
drop policy if exists "bridge_jobs_extension_select" on public.bridge_jobs;
drop policy if exists "bridge_jobs_extension_insert" on public.bridge_jobs;
drop policy if exists "bridge_jobs_extension_update" on public.bridge_jobs;
drop policy if exists "bridge_jobs_extension_delete" on public.bridge_jobs;
drop policy if exists "relay_images_owner_all" on storage.objects;
drop policy if exists "relay_images_extension_select" on storage.objects;
drop policy if exists "relay_images_extension_insert" on storage.objects;
drop policy if exists "relay_images_extension_update" on storage.objects;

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

commit;
