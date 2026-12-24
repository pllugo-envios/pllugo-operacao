import {imileReceivedCtes} from './imile-scan-query.ts';
import {territorySql} from './sla-territory.ts';
export function receivedSummarySql(input:any,source:(table:string)=>string,param:(value:any)=>string){
 const valid=(v:any)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T12:00Z').toISOString().slice(0,10)!==v)throw Error('Período inválido.');return v;};
 if(!input||Object.keys(input).some(k=>!['start','end','includeImile','includeJt','territory'].includes(k))||['includeImile','includeJt','territory'].some(k=>input[k]!==undefined&&typeof input[k]!=='boolean'))throw Error('Filtro inválido.');
 const start=valid(input.start),end=valid(input.end),span=(Date.parse(end)-Date.parse(start))/86400000;
 if(span<0||span>365)throw Error('Selecione até 366 dias.');
 const next=new Date(end+'T12:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz';
 const first=param(start)+'::date',last=param(end)+'::date',orders=source('orders'),events=source('order_events'),carriers=input.includeJt===true?"('anjun','jt')":"('anjun')";
 return `WITH ${imileReceivedCtes(source('imile_scan_events'),source('imile_scan_coverage'),from,until,input.territory===true)}, receipt_candidates AS (
 SELECT e.source,e.unit,e.order_key,e.event_at received_at FROM ${events} e WHERE e.source IN ${carriers} AND (e.source='anjun' AND e.unit='rbp' OR e.source='jt' AND e.unit IN ('maua','rbp') ${input.includeJt===true?"AND e.source_report='jt_received_scans'":''}) AND e.event_type='received' AND e.event_at>=${from} AND e.event_at<${until}
 UNION ALL SELECT o.source,o.unit,o.order_key,o.first_received_at FROM ${orders} o WHERE o.source IN ${carriers} AND (o.source='anjun' AND o.unit='rbp' OR o.source='jt' AND o.unit IN ('maua','rbp') ${input.includeJt===true?"AND o.last_import_kind='jt_received_scans'":''}) AND o.first_received_at>=${from} AND o.first_received_at<${until}
 ), receipt_days AS (
 SELECT source,unit,order_key,(received_at AT TIME ZONE 'America/Sao_Paulo')::date date,min(received_at) first_received_at FROM receipt_candidates GROUP BY source,unit,order_key,(received_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), received AS MATERIALIZED (
 SELECT r.*,o.last_ofd_at,o.last_delivered_at,${input.territory===true?territorySql('r.unit','o.sla_destination_city'):"'eligible'::text"} classification,${input.territory===true?'o.sla_destination_city':"NULL::text"} recipient_city FROM receipt_days r LEFT JOIN ${orders} o ON o.source=r.source AND o.unit=r.unit AND o.order_key=r.order_key
 ), evidence AS (
 SELECT e.source,e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date date,min(e.event_at) FILTER(WHERE e.event_type='ofd') ofd_at,min(e.event_at) FILTER(WHERE e.event_type='delivered') delivered_at
 FROM ${events} e JOIN received r ON r.source=e.source AND r.unit=e.unit AND r.order_key=e.order_key WHERE e.source IN ${carriers} AND e.event_type IN ('ofd','delivered') AND e.event_at>=${from} AND e.event_at<${until} AND e.event_at>=r.first_received_at AND (e.event_at AT TIME ZONE 'America/Sao_Paulo')::date=r.date GROUP BY e.source,e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), results AS (
 SELECT r.*,COALESCE(e.ofd_at,CASE WHEN (r.last_ofd_at AT TIME ZONE 'America/Sao_Paulo')::date=r.date THEN r.last_ofd_at END) route_at,COALESCE(e.delivered_at,CASE WHEN (r.last_delivered_at AT TIME ZONE 'America/Sao_Paulo')::date=r.date THEN r.last_delivered_at END) done_at FROM received r LEFT JOIN evidence e ON e.source=r.source AND e.unit=r.unit AND e.order_key=r.order_key AND e.date=r.date
 ), territory_rows AS (
 SELECT source,unit,date,order_key,classification,recipient_city FROM results UNION ALL SELECT 'imile',unit,date,order_key,classification,recipient_city FROM imile_receipt_results WHERE ${input.includeImile===true?'true':'false'}
 ), grouped AS (
 SELECT source,unit,date,count(*) FILTER(WHERE classification='eligible')::bigint total,count(*) FILTER(WHERE classification='eligible' AND route_at>=first_received_at)::bigint routed,count(*) FILTER(WHERE classification='eligible' AND done_at>=route_at AND route_at>=first_received_at)::bigint delivered,count(*)::bigint raw_total,count(*) FILTER(WHERE classification='triage')::bigint triage,count(*) FILTER(WHERE classification='unknown')::bigint unknown FROM results GROUP BY source,unit,date
 UNION ALL SELECT source,unit,date,total,routed,delivered,raw_total,triage,unknown FROM imile_received_groups WHERE ${input.includeImile===true?'true':'false'}
 ) SELECT jsonb_build_object('start',${first},'end',${last},'basis','same_day_received','territoryApplied',${input.territory===true?'true':'false'},'checkedAt',now(),'rows',
 COALESCE((SELECT jsonb_agg(jsonb_build_object('source',g.source,'unit',g.unit,'date',g.date,'total',g.total,'routed',g.routed,'delivered',g.delivered,'pending',g.total-g.delivered,'raw_total',g.raw_total,'triage',g.triage,'unknown',g.unknown,'triage_cities',
 COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.classification,c.city) FROM (SELECT classification,COALESCE(nullif(btrim(recipient_city),''),'Não informado') city,count(*)::int quantity FROM territory_rows t WHERE t.source=g.source AND t.unit=g.unit AND t.date=g.date AND t.classification<>'eligible' GROUP BY classification,COALESCE(nullif(btrim(recipient_city),''),'Não informado')) c),'[]'::jsonb)) ORDER BY g.date,g.unit,g.source) FROM grouped g),'[]'::jsonb)) value`;
}
