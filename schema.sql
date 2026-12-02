-- Questlog – Supabase-Schema
-- Im Supabase-Dashboard unter "SQL Editor" einfügen und einmal ausführen.

create extension if not exists pgcrypto;

-- Listen ----------------------------------------------------------------
create table if not exists public.lists (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title       text not null default 'Neue Liste',
  position    double precision not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Aufgaben (inkl. Teilaufgaben über parent_id) ----------------------------
create table if not exists public.tasks (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  list_id       uuid not null references public.lists(id) on delete cascade deferrable initially deferred,
  parent_id     uuid references public.tasks(id) on delete cascade deferrable initially deferred,
  title         text not null default '',
  notes         text not null default '',
  due           date,
  starred       boolean not null default false,
  completed     boolean not null default false,
  completed_at  timestamptz,
  position      double precision not null default 0,
  priority      smallint not null default 0 check (priority between 0 and 3),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Für bestehende Datenbanken
alter table public.tasks add column if not exists priority smallint not null default 0 check (priority between 0 and 3);

-- XP-Ereignisse: bleiben erhalten, auch wenn erledigte Aufgaben gelöscht werden
create table if not exists public.xp_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id     uuid,
  xp          integer not null check (xp >= 0),
  reason      text not null default 'task',
  on_time     boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists lists_user_idx  on public.lists (user_id);
create index if not exists tasks_user_idx  on public.tasks (user_id);
create index if not exists tasks_list_idx  on public.tasks (list_id);
create index if not exists tasks_parent_idx on public.tasks (parent_id);
create index if not exists xp_user_idx     on public.xp_events (user_id);

-- Row Level Security: jede Person sieht nur ihre eigenen Daten --------------
alter table public.lists     enable row level security;
alter table public.tasks     enable row level security;
alter table public.xp_events enable row level security;

drop policy if exists "own lists" on public.lists;
create policy "own lists" on public.lists
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own tasks" on public.tasks;
create policy "own tasks" on public.tasks
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own xp" on public.xp_events;
create policy "own xp" on public.xp_events
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
