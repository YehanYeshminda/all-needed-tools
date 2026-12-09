-- Mock API: what each webhook URL answers. The app server checks the values before saving them.
alter table public.hooks
  add column resp_status int not null default 200 check (resp_status between 200 and 599),
  add column resp_type text not null default 'application/json' check (length(resp_type) <= 200),
  add column resp_body text not null default '{"ok": true}' check (octet_length(resp_body) <= 65536),
  add column resp_delay_ms int not null default 0 check (resp_delay_ms between 0 and 10000);

-- Now also hands back what to answer, so recording and replying take one round trip. Null if there's no such hook.
drop function public.log_hook_request;
create function public.log_hook_request(p_hook text, p_method text, p_path text, p_query text, p_headers jsonb, p_body text, p_base64 boolean, p_size int, p_ip text, p_keep int, p_cap bigint)
returns jsonb language plpgsql set search_path = '' as $$
declare
  hook public.hooks;
  new_id bigint;
begin
  select * into hook from public.hooks where id = p_hook and expires_at > now();
  if not found then
    return null;
  end if;
  -- ponytail: sums every stored body on each insert; fine for a few hundred MB, keep a running total if it grows.
  if (select coalesce(sum(octet_length(body)), 0) from public.hook_requests) + octet_length(p_body) > p_cap then
    raise exception 'hooks full' using errcode = 'P0001';
  end if;
  insert into public.hook_requests (hook_id, method, path, query, headers, body, body_base64, size, ip)
  values (p_hook, p_method, p_path, p_query, p_headers, p_body, p_base64, p_size, p_ip)
  returning id into new_id;
  delete from public.hook_requests where hook_id = p_hook
    and id not in (select id from public.hook_requests where hook_id = p_hook order by id desc limit p_keep);
  return jsonb_build_object('status', hook.resp_status, 'type', hook.resp_type, 'body', hook.resp_body, 'delay_ms', hook.resp_delay_ms);
end $$;

revoke execute on function public.log_hook_request from public, anon, authenticated;
grant execute on function public.log_hook_request to service_role;
