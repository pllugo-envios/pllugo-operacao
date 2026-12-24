-- Coortes de rota da SLA Operacao agrupadas por data, cliente, unidade e nome.
-- O teste sla-driver-source compara esta consulta com o gateway da Operacao.
create function app.operation_route_rows(p_from date, p_to date)
returns table (source text, unit text, date date, driver_name text, total bigint,
               delivered bigint, pending bigint, problems bigint, delivery_basis text)
language sql stable security invoker set search_path = ''
as $$
with imile_dispatches AS (
 SELECT e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date date,min(e.event_at) ofd_at,
 (array_agg(NULLIF(btrim(e.driver_name),'') ORDER BY (NULLIF(btrim(e.driver_name),'') IS NULL),e.event_at DESC))[1] driver_name
 FROM public.imile_scan_events e WHERE e.event_type='ofd' AND e.event_at>=(p_from::timestamp AT TIME ZONE 'America/Sao_Paulo') AND e.event_at<((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
 AND EXISTS(SELECT 1 FROM public.imile_scan_coverage c WHERE c.unit=e.unit AND c.date=(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date AND c.kind='routes')
 GROUP BY e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date
), imile_route_results AS (
 SELECT r.*,EXISTS(SELECT 1 FROM public.imile_scan_events e WHERE e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='delivered' AND e.event_at>=r.ofd_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')) done FROM imile_dispatches r
), imile_routes AS (
 SELECT 'iMile'::text source,unit,date,COALESCE(driver_name,'Sem motorista identificado') driver_name,count(*)::bigint total,
 count(*) FILTER(WHERE done)::bigint delivered,count(*) FILTER(WHERE NOT done)::bigint pending,0::bigint problems,'same_day_route'::text delivery_basis
 FROM imile_route_results GROUP BY unit,date,COALESCE(driver_name,'Sem motorista identificado')
), dispatch_candidates AS (
  SELECT
   o.source,o.unit,o.order_key,o.ofd_at,o.delivered_at,o.occurrence_type,
   (o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,
   o.driver_name,o.operational_date,0 AS evidence_rank
  FROM public.operational_orders o
  WHERE o.source IN ('J&T','Anjun') AND o.unit IN ('maua','maua2','rbp') AND (o.source='Anjun' OR NULLIF(btrim(o.driver_name),'') IS NOT NULL) AND o.ofd_at>=(p_from::timestamp AT TIME ZONE 'America/Sao_Paulo') AND o.ofd_at<((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
  UNION ALL
  SELECT 'Anjun',e.unit,e.order_key,e.event_at,NULL::timestamptz,NULL::text,
   (e.event_at AT TIME ZONE 'America/Sao_Paulo')::date,e.driver_name,NULL::date,1
  FROM public.order_events e
  WHERE e.source='anjun' AND e.event_type='ofd' AND e.unit IN ('maua','maua2','rbp') AND e.event_at>=(p_from::timestamp AT TIME ZONE 'America/Sao_Paulo') AND e.event_at<((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
 ), dispatches AS (
  SELECT DISTINCT ON (source,unit,date,order_key) * FROM dispatch_candidates
  ORDER BY source,unit,date,order_key,ofd_at DESC,(NULLIF(btrim(driver_name),'') IS NULL),evidence_rank,operational_date DESC
 ), anjun_signatures AS (
  SELECT unit,order_key,(event_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,max(event_at) AS delivered_at
  FROM public.order_events WHERE source='anjun' AND event_type='delivered' AND unit IN ('maua','maua2','rbp') AND event_at>=(p_from::timestamp AT TIME ZONE 'America/Sao_Paulo') AND event_at<((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
  GROUP BY unit,order_key,(event_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), route_results AS (
  SELECT d.*,((d.delivered_at>=d.ofd_at AND d.delivered_at<((d.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR (c.last_delivered_at>=d.ofd_at AND c.last_delivered_at<((d.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR a.delivered_at>=d.ofd_at) IS TRUE AS delivered_same_day
  FROM dispatches d LEFT JOIN public.orders c ON c.source=CASE d.source WHEN 'J&T' THEN 'jt' ELSE 'anjun' END AND c.unit=d.unit AND c.order_key=d.order_key
  LEFT JOIN anjun_signatures a ON d.source='Anjun' AND a.unit=d.unit AND a.order_key=d.order_key AND a.date=d.date
 ), routes AS (
  SELECT d.source,d.unit,d.date,COALESCE(NULLIF(btrim(d.driver_name),''),'Sem motorista identificado') AS driver_name,count(*)::bigint AS total,
   count(*) FILTER(WHERE d.delivered_same_day)::bigint AS delivered,
   count(*) FILTER(WHERE NOT d.delivered_same_day)::bigint AS pending,
   count(*) FILTER(WHERE NULLIF(btrim(d.occurrence_type),'') IS NOT NULL AND NOT d.delivered_same_day)::bigint AS problems,
   'same_day_route'::text AS delivery_basis
  FROM route_results d
  GROUP BY d.source,d.unit,d.date,COALESCE(NULLIF(btrim(d.driver_name),''),'Sem motorista identificado')
 ), imile AS (
  SELECT 'iMile'::text AS source,u.key AS unit,s.date,
   COALESCE(NULLIF(btrim(d->>'name'),''),'Sem motorista identificado') AS driver_name,
   COALESCE((d->>'total')::bigint,0) AS total,COALESCE((d->>'delivered')::bigint,0) AS delivered,
   COALESCE((d->>'pendentes')::bigint,0) AS pending,COALESCE((d->>'problems')::bigint,0) AS problems,'reported_route_day'::text AS delivery_basis
  FROM public.sla_days s CROSS JOIN LATERAL jsonb_each(COALESCE(s.by_unit,'{}'::jsonb)) u
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.value->'drivers','[]'::jsonb)) d
  WHERE s.source='imile' AND s.date BETWEEN p_from AND p_to AND u.key IN ('maua','maua2','rbp')
  AND NOT EXISTS(SELECT 1 FROM public.imile_scan_coverage c WHERE c.unit=u.key AND c.date=s.date AND c.kind='routes')
 ), movements AS (SELECT * FROM routes UNION ALL SELECT * FROM imile UNION ALL SELECT * FROM imile_routes), grouped AS (
  SELECT source,unit,date,driver_name,sum(total)::bigint AS total,sum(delivered)::bigint AS delivered,
   sum(pending)::bigint AS pending,sum(problems)::bigint AS problems,delivery_basis
  FROM movements GROUP BY source,unit,date,driver_name,delivery_basis
 )
select g.source,g.unit,g.date,g.driver_name,g.total,g.delivered,g.pending,g.problems,g.delivery_basis
from grouped g;
$$;

revoke all on function app.operation_route_rows(date,date) from public, anon, authenticated;

create table app.driver_operation_sla (
  date date not null,
  source text not null,
  unit text not null,
  driver_name text not null,
  driver_id uuid references app.drivers(id) on delete set null,
  total integer not null,
  delivered integer not null,
  pending integer not null,
  problems integer not null,
  updated_at timestamptz not null,
  primary key (date,source,unit,driver_name)
);
create index driver_operation_sla_driver_date on app.driver_operation_sla(driver_id,date);
alter table app.driver_operation_sla enable row level security;
revoke all on app.driver_operation_sla from public, anon, authenticated;

create function app.operation_route_driver(p_source text,p_unit text,p_name text)
returns uuid
language sql stable security invoker set search_path = ''
as $$
  with input as (
    select app.normalize_name(p_name) as key, app.carrier_of_source(p_source) as carrier
    where p_name <> 'Sem motorista identificado'
  ), candidates as (
    select d.id, case when i.carrier_id = n.carrier then 0 else 1 end as priority
    from input n join app.driver_identities i on i.alias_key = n.key
    join app.drivers d on d.id = i.driver_id and d.status = 'active'
    join app.bases b on b.id = d.base_id
    where ((p_unit in ('maua','maua2') and b.code = 'MAU') or (p_unit = 'rbp' and b.code = 'RBP'))
      and (i.carrier_id = n.carrier or (p_source <> 'anjun' and i.carrier_id is null))
      and (p_source <> 'anjun' or i.confirmed_by is not null)
    union all
    select d.id, 2
    from input n join app.drivers d on d.name_key = n.key and d.status = 'active'
    join app.bases b on b.id = d.base_id
    where p_source <> 'anjun'
      and ((p_unit in ('maua','maua2') and b.code = 'MAU') or (p_unit = 'rbp' and b.code = 'RBP'))
  )
  select (array_agg(distinct c.id))[1]
  from candidates c where c.priority = (select min(priority) from candidates)
  having count(distinct c.id) = 1;
$$;
revoke all on function app.operation_route_driver(text,text,text) from public, anon, authenticated;

create function app.refresh_driver_operation_sla(p_from date,p_to date)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare changed integer;
begin
  if p_from is null or p_to is null or p_to - p_from not between 0 and 34 then
    raise exception 'Invalid projection date range' using errcode = '22023';
  end if;
  if not pg_try_advisory_xact_lock(55182341) then return 0; end if;

  delete from app.driver_operation_sla where date between p_from and p_to;
  insert into app.driver_operation_sla(date,source,unit,driver_name,driver_id,total,delivered,pending,problems,updated_at)
  with totals as (
    select r.date, case r.source when 'J&T' then 'jt' when 'iMile' then 'imile' else 'anjun' end as source,
           r.unit, r.driver_name, sum(r.total) as total, sum(r.delivered) as delivered,
           sum(r.pending) as pending, sum(r.problems) as problems
    from app.operation_route_rows(p_from,p_to) r group by r.date, r.source, r.unit, r.driver_name
  ), names as materialized (
    select distinct source,unit,driver_name from totals
  ), identities as materialized (
    select n.*,app.operation_route_driver(n.source,n.unit,n.driver_name) as driver_id from names n
  )
  select t.date,t.source,t.unit,t.driver_name,i.driver_id,t.total,t.delivered,t.pending,t.problems,now()
  from totals t join identities i using (source,unit,driver_name);
  get diagnostics changed = row_count;

  -- Upsert unresolved names using source rows, without incrementing on each refresh.
  insert into app.unmatched_aliases(source,raw_alias,alias_key,first_seen,last_seen,occurrences,total_orders)
  select p.source,min(p.driver_name),app.normalize_name(p.driver_name),min(p.date),max(p.date),
         count(*)::int,sum(p.total)::int
    from app.driver_operation_sla p
   where p.date between p_from and p_to and p.driver_id is null
     and p.driver_name <> 'Sem motorista identificado'
     and coalesce(app.normalize_name(p.driver_name),'') <> ''
   group by p.source,app.normalize_name(p.driver_name)
  on conflict (source,alias_key) do update
    set first_seen=least(app.unmatched_aliases.first_seen,excluded.first_seen),
        last_seen=greatest(app.unmatched_aliases.last_seen,excluded.last_seen),
        occurrences=greatest(app.unmatched_aliases.occurrences,excluded.occurrences),
        total_orders=greatest(app.unmatched_aliases.total_orders,excluded.total_orders)
    where app.unmatched_aliases.resolved_at is null;
  return changed;
end;
$$;
revoke all on function app.refresh_driver_operation_sla(date,date) from public, anon, authenticated;

create function app.operation_driver_daily(p_driver uuid,p_from date,p_to date)
returns table (date date,total integer,delivered integer,pendentes integer,problems integer,
               sla numeric,sources text[],updated_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select s.date,sum(s.total)::int,sum(s.delivered)::int,sum(s.pending)::int,sum(s.problems)::int,
         round(100.0*sum(s.delivered)/nullif(sum(s.total),0),1),
         array_agg(distinct s.source),max(s.updated_at)
    from app.driver_operation_sla s
   where s.driver_id=p_driver and s.date between p_from and p_to
   group by s.date order by s.date desc;
$$;
revoke all on function app.operation_driver_daily(uuid,date,date) from public, anon, authenticated;

create or replace function app.my_daily(p_from date,p_to date)
returns table (date date,total integer,delivered integer,pendentes integer,problems integer,
               sla numeric,sources text[],updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select * from app.operation_driver_daily(app.current_driver_id(),p_from,p_to);
$$;

create or replace function app.my_driver_test_preview()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with selected as (
    select d.id, g.test_driver_id, split_part(d.full_name, ' ', 1) as first_name
      from app.driver_test_previews g
      join app.profiles p on p.user_id = g.tester_id and p.role = 'tester' and p.active and (p.driver_id is null or p.driver_id = g.test_driver_id)
      join app.drivers d on d.id = g.driver_id and d.status = 'active'
     where g.tester_id = auth.uid() and g.expires_at > now()
  ), reference as (
    select (now() at time zone 'America/Sao_Paulo')::date as day
  ), daily as (
    select h.* from selected d cross join reference r
    cross join lateral app.operation_driver_daily(d.id, least(r.day - 29,date_trunc('month',r.day)::date),r.day) h
  ), periods as (
    select p.period, jsonb_build_object('total', coalesce(sum(d.total),0),
             'delivered', coalesce(sum(d.delivered),0), 'pendentes', coalesce(sum(d.pendentes),0),
             'sla', round(sum(d.sla*d.total)/nullif(sum(d.total),0),1), 'days', count(d.date)) as stats
      from reference r
      cross join lateral (values ('week',r.day - 6), ('month',date_trunc('month',r.day)::date)) p(period, starts)
      left join daily d on d.date >= p.starts group by p.period
  ), bands as (
    select coalesce(max((s.value->>'target')::numeric),95) as target,
           coalesce(max((s.value->>'warn')::numeric),92) as warn
    from app.settings s where s.key = 'sla_bands' and s.base_id is null
  )
  select jsonb_build_object('first_name',d.first_name,'driver_id',d.test_driver_id,'days',
    coalesce((select jsonb_agg(to_jsonb(h) order by h.date desc) from daily h where h.date >= r.day - 29),'[]'::jsonb),
    'summary',jsonb_build_object('reference_date', r.day, 'server_time', now(),
      'today',(select to_jsonb(t) from daily t where t.date = r.day),
      'week',(select stats from periods where period = 'week'),
      'month',(select stats from periods where period = 'month'),
      'bands',(select to_jsonb(b) from bands b)))
  from selected d cross join reference r;
$$;

CREATE OR REPLACE FUNCTION app.queue_driver_sla_alerts()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with today as (
    select (now() at time zone 'America/Sao_Paulo')::date as day
  ), limits as (
    select coalesce(max((value->>'pendentes_atencao')::int), 10) as attention,
           coalesce(max((value->>'pendentes_critico')::int), 20) as critical
      from app.settings where key = 'alert_limits' and base_id is null
  ), pending as (
    select s.driver_id as id,s.date,sum(s.pending) as total
    from app.driver_operation_sla s join today t on s.date = t.day
    where s.driver_id is not null group by s.driver_id,s.date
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
$function$;

-- Recent updates are cheap; the nightly refresh also picks up history corrections.
select app.refresh_driver_operation_sla((now() at time zone 'America/Sao_Paulo')::date - 34,
                                        (now() at time zone 'America/Sao_Paulo')::date);
select cron.schedule('pllugo-driver-sla','*/10 * * * *',
  $job$select app.refresh_driver_operation_sla((now() at time zone 'America/Sao_Paulo')::date - 2,
    (now() at time zone 'America/Sao_Paulo')::date); select app.queue_driver_sla_alerts()$job$);
select cron.schedule('pllugo-driver-sla-history','23 7 * * *',
  $job$select app.refresh_driver_operation_sla((now() at time zone 'America/Sao_Paulo')::date - 34,
    (now() at time zone 'America/Sao_Paulo')::date)$job$);
