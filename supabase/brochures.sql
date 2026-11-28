create extension if not exists pgcrypto;

create table if not exists public.brochures (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  description text,
  category text check (category in ('Company profile', 'Estate / development', 'Property', 'Citizenship programme', 'Other')),
  listing_id uuid null references public.listings(id) on delete set null,
  file_path text not null,
  file_name text,
  file_size bigint,
  page_count integer,
  cover_path text null,
  is_featured boolean not null default false,
  sort_order integer not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published')),
  download_count integer not null default 0 check (download_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists brochures_status_idx on public.brochures (status);
create index if not exists brochures_category_idx on public.brochures (category);
create index if not exists brochures_listing_id_idx on public.brochures (listing_id);
create index if not exists brochures_sort_order_idx on public.brochures (sort_order);
create index if not exists brochures_created_at_idx on public.brochures (created_at desc);
create unique index if not exists brochures_one_featured_idx
  on public.brochures (is_featured) where is_featured;

create or replace function public.set_brochure_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists brochures_set_updated_at on public.brochures;
create trigger brochures_set_updated_at
before update on public.brochures
for each row execute function public.set_brochure_updated_at();

alter table public.brochures enable row level security;
revoke all on public.brochures from public, anon, authenticated;
grant select on public.brochures to anon, authenticated;
grant insert, update, delete on public.brochures to authenticated;

drop policy if exists brochures_read_published on public.brochures;
create policy brochures_read_published
on public.brochures for select
to anon, authenticated
using (status = 'published');

drop policy if exists brochures_admin_read_all on public.brochures;
create policy brochures_admin_read_all
on public.brochures for select
to authenticated
using (public.is_admin());

drop policy if exists brochures_admin_insert on public.brochures;
create policy brochures_admin_insert
on public.brochures for insert
to authenticated
with check (public.is_admin());

drop policy if exists brochures_admin_update on public.brochures;
create policy brochures_admin_update
on public.brochures for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists brochures_admin_delete on public.brochures;
create policy brochures_admin_delete
on public.brochures for delete
to authenticated
using (public.is_admin());

create or replace function public.increment_brochure_download(brochure_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.brochures
  set download_count = download_count + 1
  where id = brochure_id and status = 'published';
$$;

revoke all on function public.increment_brochure_download(uuid) from public;
grant execute on function public.increment_brochure_download(uuid) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brochures', 'brochures', true, 26214400, array['application/pdf'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brochure-covers', 'brochure-covers', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists brochures_storage_public_read on storage.objects;
create policy brochures_storage_public_read
on storage.objects for select
to anon, authenticated
using (bucket_id in ('brochures', 'brochure-covers'));

drop policy if exists brochures_storage_admin_insert on storage.objects;
create policy brochures_storage_admin_insert
on storage.objects for insert
to authenticated
with check (bucket_id in ('brochures', 'brochure-covers') and public.is_admin());

drop policy if exists brochures_storage_admin_update on storage.objects;
create policy brochures_storage_admin_update
on storage.objects for update
to authenticated
using (bucket_id in ('brochures', 'brochure-covers') and public.is_admin())
with check (bucket_id in ('brochures', 'brochure-covers') and public.is_admin());

drop policy if exists brochures_storage_admin_delete on storage.objects;
create policy brochures_storage_admin_delete
on storage.objects for delete
to authenticated
using (bucket_id in ('brochures', 'brochure-covers') and public.is_admin());
