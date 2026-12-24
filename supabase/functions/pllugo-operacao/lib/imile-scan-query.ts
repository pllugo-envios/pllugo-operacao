import {territorySql} from './sla-territory.ts';
export function imileReceivedCtes(events:string,coverage:string,from:string,until:string,territory=false){return `imile_receipts AS (
 SELECT e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,min(e.event_at) received_at,${territory?'max(e.sla_destination_city)':'NULL::text'} recipient_city
 FROM ${events} e WHERE e.event_type='received' AND e.event_at>=${from} AND e.event_at<${until}
 GROUP BY e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date
), imile_receipt_results AS (
 SELECT r.*,route.ofd_at,done.delivered_at,${territory?territorySql('r.unit','r.recipient_city'):"'eligible'::text"} classification FROM imile_receipts r
 LEFT JOIN LATERAL(SELECT min(e.event_at) ofd_at FROM ${events} e WHERE e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='ofd' AND e.event_at>=r.received_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')) route ON true
 LEFT JOIN LATERAL(SELECT max(e.event_at) delivered_at FROM ${events} e WHERE e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='delivered' AND e.event_at>=route.ofd_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')) done ON true
), imile_received_groups AS (
 SELECT 'imile'::text source,c.unit,c.date,count(r.order_key) FILTER(WHERE r.classification='eligible')::bigint total,count(r.ofd_at) FILTER(WHERE r.classification='eligible')::bigint routed,count(r.delivered_at) FILTER(WHERE r.classification='eligible')::bigint delivered,
 count(r.order_key)::bigint raw_total,count(r.order_key) FILTER(WHERE r.classification='triage')::bigint triage,count(r.order_key) FILTER(WHERE r.classification='unknown')::bigint unknown
 FROM ${coverage} c LEFT JOIN imile_receipt_results r ON r.unit=c.unit AND r.date=c.date
 WHERE c.kind='received' AND c.date>=(${from} AT TIME ZONE 'America/Sao_Paulo')::date AND c.date<(${until} AT TIME ZONE 'America/Sao_Paulo')::date
 GROUP BY c.unit,c.date
)`;}
export function imileRouteCtes(events:string,coverage:string,from:string,until:string){return `imile_dispatches AS (
 SELECT e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date date,min(e.event_at) ofd_at,
 (array_agg(NULLIF(btrim(e.driver_name),'') ORDER BY (NULLIF(btrim(e.driver_name),'') IS NULL),e.event_at DESC))[1] driver_name
 FROM ${events} e WHERE e.event_type='ofd' AND e.event_at>=${from} AND e.event_at<${until}
 AND EXISTS(SELECT 1 FROM ${coverage} c WHERE c.unit=e.unit AND c.date=(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date AND c.kind='routes')
 GROUP BY e.unit,e.order_key,(e.event_at AT TIME ZONE 'America/Sao_Paulo')::date
), imile_route_results AS (
 SELECT r.*,EXISTS(SELECT 1 FROM ${events} e WHERE e.unit=r.unit AND e.order_key=r.order_key AND e.event_type='delivered' AND e.event_at>=r.ofd_at AND e.event_at<((r.date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')) done FROM imile_dispatches r
), imile_routes AS (
 SELECT 'iMile'::text source,unit,date,COALESCE(driver_name,'Sem motorista identificado') driver_name,count(*)::bigint total,
 count(*) FILTER(WHERE done)::bigint delivered,count(*) FILTER(WHERE NOT done)::bigint pending,0::bigint problems,'same_day_route'::text delivery_basis
 FROM imile_route_results GROUP BY unit,date,COALESCE(driver_name,'Sem motorista identificado')
)`;}
