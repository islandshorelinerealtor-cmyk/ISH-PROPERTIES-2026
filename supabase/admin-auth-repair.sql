create table if not exists public.admin_emails (
  email text primary key check (email = lower(email)),
  added_at timestamptz not null default now()
);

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

revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;

alter table public.admin_emails enable row level security;
revoke all on public.admin_emails from public, anon, authenticated;
grant select on public.admin_emails to authenticated;

drop policy if exists admin_emails_admin_read on public.admin_emails;
create policy admin_emails_admin_read
on public.admin_emails for select
to authenticated
using (public.is_admin());
