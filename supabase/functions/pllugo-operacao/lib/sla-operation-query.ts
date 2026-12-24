// Read-only daily route cohorts. A delivery must follow dispatch on the same
// São Paulo calendar day, even when the selected period includes several days.
import {imileRouteCtes} from './imile-scan-query.ts';
export function operationSummarySql(input:any,source:(table:string)=>string,param:(value:any)=>string){
 const date=(value:any)=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Período da operação inválido.');const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)throw Error('Período da operação inválido.');return value};
 if(!input||Object.keys(input).some(key=>!['start','end'].includes(key)))throw Error('Filtro da operação inválido.');
 const start=date(input.start),end=date(input.end),span=(Date.parse(end)-Date.parse(start))/86400000;
 if(span<0||span>365)throw Error('Selecione até 366 dias para acompanhar a operação.');
 const next=new Date(end+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz';
 const first=param(start)+'::date',last=param(end)+'::date';
 const operations=source('operational_orders'),orders=source('orders'),days=source('sla_days'),events=source('order_events');
 const imileEvents=source('imile_scan_events'),imileCoverage=source('imile_scan_coverage');
 return `WITH ${imileRouteCtes(imileEvents,imileCoverage,from,until)}, dispatch_candidates AS (
  SELECT
   o.source,o.unit,o.order_key,o.ofd_at,o.delivered_at,o.occurrence_type,
   (o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,
   o.driver_name,o.operational_date,0 AS evidence_rank
  FROM ${operations} o
  WHERE o.source IN ('J&T','Anjun') AND o.unit IN ('maua','maua2','rbp') AND (o.source='Anjun' OR NULLIF(btrim(o.driver_name),'') IS NOT NULL) AND o.ofd_at>=${from} AND o.ofd_at<${until}
  UNION ALL
  SELECT 'Anjun',e.unit,e.order_key,e.event_at,NULL::timestamptz,NULL::text,
   (e.event_at AT TIME ZONE 'America/Sao_Paulo')::date,e.driver_name,NULL::date,1
  FROM ${events} e
  WHERE e.source='anjun' AND e.event_type='ofd' AND e.unit IN ('maua','maua2','rbp') AND e.event_at>=${from} AND e.event_at<${until}
 ), dispatches AS (
  SELECT DISTINCT ON (source,unit,date,order_key) * FROM dispatch_candidates
  ORDER BY source,unit,date,order_key,ofd_at DESC,(NULLIF(btrim(driver_name),'') IS NULL),evidence_rank,operational_date DESC
 ), anjun_signatures AS (
  SELECT unit,order_key,(event_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,max(event_at) AS delivered_at
  FROM ${events} WHERE source='anjun' AND event_type='delivered' AND unit IN ('maua','maua2','rbp') AND event_at>=${from} AND event_at<${until}
  GROUP BY unit,order_key,(event_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), route_results AS (
  SELECT d.*,((d.delivered_at>=d.ofd_at AND d.delivered_at<((d.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR (c.last_delivered_at>=d.ofd_at AND c.last_delivered_at<((d.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR a.delivered_at>=d.ofd_at) IS TRUE AS delivered_same_day
  FROM dispatches d LEFT JOIN ${orders} c ON c.source=CASE d.source WHEN 'J&T' THEN 'jt' ELSE 'anjun' END AND c.unit=d.unit AND c.order_key=d.order_key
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
  FROM ${days} s CROSS JOIN LATERAL jsonb_each(COALESCE(s.by_unit,'{}'::jsonb)) u
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.value->'drivers','[]'::jsonb)) d
  WHERE s.source='imile' AND s.date BETWEEN ${first} AND ${last} AND u.key IN ('maua','maua2','rbp')
  AND NOT EXISTS(SELECT 1 FROM ${imileCoverage} c WHERE c.unit=u.key AND c.date=s.date AND c.kind='routes')
 ), movements AS (SELECT * FROM routes UNION ALL SELECT * FROM imile UNION ALL SELECT * FROM imile_routes), grouped AS (
  SELECT source,unit,date,driver_name,sum(total)::bigint AS total,sum(delivered)::bigint AS delivered,
   sum(pending)::bigint AS pending,sum(problems)::bigint AS problems,delivery_basis
  FROM movements GROUP BY source,unit,date,driver_name,delivery_basis
 ) SELECT jsonb_build_object('start',${first},'end',${last},'basis','same_day_route','checkedAt',now(),'rows',
  COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.unit,g.source,g.date,g.driver_name) FROM grouped g),'[]'::jsonb)) AS value`;
}
