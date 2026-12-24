CREATE TABLE IF NOT EXISTS public.imile_scan_events (
 event_key text PRIMARY KEY, unit text NOT NULL CHECK(unit IN ('maua','maua2','rbp')),
 order_key text NOT NULL CHECK(length(order_key) BETWEEN 1 AND 180), event_type text NOT NULL CHECK(event_type IN ('received','ofd','delivered')),
 event_at timestamptz NOT NULL, driver_key text,driver_name text,station text NOT NULL,station_code text,
 source_filename text NOT NULL,metadata jsonb NOT NULL DEFAULT '{}',import_batch_id uuid REFERENCES public.import_batches(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS imile_scan_events_period ON public.imile_scan_events(event_type,event_at,unit);
CREATE INDEX IF NOT EXISTS imile_scan_events_order ON public.imile_scan_events(unit,order_key,event_type,event_at);
CREATE TABLE IF NOT EXISTS public.imile_scan_coverage (
 unit text NOT NULL CHECK(unit IN ('maua','maua2','rbp')),date date NOT NULL,kind text NOT NULL CHECK(kind IN ('received','routes')),
 raw_rows integer NOT NULL CHECK(raw_rows>=0),unique_orders integer NOT NULL CHECK(unique_orders>=0 AND unique_orders<=raw_rows),
 observed_at timestamptz NOT NULL,source_filename text NOT NULL,import_batch_id uuid REFERENCES public.import_batches(id),PRIMARY KEY(unit,date,kind)
);
CREATE TABLE IF NOT EXISTS public.imile_shipment_details (
 unit text NOT NULL CHECK(unit IN ('maua','maua2','rbp')),order_key text NOT NULL,details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 observed_at timestamptz NOT NULL,source_filename text NOT NULL,import_batch_id uuid REFERENCES public.import_batches(id),PRIMARY KEY(unit,order_key)
);
ALTER TABLE public.imile_scan_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imile_scan_coverage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imile_shipment_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imile_scan_events,public.imile_scan_coverage,public.imile_shipment_details FROM anon,authenticated;
GRANT ALL ON public.imile_scan_events,public.imile_scan_coverage,public.imile_shipment_details TO service_role;
GRANT SELECT ON public.imile_scan_events,public.imile_scan_coverage,public.imile_shipment_details TO authenticated;
CREATE POLICY imile_events_scoped_read ON public.imile_scan_events FOR SELECT TO authenticated USING (
 (SELECT public.is_robot_admin()) OR COALESCE((SELECT auth.jwt())->'app_metadata'->'sla_units','[]'::jsonb) ? unit
);
CREATE POLICY imile_coverage_scoped_read ON public.imile_scan_coverage FOR SELECT TO authenticated USING (
 (SELECT public.is_robot_admin()) OR COALESCE((SELECT auth.jwt())->'app_metadata'->'sla_units','[]'::jsonb) ? unit
);
CREATE POLICY imile_details_admin_read ON public.imile_shipment_details FOR SELECT TO authenticated USING ((SELECT public.is_robot_admin()));
CREATE OR REPLACE FUNCTION public.robot_import_imile_scan(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_catalog SET statement_timeout='45s' AS $$
DECLARE b jsonb;bid uuid;c jsonb;expected integer;actual integer;
BEGIN
 IF payload#>>'{import_batches,source}' <> 'imile' OR jsonb_array_length(COALESCE(payload->'warnings','[]'))<>0 THEN RAISE EXCEPTION 'Relatório iMile inválido';END IF;
 c:=payload->'coverage';expected:=(c->>'unique_orders')::integer;
 IF c->>'kind' NOT IN ('received','routes') OR c->>'unit' NOT IN ('maua','maua2','rbp') OR expected<0 THEN RAISE EXCEPTION 'Escopo iMile inválido';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(payload->'events') e WHERE e->>'unit'<>c->>'unit' OR
  (e->>'event_type' IN ('received','ofd') AND ((e->>'event_at')::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date<>(c->>'date')::date)) THEN RAISE EXCEPTION 'Evento fora da unidade/data';END IF;
 SELECT count(DISTINCT e->>'order_key') INTO actual FROM jsonb_array_elements(payload->'events') e WHERE e->>'event_type'=CASE c->>'kind' WHEN 'received' THEN 'received' ELSE 'ofd' END;
 IF actual<>expected THEN RAISE EXCEPTION 'Total de remessas iMile não confere';END IF;
 b:=public.robot_import_report(jsonb_build_object('import_batches',payload->'import_batches','orders','[]'::jsonb,'order_events','[]'::jsonb,'operational_orders','[]'::jsonb,'sla_days','[]'::jsonb,'sla_drivers','[]'::jsonb,'sla_drivers_sync',false,'warnings','[]'::jsonb));
 bid:=(b->>'batch_id')::uuid;
 INSERT INTO public.imile_scan_events(event_key,unit,order_key,event_type,event_at,driver_key,driver_name,station,station_code,source_filename,metadata,import_batch_id)
 SELECT r.event_key,r.unit,r.order_key,r.event_type,r.event_at,r.driver_key,r.driver_name,r.station,r.station_code,r.source_filename,COALESCE(r.metadata,'{}'),bid
 FROM jsonb_populate_recordset(NULL::public.imile_scan_events,payload->'events') r
 ON CONFLICT(event_key) DO NOTHING;
 INSERT INTO public.imile_shipment_details(unit,order_key,details,observed_at,source_filename,import_batch_id)
 SELECT r.unit,r.order_key,jsonb_strip_nulls(r.details),r.observed_at,r.source_filename,bid FROM jsonb_populate_recordset(NULL::public.imile_shipment_details,payload->'details') r
 ON CONFLICT(unit,order_key) DO UPDATE SET details=imile_shipment_details.details||EXCLUDED.details,observed_at=EXCLUDED.observed_at,source_filename=EXCLUDED.source_filename,import_batch_id=bid WHERE EXCLUDED.observed_at>=imile_shipment_details.observed_at;
 INSERT INTO public.imile_scan_coverage(unit,date,kind,raw_rows,unique_orders,observed_at,source_filename,import_batch_id)
 SELECT r.unit,r.date,r.kind,r.raw_rows,r.unique_orders,r.observed_at,r.source_filename,bid FROM jsonb_populate_record(NULL::public.imile_scan_coverage,c) r
 ON CONFLICT(unit,date,kind) DO UPDATE SET raw_rows=EXCLUDED.raw_rows,unique_orders=EXCLUDED.unique_orders,observed_at=EXCLUDED.observed_at,source_filename=EXCLUDED.source_filename,import_batch_id=bid WHERE EXCLUDED.observed_at>=imile_scan_coverage.observed_at;
 RETURN b||jsonb_build_object('events',jsonb_array_length(payload->'events'),'unique_orders',actual);
END;$$;
REVOKE ALL ON FUNCTION public.robot_import_imile_scan(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.robot_import_imile_scan(jsonb) TO service_role;
