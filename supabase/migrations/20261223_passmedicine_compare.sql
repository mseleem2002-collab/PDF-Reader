-- PassMedicine Compare. Run in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run more than once, and safe if you already ran the earlier lessons.sql.
-- All three tables are private: you can only read rows that carry your own user id.

create table if not exists public.lessons (
  owner_id uuid not null references auth.users (id) on delete cascade,
  id integer not null,
  title text not null,
  volume smallint not null,
  page integer not null,
  end_page integer not null,
  match text not null,                               -- high | check | none
  essentials_text text not null default '',
  passmedicine_sections jsonb not null default '[]', -- [{title, pages, match}]
  passmedicine_text text not null default '',
  nearby_passmedicine jsonb not null default '[]',   -- [{title, pages, text}]
  primary key (owner_id, id)
);

create index if not exists lessons_by_page
  on public.lessons (owner_id, volume, page, end_page);

-- The finished comparison for each lesson, so it is generated only once.
create table if not exists public.lesson_notes (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lesson_id integer not null,
  markdown text not null,
  engine text,                                       -- 'relay' or the API model name
  updated_at timestamptz not null default now(),
  primary key (owner_id, lesson_id),
  foreign key (owner_id, lesson_id) references public.lessons (owner_id, id) on delete cascade
);

-- "Not in this lesson" cards the reader has ticked as done.
create table if not exists public.lesson_cards_done (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card_key text not null,                            -- "title|pages"
  done_at timestamptz not null default now(),
  primary key (owner_id, card_key)
);

alter table public.lessons enable row level security;
alter table public.lesson_notes enable row level security;
alter table public.lesson_cards_done enable row level security;

drop policy if exists "read own lessons" on public.lessons;
drop policy if exists "manage own lessons" on public.lessons;
create policy "manage own lessons" on public.lessons
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "manage own lesson notes" on public.lesson_notes;
create policy "manage own lesson notes" on public.lesson_notes
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "manage own done cards" on public.lesson_cards_done;
create policy "manage own done cards" on public.lesson_cards_done
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
