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
  cover_width integer null,
  cover_height integer null,
  is_featured boolean not null default false,
  sort_order integer not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published')),
  download_count integer not null default 0 check (download_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.brochures
  add column if not exists cover_width integer,
  add column if not exists cover_height integer;

create index if not exists brochures_status_idx on public.brochures (status);
create index if not exists brochures_category_idx on public.brochures (category);
create index if not exists brochures_listing_id_idx on public.brochures (listing_id);
create index if not exists brochures_sort_order_idx on public.brochures (sort_order);
create index if not exists brochures_created_at_idx on public.brochures (created_at desc);
create unique index if not exists brochures_one_featured_idx
  on public.brochures (is_featured) where is_featured;

create table if not exists public.brochure_activity_log (
  id bigint generated always as identity primary key,
  brochure_id uuid,
  actor_email text not null,
  action text not null,
  title text not null,
  occurred_at timestamptz not null default now()
);

alter table public.brochure_activity_log enable row level security;
revoke all on public.brochure_activity_log from public, anon, authenticated;
grant select on public.brochure_activity_log to authenticated;

drop policy if exists brochure_activity_log_admin_read on public.brochure_activity_log;
create policy brochure_activity_log_admin_read
on public.brochure_activity_log for select
to authenticated
using (public.is_admin());

create or replace function public.log_brochure_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_name text;
  item_id uuid;
  item_title text;
begin
  if tg_op = 'INSERT' then
    action_name := 'Uploaded brochure';
    item_id := new.id;
    item_title := new.title;
  elsif tg_op = 'DELETE' then
    action_name := 'Deleted brochure';
    item_id := old.id;
    item_title := old.title;
  else
    item_id := new.id;
    item_title := new.title;
    if old.status is distinct from new.status then
      action_name := case when new.status = 'published' then 'Published brochure' else 'Unpublished brochure' end;
    elsif old.file_path is distinct from new.file_path then
      action_name := 'Replaced brochure file';
    else
      action_name := 'Edited brochure';
    end if;
  end if;

  insert into public.brochure_activity_log (brochure_id, actor_email, action, title)
  values (
    item_id,
    coalesce(auth.jwt() ->> 'email', 'unknown'),
    action_name,
    coalesce(item_title, 'Untitled brochure')
  );
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.log_brochure_activity() from public, anon, authenticated;

drop trigger if exists brochures_log_activity on public.brochures;
create trigger brochures_log_activity
after insert or update or delete on public.brochures
for each row execute function public.log_brochure_activity();

create table if not exists public.brochure_upload_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0
);

alter table public.brochure_upload_rate_limits enable row level security;
revoke all on public.brochure_upload_rate_limits from public, anon, authenticated;

create or replace function public.consume_brochure_upload_rate_limit()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_count integer;
begin
  if current_user_id is null or not public.is_admin() then
    return false;
  end if;

  insert into public.brochure_upload_rate_limits (user_id, window_started_at, request_count)
  values (current_user_id, now(), 1)
  on conflict (user_id) do update
  set window_started_at = case
        when public.brochure_upload_rate_limits.window_started_at <= now() - interval '15 minutes' then now()
        else public.brochure_upload_rate_limits.window_started_at
      end,
      request_count = case
        when public.brochure_upload_rate_limits.window_started_at <= now() - interval '15 minutes' then 1
        else public.brochure_upload_rate_limits.request_count + 1
      end
  returning request_count into current_count;
  return current_count <= 20;
end;
$$;

revoke all on function public.consume_brochure_upload_rate_limit() from public, anon;
grant execute on function public.consume_brochure_upload_rate_limit() to authenticated;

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
values ('brochures', 'brochures', false, 26214400, array['application/pdf'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brochure-covers', 'brochure-covers', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists brochures_storage_public_read on storage.objects;
drop policy if exists brochures_storage_published_read on storage.objects;
create policy brochures_storage_published_read
on storage.objects for select
to anon, authenticated
using (
  bucket_id = 'brochures'
  and exists (
    select 1 from public.brochures
    where public.brochures.file_path = storage.objects.name
      and public.brochures.status = 'published'
  )
);

drop policy if exists brochures_covers_published_read on storage.objects;
create policy brochures_covers_published_read
on storage.objects for select
to anon, authenticated
using (
  bucket_id = 'brochure-covers'
  and exists (
    select 1 from public.brochures
    where public.brochures.cover_path = storage.objects.name
      and public.brochures.status = 'published'
  )
);

drop policy if exists brochures_storage_admin_read on storage.objects;
create policy brochures_storage_admin_read
on storage.objects for select
to authenticated
using (bucket_id in ('brochures', 'brochure-covers') and public.is_admin());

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
