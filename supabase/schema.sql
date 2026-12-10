-- Däckhotellet: verkstad, roller, tabeller, Row Level Security och privat Storage.
-- Kör hela filen i Supabase → SQL Editor.
--
-- Roller:  owner (skapade verkstaden) · admin · staff (personal)
--   staff  : registrera, skanna, lämna ut, redigera däckset
--   admin  : allt ovan + radera, mappa lager, ny säsong, backup/återställning, team
--   owner  : som admin, men kan inte tas bort

create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.shop_members (
  shop_id uuid not null references public.shops(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null default '',
  role text not null check (role in ('owner','admin','staff')),
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id),
  unique (user_id)
);

create table if not exists public.invites (
  code text primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  role text not null check (role in ('admin','staff')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_by uuid,
  used_at timestamptz
);

-- Hjälpfunktioner (security definer så att RLS inte blir cirkulär)
create or replace function public.current_shop() returns uuid
  language sql stable security definer set search_path = public as
$$ select shop_id from public.shop_members where user_id = auth.uid() limit 1 $$;

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.shop_members where user_id = auth.uid() and role in ('owner','admin')) $$;

create or replace function public.create_shop(shop_name text) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  if exists (select 1 from public.shop_members where user_id = auth.uid()) then raise exception 'Du tillhör redan en verkstad'; end if;
  insert into public.shops (name) values (shop_name) returning id into sid;
  insert into public.shop_members (shop_id, user_id, email, role) values (sid, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'owner');
  return sid;
end $$;

create or replace function public.create_invite(invite_role text) returns text
  language plpgsql security definer set search_path = public as
$$
declare c text;
begin
  if not public.is_admin() then raise exception 'Bara admin kan skapa inbjudningar'; end if;
  if invite_role not in ('admin','staff') then raise exception 'Ogiltig roll'; end if;
  c := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.invites (code, shop_id, role) values (c, public.current_shop(), invite_role);
  return c;
end $$;

create or replace function public.accept_invite(invite_code text) returns uuid
  language plpgsql security definer set search_path = public as
$$
declare inv public.invites;
begin
  if auth.uid() is null then raise exception 'Inte inloggad'; end if;
  if exists (select 1 from public.shop_members where user_id = auth.uid()) then raise exception 'Du tillhör redan en verkstad'; end if;
  select * into inv from public.invites where code = upper(trim(invite_code)) and used_at is null and expires_at > now() for update;
  if not found then raise exception 'Ogiltig eller utgången kod'; end if;
  insert into public.shop_members (shop_id, user_id, email, role) values (inv.shop_id, auth.uid(), coalesce(auth.jwt() ->> 'email', ''), inv.role);
  update public.invites set used_by = auth.uid(), used_at = now() where code = inv.code;
  return inv.shop_id;
end $$;

-- Data (delas av alla i verkstaden)
create table if not exists public.warehouse_rows (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop() references public.shops(id) on delete cascade,
  user_id uuid default auth.uid(),
  name text not null,
  route_order int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  shop_id uuid primary key default public.current_shop() references public.shops(id) on delete cascade,
  season_name text not null default '',
  current_color text not null default ''
);

create table if not exists public.tire_sets (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop() references public.shops(id) on delete cascade,
  user_id uuid default auth.uid(),
  reg text not null,
  storage_location text not null default '',
  season text not null check (season in ('vinter','sommar')),
  status text not null default 'i_lager' check (status in ('i_lager','utlamnad')),
  brand text,
  dimensions text,
  dot text,
  comment text,
  photos text[] not null default '{}',
  row_id uuid references public.warehouse_rows(id) on delete set null,
  position int,
  label_color text,
  swap_status text check (swap_status in ('ny','bytt','ej_bytt')),
  flagged boolean not null default false,
  flag_reason text,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.tire_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop() references public.shops(id) on delete cascade,
  user_id uuid default auth.uid(),
  tire_set_id uuid not null references public.tire_sets(id) on delete cascade,
  type text not null check (type in ('in','out','scan')),
  person text,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists tire_sets_row_idx on public.tire_sets(row_id, position);
create index if not exists tire_sets_shop_idx on public.tire_sets(shop_id);
create index if not exists tire_events_set_idx on public.tire_events(tire_set_id);

alter table public.shops enable row level security;
alter table public.shop_members enable row level security;
alter table public.invites enable row level security;
alter table public.warehouse_rows enable row level security;
alter table public.app_settings enable row level security;
alter table public.tire_sets enable row level security;
alter table public.tire_events enable row level security;

-- Verkstad och team
create policy "shop read" on public.shops for select to authenticated using (id = public.current_shop());
create policy "shop rename" on public.shops for update to authenticated using (id = public.current_shop() and public.is_admin());
create policy "members read" on public.shop_members for select to authenticated using (shop_id = public.current_shop());
create policy "members role" on public.shop_members for update to authenticated
  using (shop_id = public.current_shop() and public.is_admin() and role <> 'owner')
  with check (role in ('admin','staff'));
create policy "members remove" on public.shop_members for delete to authenticated
  using (shop_id = public.current_shop() and public.is_admin() and role <> 'owner');
create policy "invites admin" on public.invites for all to authenticated
  using (shop_id = public.current_shop() and public.is_admin()) with check (shop_id = public.current_shop() and public.is_admin());

-- Däckset och historik: alla i verkstaden läser/skriver, bara admin raderar
create policy "sets read" on public.tire_sets for select to authenticated using (shop_id = public.current_shop());
create policy "sets insert" on public.tire_sets for insert to authenticated with check (shop_id = public.current_shop());
create policy "sets update" on public.tire_sets for update to authenticated using (shop_id = public.current_shop()) with check (shop_id = public.current_shop());
create policy "sets delete" on public.tire_sets for delete to authenticated using (shop_id = public.current_shop() and public.is_admin());
create policy "events read" on public.tire_events for select to authenticated using (shop_id = public.current_shop());
create policy "events insert" on public.tire_events for insert to authenticated with check (shop_id = public.current_shop());
create policy "events delete" on public.tire_events for delete to authenticated using (shop_id = public.current_shop() and public.is_admin());

-- Lagerkarta och säsong: alla läser, bara admin ändrar
create policy "rows read" on public.warehouse_rows for select to authenticated using (shop_id = public.current_shop());
create policy "rows write" on public.warehouse_rows for all to authenticated
  using (shop_id = public.current_shop() and public.is_admin()) with check (shop_id = public.current_shop() and public.is_admin());
create policy "settings read" on public.app_settings for select to authenticated using (shop_id = public.current_shop());
create policy "settings write" on public.app_settings for all to authenticated
  using (shop_id = public.current_shop() and public.is_admin()) with check (shop_id = public.current_shop() and public.is_admin());

-- Privat bucket; filer ligger under <shop-id>/...
insert into storage.buckets (id, name, public) values ('tire-photos', 'tire-photos', false)
on conflict (id) do update set public = false;

create policy "photos read" on storage.objects for select to authenticated
  using (bucket_id = 'tire-photos' and (storage.foldername(name))[1] = public.current_shop()::text);
create policy "photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'tire-photos' and (storage.foldername(name))[1] = public.current_shop()::text);
create policy "photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'tire-photos' and (storage.foldername(name))[1] = public.current_shop()::text and public.is_admin());

-- Funktionerna får bara anropas av inloggade användare
revoke execute on function public.create_shop(text), public.create_invite(text), public.accept_invite(text), public.current_shop(), public.is_admin() from public, anon;
grant execute on function public.create_shop(text), public.create_invite(text), public.accept_invite(text), public.current_shop(), public.is_admin() to authenticated;
