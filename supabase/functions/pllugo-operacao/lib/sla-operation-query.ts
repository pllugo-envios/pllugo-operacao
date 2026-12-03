// Read-only movement totals. Receipt dates and the SLA Geral aggregates are not changed.
export function operationSummarySql(input:any,source:(table:string)=>string,param:(value:any)=>string){
 const date=(value:any)=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Período da operação inválido.');const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)throw Error('Período da operação inválido.');return value};
 if(!input||Object.keys(input).some(key=>!['start','end'].includes(key)))throw Error('Filtro da operação inválido.');
 const start=date(input.start),end=date(input.end),span=(Date.parse(end)-Date.parse(start))/86400000;
 if(span<0||span>365)throw Error('Selecione até 366 dias para acompanhar a operação.');
 const next=new Date(end+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);
 const from=param(start+'T00:00:00-03:00')+'::timestamptz',until=param(next.toISOString().slice(0,10)+'T00:00:00-03:00')+'::timestamptz';
 const first=param(start)+'::date',last=param(end)+'::date';
 const operations=source('operational_orders'),orders=source('orders'),days=source('sla_days');
 return `WITH dispatches AS (
  SELECT DISTINCT ON (o.source,o.unit,(o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date,o.order_key)
   o.source,o.unit,o.order_key,o.ofd_at,o.occurrence_type,
   (o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,
   COALESCE(NULLIF(btrim(o.driver_name),''),'Sem motorista identificado') AS driver_name
  FROM ${operations} o
  WHERE o.source IN ('J&T','Anjun') AND o.unit IN ('maua','maua2','rbp') AND NULLIF(btrim(o.driver_name),'') IS NOT NULL AND o.ofd_at>=${from} AND o.ofd_at<${until}
  ORDER BY o.source,o.unit,(o.ofd_at AT TIME ZONE 'America/Sao_Paulo')::date,o.order_key,o.ofd_at DESC,o.operational_date DESC
 ), routes AS (
  SELECT d.source,d.unit,d.date,d.driver_name,count(*)::bigint AS total,0::bigint AS delivered,
   count(*) FILTER(WHERE c.last_delivered_at IS NULL OR c.last_delivered_at<d.ofd_at OR c.last_delivered_at>=${until})::bigint AS pending,
   count(*) FILTER(WHERE NULLIF(btrim(d.occurrence_type),'') IS NOT NULL AND (c.last_delivered_at IS NULL OR c.last_delivered_at<d.ofd_at OR c.last_delivered_at>=${until}))::bigint AS problems,
   'actual_delivery_day'::text AS delivery_basis
  FROM dispatches d LEFT JOIN ${orders} c ON c.source=CASE d.source WHEN 'J&T' THEN 'jt' ELSE 'anjun' END AND c.unit=d.unit AND c.order_key=d.order_key
  GROUP BY d.source,d.unit,d.date,d.driver_name
 ), deliveries AS (
  SELECT CASE o.source WHEN 'jt' THEN 'J&T' ELSE 'Anjun' END AS source,o.unit,
   (o.last_delivered_at AT TIME ZONE 'America/Sao_Paulo')::date AS date,
   COALESCE(NULLIF(btrim(o.last_driver_name),''),'Sem motorista identificado') AS driver_name,
   0::bigint AS total,count(*)::bigint AS delivered,0::bigint AS pending,0::bigint AS problems,'actual_delivery_day'::text AS delivery_basis
  FROM ${orders} o WHERE o.source IN ('jt','anjun') AND o.unit IN ('maua','maua2','rbp') AND o.last_delivered_at>=${from} AND o.last_delivered_at<${until}
  GROUP BY o.source,o.unit,(o.last_delivered_at AT TIME ZONE 'America/Sao_Paulo')::date,o.last_driver_name
 ), imile AS (
  SELECT 'iMile'::text AS source,u.key AS unit,s.date,
   COALESCE(NULLIF(btrim(d->>'name'),''),'Sem motorista identificado') AS driver_name,
   COALESCE((d->>'total')::bigint,0) AS total,COALESCE((d->>'delivered')::bigint,0) AS delivered,
   COALESCE((d->>'pendentes')::bigint,0) AS pending,COALESCE((d->>'problems')::bigint,0) AS problems,'reported_route_day'::text AS delivery_basis
  FROM ${days} s CROSS JOIN LATERAL jsonb_each(COALESCE(s.by_unit,'{}'::jsonb)) u
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.value->'drivers','[]'::jsonb)) d
  WHERE s.source='imile' AND s.date BETWEEN ${first} AND ${last} AND u.key IN ('maua','maua2','rbp')
 ), movements AS (SELECT * FROM routes UNION ALL SELECT * FROM deliveries UNION ALL SELECT * FROM imile), grouped AS (
  SELECT source,unit,date,driver_name,sum(total)::bigint AS total,sum(delivered)::bigint AS delivered,
   sum(pending)::bigint AS pending,sum(problems)::bigint AS problems,delivery_basis
  FROM movements GROUP BY source,unit,date,driver_name,delivery_basis
 ) SELECT jsonb_build_object('start',${first},'end',${last},'checkedAt',now(),'rows',
  COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.unit,g.source,g.date,g.driver_name) FROM grouped g),'[]'::jsonb)) AS value`;
}
