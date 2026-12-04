-- This account check is STABLE and depends only on the requesting identity.
-- Evaluate once per statement instead of once per order. Keep the restrictive
-- policy, role, USING and WITH CHECK conditions identical in meaning.
SET LOCAL lock_timeout='3s';
ALTER POLICY fixed_access_isolation ON public.orders
  USING (NOT (SELECT app.is_fixed_access_account()))
  WITH CHECK (NOT (SELECT app.is_fixed_access_account()));
ALTER POLICY fixed_access_isolation ON public.operational_orders
  USING (NOT (SELECT app.is_fixed_access_account()))
  WITH CHECK (NOT (SELECT app.is_fixed_access_account()));
ALTER POLICY fixed_access_isolation ON public.sla_days
  USING (NOT (SELECT app.is_fixed_access_account()))
  WITH CHECK (NOT (SELECT app.is_fixed_access_account()));
