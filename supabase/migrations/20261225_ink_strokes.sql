-- Drawing on the page. Run in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run more than once. It only adds one new private table and changes nothing you already have.
-- One row per pen stroke, so two devices can draw at the same time without overwriting each other.

create sequence if not exists public.ink_strokes_seq;

create table if not exists public.ink_strokes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  pdf_fingerprint text not null,
  page_number integer not null,
  payload jsonb not null,             -- {tool, color, width, points, createdAt}
  deleted boolean not null default false,
  updated_at bigint not null,         -- device time in ms: the newest version of a stroke wins
  seq bigint not null default 0,      -- grows with every change, so a device fetches only what is new
  primary key (user_id, id)
);

create index if not exists ink_strokes_changes on public.ink_strokes (user_id, seq);

create or replace function public.ink_strokes_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- An older copy from a device that was offline never replaces a newer one
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  new.seq := nextval('public.ink_strokes_seq');
  return new;
end;
$$;

drop trigger if exists ink_strokes_stamp on public.ink_strokes;
create trigger ink_strokes_stamp before insert or update on public.ink_strokes
  for each row execute function public.ink_strokes_stamp();

alter table public.ink_strokes enable row level security;

drop policy if exists "manage own ink" on public.ink_strokes;
create policy "manage own ink" on public.ink_strokes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.ink_strokes from anon;
grant select, insert, update, delete on public.ink_strokes to authenticated;
grant usage on sequence public.ink_strokes_seq to authenticated;

-- Lets the app see the new table straight away
notify pgrst, 'reload schema';
