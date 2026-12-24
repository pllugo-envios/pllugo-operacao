-- Add municipality evidence without exposing restricted recipient details.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS sla_destination_city text;
ALTER TABLE public.imile_scan_events ADD COLUMN IF NOT EXISTS sla_destination_city text;
CREATE OR REPLACE FUNCTION public.pllugo_sync_sla_destination() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_catalog AS $$
DECLARE city text:=nullif(btrim(NEW.details->>'recipient_city'),'');
BEGIN
 IF city IS NULL THEN RETURN NEW;END IF;
 IF TG_TABLE_NAME='imile_shipment_details' THEN
  UPDATE public.imile_scan_events SET sla_destination_city=city WHERE unit=NEW.unit AND order_key=NEW.order_key AND sla_destination_city IS DISTINCT FROM city;
 ELSE
  UPDATE public.orders SET sla_destination_city=city WHERE source=NEW.source AND unit=NEW.unit AND order_key=NEW.order_key AND sla_destination_city IS DISTINCT FROM city;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER pllugo_destination_from_imile_details AFTER INSERT OR UPDATE OF details ON public.imile_shipment_details FOR EACH ROW EXECUTE FUNCTION public.pllugo_sync_sla_destination();
CREATE TRIGGER pllugo_destination_from_details AFTER INSERT OR UPDATE OF details ON public.shipment_details FOR EACH ROW EXECUTE FUNCTION public.pllugo_sync_sla_destination();
CREATE OR REPLACE FUNCTION public.pllugo_seed_sla_destination() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='imile_scan_events' THEN
  NEW.sla_destination_city:=COALESCE(NEW.sla_destination_city,(SELECT nullif(btrim(details->>'recipient_city'),'') FROM public.imile_shipment_details WHERE unit=NEW.unit AND order_key=NEW.order_key));
 ELSE
  NEW.sla_destination_city:=COALESCE(NEW.sla_destination_city,(SELECT nullif(btrim(details->>'recipient_city'),'') FROM public.shipment_details WHERE source=NEW.source AND unit=NEW.unit AND order_key=NEW.order_key));
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER pllugo_seed_imile_destination BEFORE INSERT ON public.imile_scan_events FOR EACH ROW EXECUTE FUNCTION public.pllugo_seed_sla_destination();
CREATE TRIGGER pllugo_seed_order_destination BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION public.pllugo_seed_sla_destination();
CREATE OR REPLACE FUNCTION public.pllugo_jt_receipt_destination() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_catalog AS $$
DECLARE city text:=nullif(btrim(NEW.metadata->>'recipient_city'),'');
BEGIN
 IF NEW.source='jt' AND NEW.event_type='received' AND NEW.source_report='jt_received_scans' AND city IS NOT NULL THEN
  UPDATE public.orders SET sla_destination_city=city WHERE source='jt' AND unit=NEW.unit AND order_key=NEW.order_key AND sla_destination_city IS DISTINCT FROM city;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER pllugo_destination_from_jt_scan AFTER INSERT OR UPDATE OF metadata ON public.order_events FOR EACH ROW EXECUTE FUNCTION public.pllugo_jt_receipt_destination();
REVOKE ALL ON FUNCTION public.pllugo_sync_sla_destination(),public.pllugo_seed_sla_destination(),public.pllugo_jt_receipt_destination() FROM PUBLIC,anon,authenticated;
UPDATE public.orders o SET sla_destination_city=d.details->>'recipient_city' FROM public.shipment_details d WHERE d.source=o.source AND d.unit=o.unit AND d.order_key=o.order_key AND nullif(btrim(d.details->>'recipient_city'),'') IS NOT NULL;
UPDATE public.imile_scan_events e SET sla_destination_city=d.details->>'recipient_city' FROM public.imile_shipment_details d WHERE d.unit=e.unit AND d.order_key=e.order_key AND nullif(btrim(d.details->>'recipient_city'),'') IS NOT NULL;
