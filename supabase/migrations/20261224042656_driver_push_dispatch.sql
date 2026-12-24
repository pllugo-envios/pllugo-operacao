create extension if not exists pg_cron;
create extension if not exists pg_net;

-- An invocation takes a short lease. A driver/day slot counts one push batch,
-- including a failed attempt, so retries cannot bypass the daily cap.
create table app.driver_push_attempts (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references app.drivers(id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index driver_push_attempts_driver_date
  on app.driver_push_attempts(driver_id, attempted_at desc);
alter table app.driver_push_attempts enable row level security;
revoke all on app.driver_push_attempts from public, anon, authenticated;
alter table app.alerts add column push_attempted_at timestamptz;

create function app.claim_driver_push(p_dispatch_token text)
returns table (driver_id uuid, notifications jsonb)
language plpgsql security definer set search_path = ''
as $$
declare
  day_start timestamptz := date_trunc('day', now(), 'America/Sao_Paulo');
begin
  if p_dispatch_token is null or not exists (
    select 1 from vault.decrypted_secrets s where s.name = 'pllugo_driver_dispatch'
      and s.decrypted_secret = p_dispatch_token
  ) then
    raise exception 'Unauthorized dispatch' using errcode = '42501';
  end if;
  if not pg_try_advisory_xact_lock(55182340) then return; end if;
  return query
  with candidates as (
    select a.id, a.driver_id, a.titulo, a.mensagem, a.contexto, a.created_at
      from app.alerts a join app.drivers d on d.id = a.driver_id and d.status = 'active'
     where a.delivered_at is null and a.read_at is null
       and a.created_at >= now() - interval '24 hours'
       and (a.push_attempted_at is null or a.push_attempted_at < now() - interval '30 minutes')
       and (a.severidade = 'critico' or extract(hour from now() at time zone 'America/Sao_Paulo') between 7 and 20)
       and exists (select 1 from app.push_subscriptions s where s.driver_id = d.id)
       and (a.tipo <> 'comunicado' or exists (
         select 1 from app.announcements n
         join app.announcement_targets t on n.id = t.announcement_id
         where n.id::text = a.contexto->>'announcement_id'
           and n.archived_at is null and (n.expires_at is null or n.expires_at > now())
           and (t.driver_id = d.id or t.base_id = d.base_id)
       ))
       and (a.tipo not in ('nova_pendencia', 'resposta_operacao') or exists (
         select 1 from app.tickets t where t.id::text = a.contexto->>'ticket_id'
           and t.driver_id = d.id and (a.tipo = 'resposta_operacao' or t.status = 'aberto')
       ))
  ), next_drivers as (
    select c.driver_id from candidates c
    where (select count(*) from app.driver_push_attempts p
           where p.driver_id = c.driver_id and p.attempted_at >= day_start) < 3
      and not exists (select 1 from app.driver_push_attempts p where p.driver_id = c.driver_id
                      and p.attempted_at >= now() - interval '4 minutes')
    group by c.driver_id order by min(c.created_at) limit 10
  ), reserved as (
    insert into app.driver_push_attempts as p (driver_id)
    select n.driver_id from next_drivers n returning p.driver_id
  ), claimed as (
    update app.alerts a set push_attempted_at = now()
    from candidates c join reserved r on r.driver_id = c.driver_id
    where a.id = c.id
    returning a.driver_id, a.id, a.titulo, a.mensagem, a.contexto, a.created_at
  )
  select c.driver_id, jsonb_agg(jsonb_build_object(
    'id', c.id, 'title', c.titulo, 'body', c.mensagem, 'url', c.contexto->>'url'
  ) order by c.created_at desc, c.id)
  from claimed c group by c.driver_id;
end;
$$;
revoke all on function app.claim_driver_push(text) from public, anon, authenticated;
grant execute on function app.claim_driver_push(text) to service_role;
revoke all on function app.mark_alerts_delivered(uuid[]) from public, anon, authenticated;
grant execute on function app.mark_alerts_delivered(uuid[]) to service_role;

-- Store a dedicated dispatch token in Vault. No privileged API key in the job.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'pllugo_driver_dispatch') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text,
                                'pllugo_driver_dispatch');
  end if;
end;
$$;

create function app.dispatch_driver_push()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from app.driver_push_attempts where attempted_at < now() - interval '7 days';
  if not exists (
    select 1 from app.alerts a where a.delivered_at is null and a.read_at is null
      and a.created_at >= now() - interval '24 hours'
      and (a.push_attempted_at is null or a.push_attempted_at < now() - interval '30 minutes')
      and exists (select 1 from app.push_subscriptions s where s.driver_id = a.driver_id)
  ) then return; end if;
  perform net.http_post(
    url := 'https://dfaoyjlzxnbephvcgkfz.supabase.co/functions/v1/push-send',
    headers := jsonb_build_object('content-type', 'application/json', 'x-pllugo-dispatch', s.decrypted_secret),
    timeout_milliseconds := 10000
  ) from vault.decrypted_secrets s where s.name = 'pllugo_driver_dispatch';
end;
$$;
revoke all on function app.dispatch_driver_push() from public, anon, authenticated, service_role;

-- Evaluate completed SLA imports using the same J&T source precedence as Driver.
create function app.queue_driver_sla_alerts()
returns void
language sql security definer set search_path = ''
as $$
  with today as (
    select (now() at time zone 'America/Sao_Paulo')::date as day
  ), limits as (
    select coalesce(max((value->>'pendentes_atencao')::int), 10) as attention,
           coalesce(max((value->>'pendentes_critico')::int), 20) as critical
      from app.settings where key = 'alert_limits' and base_id is null
  ), pending as (
    select d.id, s.date, sum(s.pendentes) as total
      from public.sla_drivers s
      join today t on t.day = s.date
      join app.drivers d on d.id = s.driver_id and d.status = 'active'
     where s.source in ('jt', 'jt_real', 'imile', 'anjun')
       and (s.source <> 'jt' or not exists (
         select 1 from public.sla_drivers official where official.date = s.date
            and official.driver_id = s.driver_id and official.source = 'jt_real'
       ))
     group by d.id, s.date
  ), qualified as (
    select p.*, case when p.total >= l.critical then 'pendentes_critico'
                    else 'pendentes_atencao' end as tipo
      from pending p cross join limits l where p.total >= l.attention
  )
  insert into app.alerts (driver_id, tipo, severidade, dedupe_key, titulo, mensagem, contexto)
  select q.id, q.tipo, case when q.tipo = 'pendentes_critico' then 'critico' else 'atencao' end,
         q.id || ':' || q.date || ':' || q.tipo,
         'Pendências na rota', 'Abra o app para consultar o desempenho de hoje.',
         jsonb_build_object('date', q.date, 'pendentes', q.total, 'url', '/hoje')
    from qualified q on conflict (dedupe_key) do nothing;
$$;
revoke all on function app.queue_driver_sla_alerts() from public, anon, authenticated, service_role;
