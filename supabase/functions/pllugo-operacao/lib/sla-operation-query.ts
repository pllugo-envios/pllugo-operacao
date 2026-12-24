// Read-only daily route cohorts. A delivery must follow dispatch on the same
// São Paulo calendar day, even when the selected period includes several days.
import {imileRouteCtes} from './imile-scan-query.ts';
export function operationSummarySql(input:any,source:(table:string)=>string,param:(value:any)=>string){
 const date=(value:any)=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Período da operação inválido.');const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)throw Error('Período da operação inválido.');return value};
 if(!input||Object.keys(input).some(key=>!['start','end','driver','observations'].includes(key))||input.observations!==undefined&&typeof input.observations!=='boolean')throw Error('Filtro da operação inválido.');
 const start=date(input.start),end=date(input.end),span=(Date.parse(end)-Date.parse(start))/86400000;
 if(span<0||span>365)throw Error('Selecione até 366 dias para acompanhar a operação.');
 const next=new Date(end+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz';
 const first=param(start)+'::date',last=param(end)+'::date';
 const operations=source('operational_orders'),orders=source('orders'),days=source('sla_days'),events=source('order_events');
 const imileEvents=source('imile_scan_events'),imileCoverage=source('imile_scan_coverage');
 const observations=input.observations===true?`, observations AS MATERIALIZED (
 SELECT o.source,o.unit,(o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date date,max((to_jsonb(o)->>'updated_at')::timestamptz) observed_at FROM ${operations} o WHERE o.source IN ('J&T','Anjun') AND o.ofd_at>=${from} AND o.ofd_at<${until} GROUP BY o.source,o.unit,(o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date
 UNION ALL SELECT 'iMile',c.unit,c.date,max((to_jsonb(c)->>'observed_at')::timestamptz) FROM ${imileCoverage} c WHERE c.kind='routes' AND c.date BETWEEN ${first} AND ${last} GROUP BY c.unit,c.date
 )`:'';
 const ctes=`WITH ${imileRouteCtes(imileEvents,imileCoverage,from,until)}, dispatch_candidates AS (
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
 )${observations}, movements AS (SELECT * FROM routes UNION ALL SELECT * FROM imile UNION ALL SELECT * FROM imile_routes), grouped AS (
  SELECT source,unit,date,driver_name,sum(total)::bigint AS total,sum(delivered)::bigint AS delivered,
   sum(pending)::bigint AS pending,sum(problems)::bigint AS problems,delivery_basis
  FROM movements GROUP BY source,unit,date,driver_name,delivery_basis
 )`;
 if(input.driver!==undefined){
  const d=input.driver;if(span!==0||!d||Object.keys(d).some(k=>!['unit','source','names'].includes(k))||!['maua','maua2','rbp'].includes(d.unit)||!['J&T','iMile','Anjun'].includes(d.source)||!Array.isArray(d.names)||!d.names.length||d.names.length>50||d.names.some((n:any)=>typeof n!=='string'||!n.trim()||n.length>180))throw Error('Motorista inválido.');
  const unit=param(d.unit)+'::text',carrier=param(d.source)+'::text',names=param(JSON.stringify(d.names))+'::text::jsonb';
  return `${ctes}, parcel_rows AS (
   SELECT r.source,r.unit,r.order_key,r.ofd_at,CASE WHEN r.delivered_same_day THEN COALESCE(a.delivered_at,CASE WHEN r.delivered_at>=r.ofd_at AND r.delivered_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') THEN r.delivered_at END,CASE WHEN c.last_delivered_at>=r.ofd_at AND c.last_delivered_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') THEN c.last_delivered_at END) END delivered_at,r.delivered_same_day done,r.occurrence_type FROM route_results r
   LEFT JOIN anjun_signatures a ON r.source='Anjun' AND a.unit=r.unit AND a.order_key=r.order_key AND a.date=r.date
   LEFT JOIN ${orders} c ON c.source=CASE r.source WHEN 'J&T' THEN 'jt' ELSE 'anjun' END AND c.unit=r.unit AND c.order_key=r.order_key
   WHERE r.unit=${unit} AND r.source=${carrier} AND ${names} ? r.driver_name
   UNION ALL SELECT 'iMile',r.unit,r.order_key,r.ofd_at,(SELECT max(e.event_at) FROM ${imileEvents} e WHERE e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='delivered' AND e.event_at>=r.ofd_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')),r.done,NULL::text FROM imile_route_results r WHERE ${carrier}='iMile' AND r.unit=${unit} AND ${names} ? r.driver_name
  ), page AS (SELECT *,order_key tracking_number,CASE WHEN done THEN 'Entregue no dia da rota' ELSE 'Sem entrega no dia da rota' END operational_status FROM parcel_rows ORDER BY order_key LIMIT 1000)
  SELECT jsonb_build_object('start',${first},'end',${last},'basis','same_day_route','total',(SELECT count(*) FROM parcel_rows),'rows',COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY order_key) FROM page p),'[]'::jsonb)) value`;
 }
 return `${ctes} SELECT jsonb_build_object('start',${first},'end',${last},'basis','same_day_route','checkedAt',now(),'rows',
  COALESCE((SELECT jsonb_agg(to_jsonb(g)${input.observations===true?"||jsonb_build_object('observed_at',(SELECT max(o.observed_at) FROM observations o WHERE o.unit=g.unit AND o.source=g.source AND o.date=g.date))":''} ORDER BY g.unit,g.source,g.date,g.driver_name) FROM grouped g),'[]'::jsonb)) AS value`;
}
