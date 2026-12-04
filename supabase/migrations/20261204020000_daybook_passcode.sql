-- Daybook belongs to one person, who unlocks it on each device with a passcode
-- instead of an email and password.
--
-- Under the hood the passcode is the password of a single Supabase account with
-- a fixed address that no mail ever goes to. Supabase Auth still checks it (and
-- limits how fast wrong guesses can be made), and row level security still keeps
-- every row to that account, so nothing about who can read what changes.
--
-- The account is made by the app the first time a passcode is chosen, through
-- daybook_set_up below. That works only while the project has no accounts at
-- all, so once the passcode is set nobody else can claim the database.
-- The passcode is changed from the app, signed in, through Supabase Auth.

create or replace function public.daybook_owner_email()
returns text
language sql
immutable
set search_path = ''
as $$ select 'owner@daybook.invalid'::text $$;

-- Whether a passcode has been chosen yet: the app asks to choose one, or to enter it.
create or replace function public.daybook_is_set_up()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from auth.users where email = public.daybook_owner_email()) $$;

create or replace function public.daybook_set_up(passcode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := gen_random_uuid();
  email text := public.daybook_owner_email();
begin
  if passcode is null or char_length(passcode) < 6 or octet_length(passcode) > 72 then
    raise exception 'The passcode must be 6 to 72 characters.' using errcode = '22023';
  end if;

  -- One at a time, so two devices choosing a passcode at once cannot both win.
  perform pg_advisory_xact_lock(hashtext('daybook_set_up'));
  if exists (select 1 from auth.users) then
    raise exception 'Daybook is already set up. Enter the passcode instead.' using errcode = '42501';
  end if;

  -- The rows Supabase Auth itself writes for a confirmed email account. The
  -- token columns must be empty strings, not null, or sign-in fails.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', owner, 'authenticated', 'authenticated', email,
    extensions.crypt(passcode, extensions.gen_salt('bf')), now(),
    '{"provider": "email", "providers": ["email"]}'::jsonb, '{}'::jsonb, now(), now(),
    '', '', '', '', '', '', '', ''
  );

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    owner::text, owner,
    jsonb_build_object('sub', owner::text, 'email', email, 'email_verified', true, 'phone_verified', false),
    'email', now(), now(), now()
  );
end;
$$;

-- Callable from the app before it is signed in; nothing else is.
revoke all on function public.daybook_owner_email() from public, anon, authenticated;
revoke all on function public.daybook_is_set_up() from public, anon, authenticated;
revoke all on function public.daybook_set_up(text) from public, anon, authenticated;
grant execute on function public.daybook_is_set_up() to anon, authenticated;
grant execute on function public.daybook_set_up(text) to anon, authenticated;
