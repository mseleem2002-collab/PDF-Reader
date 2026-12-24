-- Big notes, and whiteboards later. Run in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run more than once. It only adds one new private table and changes nothing you already have.

create sequence if not exists public.book_notes_seq;

create table if not exists public.book_notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  kind text not null default 'note',  -- 'note', and 'whiteboard' later
  pdf_fingerprint text not null,
  payload jsonb not null,
  deleted boolean not null default false,
  updated_at bigint not null,         -- device time in ms
  seq bigint not null default 0,      -- a new number on every change. A device may only replace the version it has seen.
  primary key (user_id, id)
);

create index if not exists book_notes_changes on public.book_notes (user_id, kind, seq);

create or replace function public.book_notes_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.seq := nextval('public.book_notes_seq');
  return new;
end;
$$;

drop trigger if exists book_notes_stamp on public.book_notes;
create trigger book_notes_stamp before insert or update on public.book_notes
  for each row execute function public.book_notes_stamp();

alter table public.book_notes enable row level security;

drop policy if exists "manage own notes" on public.book_notes;
create policy "manage own notes" on public.book_notes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.book_notes from anon;
grant select, insert, update, delete on public.book_notes to authenticated;
grant usage on sequence public.book_notes_seq to authenticated;

-- Lets the app see the new table straight away
notify pgrst, 'reload schema';
