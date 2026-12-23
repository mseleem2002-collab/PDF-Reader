-- ============================================================================
-- MarginMD — Lock down PC Relay access (safe to run more than once)
--
-- BEFORE RUNNING: publish the matching app update, reload relay extension
-- 1.5.0 or later on the PC, and open the app signed in.
--
-- Before this file, anyone holding the public anon key could read, add, change
-- and delete relay jobs, and list or overwrite relay images. After it:
--   * Signed-in readers reach only their own jobs and images.
--   * The extension (not signed in) must send the raw pairing token in the
--     `x-relay-token` header, and that token must be registered to an account.
--
-- Do not re-run the 20261215 / 20261216 files afterwards: they bring the old
-- open rules back. If that happens, run this file again.
-- To undo: supabase/rollback/20261224_relay_access_lockdown_undo.sql
-- ============================================================================

begin;

-- 1. Which account owns which pairing token. Only the SHA-256 hash is stored,
--    one per account, so generating a new token cancels the old one.
create table if not exists public.relay_pairings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now()
);

alter table public.relay_pairings enable row level security;
revoke all on table public.relay_pairings from anon, authenticated;
grant select, insert, update, delete on table public.relay_pairings to authenticated;

drop policy if exists "relay_pairings_owner_all" on public.relay_pairings;
create policy "relay_pairings_owner_all"
  on public.relay_pairings
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 2. Hash of the token sent with this request, or null unless it is registered.
create or replace function public.relay_request_token_hash()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.token_hash
  from public.relay_pairings p
  where p.token_hash = encode(
    sha256(convert_to(
      nullif(current_setting('request.headers', true), '')::json ->> 'x-relay-token',
      'UTF8'
    )),
    'hex'
  );
$$;

revoke all on function public.relay_request_token_hash() from public;
grant execute on function public.relay_request_token_hash() to anon, authenticated;

-- 3. Relay jobs. Every existing policy on this table is replaced, because one
--    leftover open policy would be enough to let strangers in.
do $$
declare
  p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'bridge_jobs'
  loop
    execute format('drop policy %I on public.bridge_jobs', p.policyname);
  end loop;
end
$$;

alter table public.bridge_jobs enable row level security;

-- Signed-in reader: own jobs, plus the extension's status row for own pairing.
create policy "bridge_jobs_owner_select"
  on public.bridge_jobs for select to authenticated
  using (
    user_id = (select auth.uid())
    or (user_id is null and pairing_token_hash = (
      select token_hash from public.relay_pairings where user_id = (select auth.uid())
    ))
  );

create policy "bridge_jobs_owner_insert"
  on public.bridge_jobs for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and pairing_token_hash = (
      select token_hash from public.relay_pairings where user_id = (select auth.uid())
    )
  );

create policy "bridge_jobs_owner_update"
  on public.bridge_jobs for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "bridge_jobs_owner_delete"
  on public.bridge_jobs for delete to authenticated
  using (
    user_id = (select auth.uid())
    or (user_id is null and pairing_token_hash = (
      select token_hash from public.relay_pairings where user_id = (select auth.uid())
    ))
  );

-- PC extension: only rows of the pairing whose raw token it sent. It may add
-- its own status row, but never a job in a reader's name.
create policy "bridge_jobs_extension_select"
  on public.bridge_jobs for select to anon
  using (pairing_token_hash = (select public.relay_request_token_hash()));

create policy "bridge_jobs_extension_insert"
  on public.bridge_jobs for insert to anon
  with check (
    user_id is null
    and pairing_token_hash = (select public.relay_request_token_hash())
  );

create policy "bridge_jobs_extension_update"
  on public.bridge_jobs for update to anon
  using (pairing_token_hash = (select public.relay_request_token_hash()))
  with check (pairing_token_hash = (select public.relay_request_token_hash()));

create policy "bridge_jobs_extension_delete"
  on public.bridge_jobs for delete to anon
  using (pairing_token_hash = (select public.relay_request_token_hash()));

-- 4. The clean-up helper bypasses the rules above, so only the project owner
--    (SQL Editor, scheduled jobs) may call it. The app does its own clean-up.
do $$
begin
  if to_regprocedure('public.prune_old_bridge_jobs(integer)') is not null then
    revoke all on function public.prune_old_bridge_jobs(integer) from public, anon, authenticated;
    alter function public.prune_old_bridge_jobs(integer) set search_path = '';
  end if;
end
$$;

-- 5. Images. The bucket stays public, so saved image links keep opening, but
--    listing, adding, replacing and deleting are limited to the owner's folder.
drop policy if exists "relay_images_public_select" on storage.objects;
drop policy if exists "relay_images_paired_insert" on storage.objects;
drop policy if exists "relay_images_paired_update" on storage.objects;
drop policy if exists "relay_images_paired_delete" on storage.objects;

drop policy if exists "relay_images_owner_all" on storage.objects;
create policy "relay_images_owner_all"
  on storage.objects for all to authenticated
  using (
    bucket_id = 'relay-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'relay-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- The extension writes to `<first 16 characters of token hash>/<job>/<file>`.
-- Its uploads use upsert, which needs select and update as well as insert.
drop policy if exists "relay_images_extension_select" on storage.objects;
create policy "relay_images_extension_select"
  on storage.objects for select to anon
  using (
    bucket_id = 'relay-images'
    and (storage.foldername(name))[1] = left((select public.relay_request_token_hash()), 16)
  );

drop policy if exists "relay_images_extension_insert" on storage.objects;
create policy "relay_images_extension_insert"
  on storage.objects for insert to anon
  with check (
    bucket_id = 'relay-images'
    and array_length(storage.foldername(name), 1) >= 2
    and (storage.foldername(name))[1] = left((select public.relay_request_token_hash()), 16)
  );

drop policy if exists "relay_images_extension_update" on storage.objects;
create policy "relay_images_extension_update"
  on storage.objects for update to anon
  using (
    bucket_id = 'relay-images'
    and (storage.foldername(name))[1] = left((select public.relay_request_token_hash()), 16)
  )
  with check (
    bucket_id = 'relay-images'
    and (storage.foldername(name))[1] = left((select public.relay_request_token_hash()), 16)
  );

commit;

-- 6. Result shown in the SQL Editor: every rule now covering jobs and images.
select tablename, policyname, roles::text as who, cmd as action
from pg_policies
where (schemaname = 'public' and tablename in ('bridge_jobs', 'relay_pairings'))
   or (schemaname = 'storage' and tablename = 'objects')
order by tablename, policyname;
