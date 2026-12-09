-- Webhook inspector: a URL (/h/{id}) that records the requests sent to it. Viewing them takes the token only the
-- creator's browser holds (its SHA-256 is kept here). Only the app server (secret key) reaches any of it.
create table public.hooks (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  token_hash text not null,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);
create index hooks_expires_at on public.hooks (expires_at);

create table public.hook_requests (
  id bigint generated always as identity primary key,
  hook_id text not null references public.hooks (id) on delete cascade,
  method text not null,
  path text not null,
  query text not null,
  headers jsonb not null,
  body text not null,
  body_base64 boolean not null,
  size int not null,
  ip text,
  created_at timestamptz not null default now()
);
create index hook_requests_hook on public.hook_requests (hook_id, id desc);

alter table public.hooks enable row level security;
alter table public.hook_requests enable row level security;
revoke all on public.hooks, public.hook_requests from anon, authenticated;

-- Records a request to a live hook and keeps only its newest p_keep. Null if there's no such hook.
-- ponytail: sums every stored body on each insert; fine for a few hundred MB, keep a running total if it grows.
create function public.log_hook_request(p_hook text, p_method text, p_path text, p_query text, p_headers jsonb, p_body text, p_base64 boolean, p_size int, p_ip text, p_keep int, p_cap bigint)
returns bigint language plpgsql set search_path = '' as $$
declare new_id bigint;
begin
  if not exists (select 1 from public.hooks where id = p_hook and expires_at > now()) then
    return null;
  end if;
  if (select coalesce(sum(octet_length(body)), 0) from public.hook_requests) + octet_length(p_body) > p_cap then
    raise exception 'hooks full' using errcode = 'P0001';
  end if;
  insert into public.hook_requests (hook_id, method, path, query, headers, body, body_base64, size, ip)
  values (p_hook, p_method, p_path, p_query, p_headers, p_body, p_base64, p_size, p_ip)
  returning id into new_id;
  delete from public.hook_requests where hook_id = p_hook
    and id not in (select id from public.hook_requests where hook_id = p_hook order by id desc limit p_keep);
  return new_id;
end $$;

revoke execute on function public.log_hook_request from public, anon, authenticated;
grant execute on function public.log_hook_request to service_role;
