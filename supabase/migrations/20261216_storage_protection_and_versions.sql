-- ============================================================================
-- MarginMD — Storage Protection & Retention Update (Idempotent Migration)
-- Safe to run multiple times in Supabase SQL Editor.
-- Updates:
--   1. Sets default retention window of `public.prune_old_bridge_jobs` to 168h (7 days).
--   2. Ensures `relay-images` bucket supports compressed Box crops (`<userId>/box-crops/*`)
--      alongside relay inline images (WebP / JPEG / PNG, <= 2 MB).
-- ============================================================================

create or replace function public.prune_old_bridge_jobs(retention_hours integer default 168)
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
