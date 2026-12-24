import {STOCK_RECEIPT_BASELINES} from './sla-general-query.ts';
import {territorySql} from './sla-territory.ts';

// Current inventory is proved by new receipt scans, never by legacy order status.
export function inventoryQuerySql(input:any,source:(name:string)=>string,param:(v:any)=>string){
 if(!input||Object.keys(input).some(k=>!['start','end','unit','carrier','offset','limit'].includes(k)))throw Error('Filtro inválido.');
 for(const v of [input.start,input.end])if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T12:00Z').toISOString().slice(0,10)!==v)throw Error('Data inválida.');
 const span=(Date.parse(input.end)-Date.parse(input.start))/86400000,unit=input.unit||'all',carrier=input.carrier||'all',offset=input.offset??0,limit=input.limit??5000;
 if(span<0||span>365||!['all','maua','maua2','rbp'].includes(unit)||!['all','jt','imile','anjun'].includes(carrier)||!Number.isSafeInteger(offset)||offset<0||offset>500000||!Number.isSafeInteger(limit)||limit<1||limit>5000)throw Error('Filtro inválido.');
 const next=new Date(input.end+'T12:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(input.start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz',last=param(input.end)+'::date',asOf=`LEAST(now(),${until})`;
 const events=source('order_events'),orders=source('orders'),imile=source('imile_scan_events');
 const baseline=(c:keyof typeof STOCK_RECEIPT_BASELINES)=>param(STOCK_RECEIPT_BASELINES[c]+'T00:00:00-03:00')+'::timestamptz';
 const filter=(a:string)=>`${unit==='all'?'true':a+'.unit='+param(unit)} AND ${carrier==='all'?'true':a+'.source='+param(carrier)}`;
 return `WITH receipt_input AS (
 SELECT e.source,e.unit,e.order_key,e.event_at FROM ${events} e WHERE e.event_type='received' AND e.event_at<${until} AND (e.source='jt' AND e.unit IN ('maua','rbp') AND e.source_report='jt_received_scans' AND e.event_at>=${baseline('jt')} OR e.source='anjun' AND e.unit='rbp' AND e.source_report='anjun_received_cohort' AND e.event_at>=${baseline('anjun')}) AND ${filter('e')}
 UNION ALL SELECT 'imile',i.unit,i.order_key,i.event_at FROM ${imile} i WHERE i.event_type='received' AND i.event_at>=${baseline('imile')} AND i.event_at<${until} ${unit==='all'?'':'AND i.unit='+param(unit)} ${carrier==='all'||carrier==='imile'?'':'AND false'}
 ), receipt_days AS (
 SELECT source,unit,order_key,(event_at AT TIME ZONE 'America/Sao_Paulo')::date date,min(event_at) received_at,max(event_at) last_received_at FROM receipt_input GROUP BY source,unit,order_key,(event_at AT TIME ZONE 'America/Sao_Paulo')::date
 ), keys AS (SELECT source,unit,order_key,min(received_at) first_at,max(last_received_at) last_at FROM receipt_days GROUP BY source,unit,order_key), evidence AS (
 SELECT DISTINCT e.source,e.unit,e.order_key,e.event_at,e.event_type,NULLIF(to_jsonb(e)->>'driver_name','') driver_name,NULLIF(to_jsonb(e)->>'problem_reason','') problem_reason FROM ${events} e JOIN keys k ON k.source=e.source AND k.unit=e.unit AND k.order_key=e.order_key WHERE e.event_at>=k.first_at AND e.event_at<${until} AND e.event_type IN ('received','ofd','delivered','problem')
 UNION SELECT 'imile',e.unit,e.order_key,e.event_at,e.event_type,NULLIF(e.driver_name,''),NULLIF(to_jsonb(e)->>'problem_reason','') FROM ${imile} e JOIN keys k ON k.source='imile' AND k.unit=e.unit AND k.order_key=e.order_key WHERE e.event_at>=k.first_at AND e.event_at<${until}
 UNION SELECT o.source,o.unit,o.order_key,v.event_at,v.event_type,o.last_driver_name,NULL::text FROM ${orders} o JOIN keys k ON k.source=o.source AND k.unit=o.unit AND k.order_key=o.order_key CROSS JOIN LATERAL (VALUES(o.last_ofd_at,'ofd'),(o.last_delivered_at,'delivered')) v(event_at,event_type) WHERE v.event_at>=k.first_at AND v.event_at<${until}
 ), facts AS (
 SELECT k.source,k.unit,k.order_key,k.first_at,k.last_at,max(e.event_at) last_event_at,max(e.event_at) FILTER(WHERE e.event_type='ofd') last_ofd_at,max(e.event_at) FILTER(WHERE e.event_type='delivered') last_delivered_at,
 (array_agg(e.driver_name ORDER BY e.event_at DESC) FILTER(WHERE e.driver_name IS NOT NULL))[1] last_driver_name,(array_agg(e.problem_reason ORDER BY e.event_at DESC) FILTER(WHERE e.problem_reason IS NOT NULL))[1] last_problem_reason,
 count(DISTINCT (e.event_at AT TIME ZONE 'America/Sao_Paulo')::date) FILTER(WHERE e.event_type='ofd')::integer attempt_count,COALESCE(array_agg(DISTINCT e.driver_name) FILTER(WHERE e.driver_name IS NOT NULL),'{}') driver_names
 FROM keys k LEFT JOIN evidence e ON e.source=k.source AND e.unit=k.unit AND e.order_key=k.order_key GROUP BY k.source,k.unit,k.order_key,k.first_at,k.last_at
 ), daily_routes AS (
 SELECT r.source,r.unit,r.order_key,r.date,r.received_at,min(e.event_at) ofd_at FROM receipt_days r LEFT JOIN evidence e ON e.source=r.source AND e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='ofd' AND e.event_at>=r.received_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') WHERE r.received_at>=${from} GROUP BY r.source,r.unit,r.order_key,r.date,r.received_at
 ), daily AS (
 SELECT r.source,r.unit,r.order_key,r.date,r.received_at,r.ofd_at,max(e.event_at) delivered_at FROM daily_routes r LEFT JOIN evidence e ON e.source=r.source AND e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='delivered' AND e.event_at>=r.ofd_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') GROUP BY r.source,r.unit,r.order_key,r.date,r.received_at,r.ofd_at
 ), daily_json AS (
 SELECT source,unit,order_key,jsonb_agg(jsonb_build_object('date',date,'received_at',received_at,'ofd_at',ofd_at,'delivered_at',delivered_at) ORDER BY date) receipt_days FROM daily GROUP BY source,unit,order_key
 ), located AS (
 SELECT f.*,COALESCE(o.sla_destination_city,(SELECT i.sla_destination_city FROM ${imile} i WHERE f.source='imile' AND i.unit=f.unit AND i.order_key=f.order_key AND i.event_at<${until} AND NULLIF(i.sla_destination_city,'') IS NOT NULL ORDER BY i.event_at DESC LIMIT 1)) recipient_city
 FROM facts f LEFT JOIN ${orders} o ON o.source=f.source AND o.unit=f.unit AND o.order_key=f.order_key
 ), classified AS (
 SELECT f.source,f.unit,f.order_key,f.first_at first_received_at,f.last_at last_received_at,f.last_event_at,f.last_ofd_at,f.last_delivered_at,f.last_driver_name,f.last_problem_reason,f.attempt_count,f.driver_names,f.recipient_city,
 ${territorySql('f.unit','f.recipient_city')} classification,(${last}-(f.first_at AT TIME ZONE 'America/Sao_Paulo')::date)::integer age_days,GREATEST(0,extract(epoch FROM (${asOf}-f.first_at))/3600) hours_since_received,GREATEST(0,extract(epoch FROM (${asOf}-f.last_event_at))/3600) hours_without_movement,
 CASE WHEN f.last_delivered_at>=f.last_at THEN 'delivered' WHEN f.last_ofd_at>=f.last_at THEN 'in_route' WHEN f.last_problem_reason IS NOT NULL THEN 'problem' ELSE 'received' END current_status,
 COALESCE(d.receipt_days,'[]'::jsonb) receipt_days
 FROM located f LEFT JOIN daily_json d ON d.source=f.source AND d.unit=f.unit AND d.order_key=f.order_key
 ), active AS (
 SELECT * FROM classified WHERE jsonb_array_length(receipt_days)>0 OR classification<>'triage' AND current_status<>'delivered' AND (last_ofd_at IS NULL OR last_ofd_at<last_received_at)
 ), revision AS (SELECT md5(COALESCE(string_agg((to_jsonb(c)-'hours_since_received'-'hours_without_movement')::text,'' ORDER BY source,unit,order_key),'')) version FROM active c), page AS (SELECT * FROM active ORDER BY source,unit,order_key LIMIT ${param(limit)}::integer OFFSET ${param(offset)}::integer)
 SELECT jsonb_build_object('start',${param(input.start)}::text,'end',${param(input.end)}::text,'basis','verified_inventory_v2','receiptBaselines',${param(JSON.stringify(STOCK_RECEIPT_BASELINES))}::text::jsonb,'revision',(SELECT version FROM revision),'total',(SELECT count(*) FROM active),'checkedAt',now(),'rows',COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY source,unit,order_key) FROM page p),'[]'::jsonb)) value`;
}
