-- Daybook: close a gap in the first migration.
--
-- A hosted Supabase project gives the `anon` and `authenticated` roles every
-- right on each new table in `public`. The first migration took those rights
-- away from `anon` only, so a signed-in user could still DELETE their own rows
-- through the API. Syncing depends on rows never disappearing: a delete is a
-- row marked with `deleted_at`, which is how other devices hear about it.
--
-- Start both roles from nothing and give signed-in users exactly what the app
-- uses: read, insert and update. Safe to run more than once.

revoke all on public.expenses, public.messages, public.profiles from anon, authenticated;
grant select, insert, update on public.expenses, public.messages, public.profiles to authenticated;

-- The policies said "for all", which includes delete. Name the three commands instead.
drop policy if exists "Own expenses" on public.expenses;
drop policy if exists "Own expenses: read" on public.expenses;
drop policy if exists "Own expenses: add" on public.expenses;
drop policy if exists "Own expenses: change" on public.expenses;
create policy "Own expenses: read" on public.expenses
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Own expenses: add" on public.expenses
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Own expenses: change" on public.expenses
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Own messages" on public.messages;
drop policy if exists "Own messages: read" on public.messages;
drop policy if exists "Own messages: add" on public.messages;
drop policy if exists "Own messages: change" on public.messages;
create policy "Own messages: read" on public.messages
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Own messages: add" on public.messages
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Own messages: change" on public.messages
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Own profile" on public.profiles;
drop policy if exists "Own profile: read" on public.profiles;
drop policy if exists "Own profile: add" on public.profiles;
drop policy if exists "Own profile: change" on public.profiles;
create policy "Own profile: read" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Own profile: add" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Own profile: change" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
