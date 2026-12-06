create extension if not exists pgcrypto;

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  excerpt text,
  description text,
  price numeric null,
  beds integer,
  baths integer,
  half_baths integer,
  area numeric,
  lot_size numeric,
  floors integer,
  type text,
  category text,
  labels text[] not null default '{}',
  amenities text[] not null default '{}',
  features text[] not null default '{}',
  images text[] not null default '{}',
  address text,
  lat double precision,
  lng double precision,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_emails (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);

create index if not exists listings_status_idx on public.listings (status);
create index if not exists listings_created_at_idx on public.listings (created_at desc);
create index if not exists listings_slug_idx on public.listings (slug);
create index if not exists listings_price_idx on public.listings (price);
create index if not exists listings_type_idx on public.listings (type);
create index if not exists listings_category_idx on public.listings (category);

create or replace function public.set_listing_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists listings_set_updated_at on public.listings;
create trigger listings_set_updated_at
before update on public.listings
for each row execute function public.set_listing_updated_at();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    lower(coalesce(auth.jwt() ->> 'email', '')) <> ''
    and coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google'
    -- Check Supabase's verified auth record, not editable user_metadata.
    and exists (
      select 1
      from auth.users as signed_in_user
      where signed_in_user.id = auth.uid()
        and lower(signed_in_user.email) = lower(auth.jwt() ->> 'email')
        and signed_in_user.email_confirmed_at is not null
    )
    and exists (
      select 1
      from auth.sessions as active_session
      where active_session.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
        and active_session.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.admin_emails as admins
      where admins.email = lower(auth.jwt() ->> 'email')
    );
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.is_admin() from anon, authenticated;
grant execute on function public.is_admin() to authenticated;

create or replace function public.get_listing_facets()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'types', coalesce((select jsonb_agg(distinct l.type) from public.listings as l where l.status = 'published' and l.type is not null and l.type <> ''), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(distinct l.category) from public.listings as l where l.status = 'published' and l.category is not null and l.category <> ''), '[]'::jsonb),
    'amenities', coalesce((select jsonb_agg(distinct items.value) from public.listings as l, unnest(l.amenities) as items(value) where l.status = 'published' and items.value <> ''), '[]'::jsonb),
    'features', coalesce((select jsonb_agg(distinct items.value) from public.listings as l, unnest(l.features) as items(value) where l.status = 'published' and items.value <> ''), '[]'::jsonb)
  );
$$;

revoke all on function public.get_listing_facets() from public;
grant execute on function public.get_listing_facets() to anon, authenticated;

alter table public.listings enable row level security;
alter table public.admin_emails enable row level security;

revoke all on public.listings from public, anon, authenticated;
grant select on public.listings to anon, authenticated;
grant insert, update, delete on public.listings to authenticated;

drop policy if exists listings_read_published on public.listings;
create policy listings_read_published
on public.listings for select
to anon, authenticated
using (status = 'published');

drop policy if exists listings_admin_read_all on public.listings;
create policy listings_admin_read_all
on public.listings for select
to authenticated
using (public.is_admin());

drop policy if exists listings_admin_insert on public.listings;
create policy listings_admin_insert
on public.listings for insert
to authenticated
with check (public.is_admin());

drop policy if exists listings_admin_update on public.listings;
create policy listings_admin_update
on public.listings for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists listings_admin_delete on public.listings;
create policy listings_admin_delete
on public.listings for delete
to authenticated
using (public.is_admin());

revoke all on public.admin_emails from public, anon, authenticated;
grant select on public.admin_emails to authenticated;

drop policy if exists admin_emails_admin_read on public.admin_emails;
create policy admin_emails_admin_read
on public.admin_emails for select
to authenticated
using (public.is_admin());

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'listing-images',
  'listing-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists listing_images_public_read on storage.objects;
create policy listing_images_public_read
on storage.objects for select
to anon, authenticated
using (bucket_id = 'listing-images');

drop policy if exists listing_images_admin_insert on storage.objects;
create policy listing_images_admin_insert
on storage.objects for insert
to authenticated
with check (bucket_id = 'listing-images' and public.is_admin());

drop policy if exists listing_images_admin_update on storage.objects;
create policy listing_images_admin_update
on storage.objects for update
to authenticated
using (bucket_id = 'listing-images' and public.is_admin())
with check (bucket_id = 'listing-images' and public.is_admin());

drop policy if exists listing_images_admin_delete on storage.objects;
create policy listing_images_admin_delete
on storage.objects for delete
to authenticated
using (bucket_id = 'listing-images' and public.is_admin());
