import {territorySql} from './sla-territory.ts';

// New receipt-based inventory starts with the verified reports introduced in
// December. Legacy snapshots/receipt backfills remain available historically,
// but do not prove that an old parcel is physically held in the new inventory.
export const STOCK_RECEIPT_BASELINES={anjun:'2026-12-22',jt:'2026-12-23',imile:'2026-12-23'};

// Tracking is always one exact parcel in one carrier and authorized unit.
// Return only operational event fields; private report metadata stays out.
export function generalTrackingSql(input:any,source:(table:string)=>string,param:(value:any)=>string){
 if(!input||Object.keys(input).some(k=>!['source','unit','orderKey'].includes(k))||!['jt','anjun','imile'].includes(input.source)||!['maua','maua2','rbp'].includes(input.unit)||typeof input.orderKey!=='string'||!input.orderKey.trim()||input.orderKey.length>180||input.orderKey.includes('\0'))throw Error('Pedido inválido.');
 const carrier=param(input.source)+'::text',unit=param(input.unit)+'::text',key=param(input.orderKey)+'::text';
 const table=source(input.source==='imile'?'imile_scan_events':'order_events');
 return `WITH events AS (SELECT DISTINCT e.event_at,e.event_type,to_jsonb(e)->>'driver_name' driver_name,to_jsonb(e)->>'location' location,to_jsonb(e)->>'problem_reason' problem_reason FROM ${table} e WHERE e.unit=${unit} AND e.order_key=${key} ${input.source==='imile'?'':'AND e.source='+carrier} AND e.event_at IS NOT NULL), page AS (SELECT * FROM events ORDER BY event_at,event_type,driver_name,location,problem_reason LIMIT 500)
 SELECT jsonb_build_object('source',${carrier},'unit',${unit},'order_key',${key},'total',(SELECT count(*) FROM events),'events',COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY event_at,event_type,driver_name,location,problem_reason) FROM page p),'[]'::jsonb)) value`;
}

export function generalQuerySql(input:any,source:(table:string)=>string,param:(value:any)=>string,privateDetails=false){
 const date=(v:any)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T12:00Z').toISOString().slice(0,10)!==v)throw Error('Data inválida.');return v;};
 if(!input||Object.keys(input).some(k=>!['start','end','kind','unit','carrier','search','offset','limit'].includes(k)))throw Error('Filtro inválido.');
 const start=date(input.start),end=date(input.end),span=(Date.parse(end)-Date.parse(start))/86400000;
 if(span<0||span>365)throw Error('Selecione até 366 dias.');
 const kind=input.kind||'summary',unit=input.unit||'all',carrier=input.carrier||'all',search=input.search||'',offset=input.offset??0,limit=input.limit??50;
 if(!['summary','triage','backlog','retidos3','retidos6'].includes(kind)||!['all','maua','maua2','rbp'].includes(unit)||!['all','jt','imile','anjun'].includes(carrier)||typeof search!=='string'||search.length>120||!Number.isSafeInteger(offset)||offset<0||offset>500000||!Number.isSafeInteger(limit)||limit<1||limit>500)throw Error('Filtro inválido.');
 const next=new Date(end+'T12:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz',last=param(end)+'::date';
 const orders=source('orders'),events=source('order_events'),imile=source('imile_scan_events');
 const filter=(alias:string)=>`${unit==='all'?'true':alias+'.unit='+param(unit)} AND ${carrier==='all'?'true':alias+'.source='+param(carrier)}`;
 let ctes:string;
 if(kind==='triage'){
  ctes=`receipt_input AS (
   SELECT e.source,e.unit,e.order_key,e.event_at received_at FROM ${events} e WHERE e.event_type='received' AND e.event_at>=${from} AND e.event_at<${until} AND (e.source='anjun' AND e.unit='rbp' OR e.source='jt' AND e.unit IN ('maua','rbp') AND e.source_report='jt_received_scans')
   UNION ALL SELECT o.source,o.unit,o.order_key,o.first_received_at FROM ${orders} o WHERE o.first_received_at>=${from} AND o.first_received_at<${until} AND (o.source='anjun' AND o.unit='rbp' OR o.source='jt' AND o.unit IN ('maua','rbp') AND o.last_import_kind='jt_received_scans')
  ), receipt_days AS (
   SELECT source,unit,order_key,(received_at AT TIME ZONE 'America/Sao_Paulo')::date date,min(received_at) received_at FROM receipt_input GROUP BY source,unit,order_key,(received_at AT TIME ZONE 'America/Sao_Paulo')::date
  ), imile_status AS (SELECT unit,order_key,max(event_at) FILTER(WHERE event_type='ofd') route_at,max(event_at) FILTER(WHERE event_type='delivered') delivered_at,(array_agg(NULLIF(driver_name,'') ORDER BY event_at DESC) FILTER(WHERE NULLIF(driver_name,'') IS NOT NULL))[1] driver_name FROM ${imile} WHERE event_at<${until} GROUP BY unit,order_key), raw_rows AS (
   SELECT r.source,r.unit,r.order_key,r.date,r.received_at,r.received_at last_received_at,o.last_ofd_at route_at,o.last_delivered_at delivered_at,o.last_driver_name driver_name,o.sla_destination_city recipient_city,o.current_status status FROM receipt_days r LEFT JOIN ${orders} o ON o.source=r.source AND o.unit=r.unit AND o.order_key=r.order_key
   UNION ALL SELECT 'imile',e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date,min(e.event_at),max(e.event_at),s.route_at,s.delivered_at,s.driver_name,max(e.sla_destination_city),CASE WHEN s.delivered_at IS NOT NULL THEN 'delivered' WHEN s.route_at IS NOT NULL THEN 'in_route' ELSE 'received' END FROM ${imile} e LEFT JOIN imile_status s ON s.unit=e.unit AND s.order_key=e.order_key WHERE e.event_type='received' AND e.event_at>=${from} AND e.event_at<${until} GROUP BY e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date,s.route_at,s.delivered_at,s.driver_name
  ), classified AS (SELECT r.*,${territorySql('r.unit','r.recipient_city')} classification,(${last}-r.date)::integer age_days FROM raw_rows r WHERE ${filter('r')}), matched AS (SELECT * FROM classified WHERE classification='triage')`;
 }else{
  const anjunBaseline=param(STOCK_RECEIPT_BASELINES.anjun+'T00:00:00-03:00')+'::timestamptz',jtBaseline=param(STOCK_RECEIPT_BASELINES.jt+'T00:00:00-03:00')+'::timestamptz',imileBaseline=param(STOCK_RECEIPT_BASELINES.imile+'T00:00:00-03:00')+'::timestamptz';
  ctes=`last_receipts AS (
   SELECT source,unit,order_key,min(event_at) first_at,max(event_at) last_at FROM ${events} WHERE event_type='received' AND event_at<${until} AND (source='jt' AND unit IN ('maua','rbp') AND source_report='jt_received_scans' AND event_at>=${jtBaseline} OR source='anjun' AND unit='rbp' AND source_report='anjun_received_cohort' AND event_at>=${anjunBaseline}) GROUP BY source,unit,order_key
  ), raw_stock AS (
   SELECT r.source,r.unit,r.order_key,r.first_at received_at,r.last_at last_received_at,o.last_driver_name driver_name,o.sla_destination_city recipient_city,o.current_status status,
   CASE WHEN o.last_ofd_at<${until} THEN o.last_ofd_at ELSE (SELECT max(e.event_at) FROM ${events} e WHERE e.source=r.source AND e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='ofd' AND e.event_at<${until}) END route_at,
   CASE WHEN o.last_delivered_at<${until} THEN o.last_delivered_at ELSE (SELECT max(e.event_at) FROM ${events} e WHERE e.source=r.source AND e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='delivered' AND e.event_at<${until}) END delivered_at
   FROM last_receipts r LEFT JOIN ${orders} o ON r.source=o.source AND r.unit=o.unit AND r.order_key=o.order_key
   WHERE (o.last_delivered_at IS NULL OR o.last_delivered_at>=${until} OR o.last_delivered_at<r.last_at)
   UNION ALL SELECT 'imile',unit,order_key,min(event_at) FILTER(WHERE event_type='received'),max(event_at) FILTER(WHERE event_type='received'),(array_agg(NULLIF(driver_name,'') ORDER BY event_at DESC) FILTER(WHERE NULLIF(driver_name,'') IS NOT NULL))[1],max(sla_destination_city),CASE WHEN max(event_at) FILTER(WHERE event_type='delivered') IS NOT NULL THEN 'delivered' WHEN max(event_at) FILTER(WHERE event_type='ofd') IS NOT NULL THEN 'in_route' ELSE 'received' END,max(event_at) FILTER(WHERE event_type='ofd'),max(event_at) FILTER(WHERE event_type='delivered') FROM ${imile} WHERE event_at>=${imileBaseline} AND event_at<${until} GROUP BY unit,order_key HAVING count(*) FILTER(WHERE event_type='received')>0
  ), classified AS (
   SELECT r.*,(r.received_at AT TIME ZONE 'America/Sao_Paulo')::date date,${territorySql('r.unit','r.recipient_city')} classification,(${last}-(r.received_at AT TIME ZONE 'America/Sao_Paulo')::date)::integer age_days,
    r.last_received_at>=${from} received_in_window FROM raw_stock r WHERE ${filter('r')}
  ), held AS (SELECT * FROM classified WHERE (delivered_at IS NULL OR delivered_at<last_received_at) AND (route_at IS NULL OR route_at<last_received_at)), matched AS (
   SELECT * FROM held WHERE classification<>'triage' ${kind==='backlog'?'AND received_in_window':kind==='retidos3'?'AND age_days>3':kind==='retidos6'?'AND age_days>6':''}
  )`;
 }
 if(kind==='summary')return `WITH ${ctes} SELECT jsonb_build_object('start',${param(start)}::text,'end',${param(end)}::text,'checkedAt',now(),'basis','verified_receipts_v2','receiptBaselines',${param(JSON.stringify(STOCK_RECEIPT_BASELINES))}::text::jsonb,'rows',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY unit,source) FROM (SELECT source,unit,count(*) FILTER(WHERE classification<>'triage' AND received_in_window)::bigint backlog,count(*) FILTER(WHERE classification<>'triage' AND age_days>3)::bigint retained3,count(*) FILTER(WHERE classification<>'triage' AND age_days>6)::bigint retained6,count(*) FILTER(WHERE classification='unknown')::bigint unclassified,min(date) oldest_received FROM held GROUP BY source,unit) g),'[]'::jsonb)) value`;
 const searchWhere=search?`WHERE position(lower(${param(search)}) in lower(m.order_key||' '||COALESCE(m.recipient_city,'')||' '||COALESCE(m.driver_name,'')))>0`:'';
 const details=privateDetails?`CASE WHEN p.source='imile' THEN COALESCE((SELECT d.details||jsonb_build_object('source_filename',d.source_filename,'observed_at',d.observed_at) FROM public.imile_shipment_details d WHERE d.unit=p.unit AND d.order_key=p.order_key),'{}'::jsonb)
  WHEN p.source='anjun' THEN COALESCE((SELECT d.details||jsonb_build_object('source_filename',d.source_filename,'observed_at',d.observed_at) FROM public.shipment_details d WHERE d.source=p.source AND d.unit=p.unit AND d.order_key=p.order_key),'{}'::jsonb)
  ELSE COALESCE((SELECT e.metadata||jsonb_build_object('source_filename',e.metadata->>'filename','scan_station',e.location) FROM ${events} e WHERE e.source=p.source AND e.unit=p.unit AND e.order_key=p.order_key AND e.event_type='received' AND e.source_report='jt_received_scans' AND (e.event_at AT TIME ZONE 'America/Sao_Paulo')::date=p.date ORDER BY e.event_at DESC LIMIT 1),'{}'::jsonb) END`:`'{}'::jsonb`;
 return `WITH ${ctes}, filtered AS (SELECT * FROM matched m ${searchWhere}), page AS (SELECT * FROM filtered ORDER BY date,source,unit,order_key LIMIT ${param(limit)}::integer OFFSET ${param(offset)}::integer), detailed AS (SELECT p.*,${details} details FROM page p)
 SELECT jsonb_build_object('start',${param(start)}::text,'end',${param(end)}::text,'kind',${param(kind)}::text,'checkedAt',now(),'privateDetails',${privateDetails},'total',(SELECT count(*) FROM filtered),'offset',${param(offset)}::integer,'limit',${param(limit)}::integer,'rows',COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY date,source,unit,order_key) FROM detailed d),'[]'::jsonb)) value`;
}
