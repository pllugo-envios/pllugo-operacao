CREATE TABLE IF NOT EXISTS public.shipment_details (
 source text NOT NULL CHECK(source='anjun'),
 unit text NOT NULL CHECK(unit='rbp'),
 order_key text NOT NULL CHECK(length(order_key) BETWEEN 1 AND 180),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 observed_at timestamptz NOT NULL,
 source_filename text NOT NULL,
 import_batch_id uuid REFERENCES public.import_batches(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(source,unit,order_key)
);
ALTER TABLE public.shipment_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shipment_details FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.shipment_details TO authenticated;
GRANT ALL ON public.shipment_details TO service_role;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='shipment_details' AND policyname='shipment_details_admin') THEN
  CREATE POLICY shipment_details_admin ON public.shipment_details FOR ALL TO authenticated USING((SELECT public.is_robot_admin())) WITH CHECK((SELECT public.is_robot_admin()));
 END IF;
END $$;
