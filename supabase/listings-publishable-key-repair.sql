grant usage on schema public to anon, authenticated;

revoke select on public.listings from anon;
revoke select (status, type, category, amenities, features) on public.listings from anon;
grant select (status, type, category, amenities, features) on public.listings to anon;

drop policy if exists listings_read_published on public.listings;
create policy listings_read_published
on public.listings for select
to anon, authenticated
using (status = 'published');

grant select on public.listings_public to anon, authenticated;
alter function public.get_listing_facets() security invoker;
revoke all on function public.get_listing_facets() from public;
grant execute on function public.get_listing_facets() to anon, authenticated;
