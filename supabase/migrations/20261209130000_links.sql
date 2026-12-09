-- Short links: /go/{id} sends people on to `target`, which the creator can change later (so a printed QR code can
-- point somewhere new). Editing takes the token only the creator's browser holds; its SHA-256 is kept here.
-- Only the app server (secret key) reaches any of it.
create table public.links (
  id text primary key check (id ~ '^[A-Za-z0-9-]{3,40}$'),
  target text not null check (target ~ '^https?://' and length(target) <= 2000),
  token_hash text not null,
  clicks bigint not null default 0,
  -- Set by hand (Supabase dashboard) to stop a link that's being abused.
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);

-- Clicks per link per day (UTC), for the chart of the last 30 days.
create table public.link_clicks (
  link_id text not null references public.links (id) on delete cascade,
  day date not null,
  clicks int not null default 0,
  primary key (link_id, day)
);

alter table public.links enable row level security;
alter table public.link_clicks enable row level security;
revoke all on public.links, public.link_clicks from anon, authenticated;

-- Where a link goes, counting the click. Null if there's no such link, or it's been stopped.
create function public.follow_link(p_id text)
returns text language plpgsql set search_path = '' as $$
declare dest text;
begin
  update public.links set clicks = clicks + 1 where id = p_id and not disabled returning target into dest;
  if dest is null then
    return null;
  end if;
  insert into public.link_clicks (link_id, day, clicks) values (p_id, (now() at time zone 'utc')::date, 1)
  on conflict (link_id, day) do update set clicks = public.link_clicks.clicks + 1;
  return dest;
end $$;

revoke execute on function public.follow_link from public, anon, authenticated;
grant execute on function public.follow_link to service_role;
