-- Files and secrets shared by link. The browser encrypts them before upload and keeps the key in the link's #fragment,
-- so what's stored here is only ciphertext and its size. Only the app server (secret key) reaches any of it.
create table public.shares (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  kind text not null check (kind in ('file', 'secret')),
  size bigint not null check (size > 0),
  max_views int not null check (max_views between 1 and 100),
  views int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (expires_at <= created_at + interval '7 days 1 minute')
);
create index shares_expires_at on public.shares (expires_at);
alter table public.shares enable row level security;
revoke all on public.shares from anon, authenticated;

-- Adds a share unless live shares would pass p_cap bytes. The lock stops two uploads at once both fitting under it.
create function public.create_share(p_id text, p_kind text, p_size bigint, p_views int, p_hours int, p_cap bigint)
returns timestamptz language plpgsql set search_path = '' as $$
declare expires timestamptz := now() + make_interval(hours => p_hours);
begin
  perform pg_advisory_xact_lock(hashtext('public.shares'));
  if (select coalesce(sum(size), 0) from public.shares where expires_at > now()) + p_size > p_cap then
    raise exception 'shares full' using errcode = 'P0001';
  end if;
  insert into public.shares (id, kind, size, max_views, expires_at) values (p_id, p_kind, p_size, p_views, expires);
  return expires;
end $$;

-- Counts one opening, atomically; no row back if the share is gone, expired or used up.
create function public.claim_share(p_id text)
returns table (kind text, views int, max_views int) language sql set search_path = '' as $$
  update public.shares set views = views + 1
  where id = p_id and views < max_views and expires_at > now()
  returning kind, views, max_views
$$;

revoke execute on function public.create_share, public.claim_share from public, anon, authenticated;
grant execute on function public.create_share, public.claim_share to service_role;

insert into storage.buckets (id, name, public, file_size_limit) values ('shares', 'shares', false, 52428800);
