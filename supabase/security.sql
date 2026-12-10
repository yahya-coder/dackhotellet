-- Körs EFTER schema.sql. Godkännande av nya konton + skärpt åtkomst.
-- Byt e-postadressen under "platform_admins" till den som ska godkänna konton.

create extension if not exists pg_net with schema extensions;

-- Godkännande av nya konton --------------------------------------------------
create table if not exists public.approvals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  status text not null default 'pending' check (status in ('pending','approved')),
  token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  notified_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.approvals enable row level security;
revoke all on public.approvals from anon, authenticated;   -- token får aldrig kunna läsas av klienter

insert into public.approvals (user_id, email, status, approved_at, notified_at)
select id, coalesce(email,''), 'approved', now(), now() from auth.users on conflict do nothing;

-- Den/de som får godkänna konton
create table if not exists public.platform_admins (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;
insert into public.platform_admins (user_id) select id from auth.users where email = 'yahya.alzard@hotmail.com' on conflict do nothing;

create or replace function public.is_platform_admin() returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.platform_admins where user_id = auth.uid()) $$;

create or replace function public.is_approved() returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.approvals where user_id = auth.uid() and status = 'approved') $$;

create or replace function public.my_approval() returns text
  language sql stable security definer set search_path = public as
$$ select coalesce((select status from public.approvals where user_id = auth.uid()), 'pending') $$;

drop function if exists public.list_pending();
create function public.list_pending() returns table (user_id uuid, email text, created_at timestamptz)
  language sql stable security definer set search_path = public as
$$ select a.user_id, a.email, a.created_at from public.approvals a where a.status = 'pending' and public.is_platform_admin() order by a.created_at $$;

create or replace function public.approve_user(uid uuid) returns void
  language plpgsql security definer set search_path = public as
$$
begin
  if not public.is_platform_admin() then raise exception 'Bara administratören kan godkänna konton'; end if;
  update public.approvals set status = 'approved', approved_at = now() where user_id = uid;
end $$;

-- Nytt konto => väntar + mejl via Edge Function notify-signup (byt projektets URL)
create or replace function public.on_new_user() returns trigger
  language plpgsql security definer set search_path = public, extensions as
$$
begin
  insert into public.approvals (user_id, email) values (new.id, coalesce(new.email,'')) on conflict do nothing;
  begin
    perform net.http_post(
      url := 'https://bkgpffarcnakdojgcnym.supabase.co/functions/v1/notify-signup',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := jsonb_build_object('user_id', new.id));
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.on_new_user();

-- Kräv godkännande för att skapa eller gå med i en verkstad
create or replace function public.create_shop(shop_name text) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  if not public.is_approved() then raise exception 'Kontot väntar på godkännande'; end if;
  if exists (select 1 from public.shop_members where user_id = auth.uid()) then raise exception 'Du tillhör redan en verkstad'; end if;
  insert into public.shops (name) values (shop_name) returning id into sid;
  insert into public.shop_members (shop_id, user_id, email, role) values (sid, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'owner');
  return sid;
end $$;

create or replace function public.accept_invite(invite_code text) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare inv public.invites;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  if not public.is_approved() then raise exception 'Kontot väntar på godkännande'; end if;
  if exists (select 1 from public.shop_members where user_id = auth.uid()) then raise exception 'Du tillhör redan en verkstad'; end if;
  select * into inv from public.invites where code = upper(trim(invite_code)) and used_at is null and expires_at > now() for update;
  if not found then raise exception 'Ogiltig eller utgången kod'; end if;
  insert into public.shop_members (shop_id, user_id, email, role) values (inv.shop_id, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), inv.role);
  update public.invites set used_by = auth.uid(), used_at = now() where code = inv.code;
  return inv.shop_id;
end $$;

-- Rättigheter ----------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon, public;
revoke truncate, trigger, references on all tables in schema public from authenticated;

revoke execute on function public.on_new_user() from public, anon, authenticated;
revoke execute on function public.is_approved(), public.my_approval(), public.is_platform_admin(), public.list_pending(), public.approve_user(uuid), public.create_shop(text), public.accept_invite(text) from public, anon;
grant execute on function public.is_approved(), public.my_approval(), public.is_platform_admin(), public.list_pending(), public.approve_user(uuid), public.create_shop(text), public.accept_invite(text) to authenticated;
