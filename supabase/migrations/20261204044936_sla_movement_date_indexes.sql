-- Applied through Supabase migration sla_movement_date_indexes.
-- Match the movement screen's actual dispatch/delivery timestamps; no report
-- date or status is modified. A short lock timeout avoids blocking imports.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
CREATE INDEX IF NOT EXISTS operational_orders_ofd_idx
  ON public.operational_orders (ofd_at,source,unit)
  WHERE source IN ('J&T','Anjun') AND unit IN ('maua','maua2','rbp')
    AND NULLIF(btrim(driver_name),'') IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_delivery_day_idx
  ON public.orders (last_delivered_at,source,unit)
  WHERE source IN ('jt','anjun') AND unit IN ('maua','maua2','rbp')
    AND last_delivered_at IS NOT NULL;
