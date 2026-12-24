// Receipt cohorts include unassigned parcels and retain the original daily cutoff.
import {imileReceivedCtes} from './imile-scan-query.ts';
export function receivedSummarySql(input:any,source:(table:string)=>string,param:(value:any)=>string){
 const valid=(value:any)=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Período inválido.');const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)throw Error('Período inválido.');return value;};
 if(!input||Object.keys(input).some(key=>!['start','end','includeImile'].includes(key))||input.includeImile!==undefined&&typeof input.includeImile!=='boolean')throw Error('Filtro inválido.');
 const start=valid(input.start),end=valid(input.end),span=(Date.parse(end)-Date.parse(start))/86400000;
 if(span<0||span>365)throw Error('Selecione até 366 dias.');
 const next=new Date(end+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz';
 const first=param(start)+'::date',last=param(end)+'::date',orders=source('orders'),events=source('order_events');
 return `WITH ${imileReceivedCtes(source('imile_scan_events'),source('imile_scan_coverage'),from,until)}, receipt_candidates AS (
  SELECT e.unit,e.order_key,e.event_at AS received_at FROM ${events} e
  WHERE e.source='anjun' AND e.unit='rbp' AND e.event_type='received' AND e.event_at>=${from} AND e.event_at<${until}
  UNION ALL
  SELECT o.unit,o.order_key,o.first_received_at FROM ${orders} o
  WHERE o.source='anjun' AND o.unit='rbp' AND o.first_received_at>=${from} AND o.first_received_at<${until}
 ), receipt_days AS (
  SELECT unit,order_key,(received_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,min(received_at) AS first_received_at
  FROM receipt_candidates GROUP BY unit,order_key,(received_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), received AS MATERIALIZED (
  SELECT r.*,o.last_ofd_at,o.last_delivered_at FROM receipt_days r
  LEFT JOIN ${orders} o ON o.source='anjun' AND o.unit=r.unit AND o.order_key=r.order_key
 ), evidence AS (
  SELECT e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,
   min(e.event_at) FILTER(WHERE e.event_type='ofd') AS ofd_at,
   min(e.event_at) FILTER(WHERE e.event_type='delivered') AS delivered_at
  FROM ${events} e JOIN received r ON r.unit=e.unit AND r.order_key=e.order_key
  WHERE e.source='anjun' AND e.event_type IN ('ofd','delivered') AND e.event_at>=${from} AND e.event_at<${until} AND e.event_at>=r.first_received_at AND (e.event_at AT TIME ZONE 'America/Sao_Paulo')::date=r.date
  GROUP BY e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), results AS (
  SELECT r.*,COALESCE(e.ofd_at,CASE WHEN (r.last_ofd_at AT TIME ZONE 'America/Sao_Paulo')::date=r.date THEN r.last_ofd_at END) AS route_at,
   COALESCE(e.delivered_at,CASE WHEN (r.last_delivered_at AT TIME ZONE 'America/Sao_Paulo')::date=r.date THEN r.last_delivered_at END) AS done_at
  FROM received r LEFT JOIN evidence e ON e.unit=r.unit AND e.order_key=r.order_key AND e.date=r.date
 ), grouped AS (
  SELECT 'anjun'::text AS source,unit,date,count(*)::bigint AS total,
   count(*) FILTER(WHERE route_at>=first_received_at)::bigint AS routed,
   count(*) FILTER(WHERE done_at>=first_received_at)::bigint AS delivered
  FROM results GROUP BY unit,date
  UNION ALL SELECT source,unit,date,total,routed,delivered FROM imile_received_groups WHERE ${input.includeImile===true?'true':'false'}
 ) SELECT jsonb_build_object('start',${first},'end',${last},'basis','same_day_received','checkedAt',now(),'rows',
  COALESCE((SELECT jsonb_agg(jsonb_build_object('source',source,'unit',unit,'date',date,'total',total,'routed',routed,'delivered',delivered,'pending',total-delivered) ORDER BY date,unit) FROM grouped),'[]'::jsonb)) AS value`;
}
