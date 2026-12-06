do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'listings'
      and column_name = 'area'
      and data_type <> 'text'
  ) and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'listings'
      and column_name = 'area_sqft'
  ) then
    alter table public.listings rename column area to area_sqft;
  end if;
end;
$$;

alter table public.listings
  add column if not exists address text,
  add column if not exists area text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists country text default 'Nigeria',
  add column if not exists lat numeric,
  add column if not exists lng numeric,
  add column if not exists location_precision text,
  add column if not exists location_privacy text not null default 'exact',
  add column if not exists geocode_source text,
  add column if not exists geocoded_at timestamptz;

alter table public.listings
  alter column lat type numeric using lat::numeric,
  alter column lng type numeric using lng::numeric;

update public.listings set country = 'Nigeria' where country is null;
alter table public.listings alter column country set default 'Nigeria';
alter table public.listings alter column country set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'listings_lat_range_check') then
    alter table public.listings add constraint listings_lat_range_check
      check (lat is null or lat between -90 and 90);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'listings_lng_range_check') then
    alter table public.listings add constraint listings_lng_range_check
      check (lng is null or lng between -180 and 180);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'listings_location_precision_check') then
    alter table public.listings add constraint listings_location_precision_check
      check (location_precision is null or location_precision in ('exact', 'street', 'area', 'city'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'listings_location_privacy_check') then
    alter table public.listings add constraint listings_location_privacy_check
      check (location_privacy in ('exact', 'approximate', 'hidden'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'listings_geocode_source_check') then
    alter table public.listings add constraint listings_geocode_source_check
      check (geocode_source is null or geocode_source in ('geoapify', 'photon', 'manual'));
  end if;
end;
$$;

create index if not exists listings_location_coords_idx on public.listings (lat, lng);
create index if not exists listings_city_idx on public.listings (city);
create index if not exists listings_state_idx on public.listings (state);

create or replace function public.normalize_location_text(value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select translate(
    lower(coalesce(value, '')),
    'àáâãäåāăąçćčďèéêëēėęěìíîïīįñńòóôõöøōùúûüūýÿžźż',
  repeat('a', 9) || repeat('c', 3) || 'd' || repeat('e', 8) ||
  repeat('i', 6) || repeat('n', 2) || repeat('o', 7) ||
  repeat('u', 5) || repeat('y', 2) || repeat('z', 3)
  );
$$;

create or replace view public.listings_public
with (security_barrier = true)
as
select
  l.id,
  l.slug,
  l.title,
  l.excerpt,
  l.description,
  l.price,
  l.beds,
  l.baths,
  l.half_baths,
  l.area_sqft,
  l.lot_size,
  l.floors,
  l.type,
  l.category,
  l.labels,
  l.amenities,
  l.features,
  l.images,
  case when l.location_privacy = 'exact' then l.address
       when l.location_privacy = 'approximate' then null
       else null end as address,
  case when l.location_privacy = 'hidden' then null else l.area end as area,
  case when l.location_privacy = 'hidden' then null else l.city end as city,
  case when l.location_privacy = 'hidden' then null else l.state end as state,
  case when l.location_privacy = 'hidden' then null else l.country end as country,
  case
    when l.location_privacy = 'exact' then l.lat
    when l.location_privacy = 'approximate' and l.lat is not null and l.lng is not null then
      l.lat + (sqrt(mod(abs(hashtext(l.id::text)::bigint), 2147483647)::numeric / 2147483647)
        * 250 * cos(mod(abs(hashtext(l.id::text || ':bearing')::bigint), 2147483647)::numeric / 2147483647 * 2 * pi()))
        / 111320
    else null
  end as lat,
  case
    when l.location_privacy = 'exact' then l.lng
    when l.location_privacy = 'approximate' and l.lat is not null and l.lng is not null then
      l.lng + (sqrt(mod(abs(hashtext(l.id::text)::bigint), 2147483647)::numeric / 2147483647)
        * 250 * sin(mod(abs(hashtext(l.id::text || ':bearing')::bigint), 2147483647)::numeric / 2147483647 * 2 * pi()))
        / (111320 * greatest(abs(cos(radians(l.lat))), 0.01))
    else null
  end as lng,
  l.location_precision,
  l.location_privacy,
  l.created_at,
  l.updated_at,
  l.status,
  public.normalize_location_text(concat_ws(
    ' ',
    case when l.location_privacy = 'exact' then l.address end,
    case when l.location_privacy <> 'hidden' then l.area end,
    case when l.location_privacy <> 'hidden' then l.city end,
    case when l.location_privacy <> 'hidden' then l.state end
  )) as location_search
from public.listings as l
where l.status = 'published';

revoke select on public.listings from anon;
grant select (status, type, category, amenities, features) on public.listings to anon;
grant select on public.listings_public to anon, authenticated;

drop policy if exists listings_read_published on public.listings;
create policy listings_read_published
on public.listings for select
to anon
using (status = 'published');

drop policy if exists listings_admin_read_all on public.listings;
create policy listings_admin_read_all
on public.listings for select
to authenticated
using (public.is_admin());

revoke all on function public.normalize_location_text(text) from public;
grant execute on function public.normalize_location_text(text) to anon, authenticated;
