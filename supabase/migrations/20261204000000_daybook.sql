-- Daybook: one person's expenses, chat thread and settings.
--
-- Every row belongs to the signed-in user, and row level security makes that
-- the only user who can read or change it. The app keeps a copy on each device
-- and syncs: it uploads what changed locally, then downloads every row whose
-- updated_at is later than the last one it saw.

-- updated_at is always set here, by the database clock, never by a device.
-- Devices disagree about the time; one clock gives every device the same order.
create or replace function public.daybook_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- Expenses. Deleting one sets deleted_at instead of removing the row, so other
-- devices learn that it is gone the next time they sync.
create table public.expenses (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null,
  amount     numeric(14, 2) not null check (amount > 0),
  note       text        not null check (char_length(note) between 1 and 200),
  category   text        not null,
  date       date        not null,
  method     text,
  created_at timestamptz not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index expenses_sync_idx on public.expenses (user_id, updated_at);
create index expenses_date_idx on public.expenses (user_id, date) where deleted_at is null;

create trigger expenses_touch
before insert or update on public.expenses
for each row execute function public.daybook_touch_updated_at();

-- The chat thread: what was typed and what the app answered. The body is the
-- message exactly as the app stores it.
create table public.messages (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null,
  at         timestamptz not null,
  body       jsonb       not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index messages_sync_idx on public.messages (user_id, updated_at);
create index messages_at_idx on public.messages (user_id, at desc) where deleted_at is null;

create trigger messages_touch
before insert or update on public.messages
for each row execute function public.daybook_touch_updated_at();

-- One row per user: the settings that should follow them to every device
-- (currency, budget, week start) and the categories they have taught the app.
create table public.profiles (
  user_id    uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  settings   jsonb       not null default '{}'::jsonb,
  learned    jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create trigger profiles_touch
before insert or update on public.profiles
for each row execute function public.daybook_touch_updated_at();

-- Row level security: a signed-in user sees and changes only their own rows.
-- Nobody else, including visitors who are not signed in, gets anything.
alter table public.expenses enable row level security;
alter table public.messages enable row level security;
alter table public.profiles enable row level security;

create policy "Own expenses" on public.expenses
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Own messages" on public.messages
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Own profile" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Rows are never hard-deleted by the app; soft deletes are updates.
revoke all on public.expenses, public.messages, public.profiles from anon;
grant select, insert, update on public.expenses, public.messages, public.profiles to authenticated;
