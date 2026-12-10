CREATE TABLE public.robot_manual_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 flow_id text NOT NULL REFERENCES public.robot_flows(id),
 report_date date NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now(),
 imported_by uuid NOT NULL,
 filenames jsonb NOT NULL DEFAULT '[]'::jsonb,
 total integer NOT NULL CHECK(total>=0),
 delivered integer NOT NULL CHECK(delivered>=0 AND delivered<=total),
 pending integer NOT NULL CHECK(pending=total-delivered),
 CONSTRAINT robot_manual_imports_allowed_flow CHECK(flow_id IN ('jms-sla-motorista','jms-sla-motorista-rbp','imile-ofd-maua','imile-ofd-maua2','imile-ofd-rbp','anjun-entrada-rbp'))
);
ALTER TABLE public.robot_manual_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.robot_manual_imports FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.robot_manual_imports TO authenticated;
GRANT ALL ON public.robot_manual_imports TO service_role;
CREATE POLICY robot_manual_imports_admin_read ON public.robot_manual_imports FOR SELECT TO authenticated USING((SELECT public.is_robot_admin()));
CREATE INDEX robot_manual_imports_latest_idx ON public.robot_manual_imports(flow_id,imported_at DESC,report_date DESC);

CREATE VIEW public.robot_manual_import_status WITH(security_invoker=true) AS
 SELECT DISTINCT ON(flow_id) flow_id,report_date,imported_at FROM public.robot_manual_imports
 ORDER BY flow_id,imported_at DESC,report_date DESC,id DESC;
REVOKE ALL ON public.robot_manual_import_status FROM PUBLIC,anon;
GRANT SELECT ON public.robot_manual_import_status TO authenticated,service_role;

CREATE FUNCTION public.robot_confirm_manual_import(p_targets jsonb,p_filenames jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t jsonb; v_flow text; v_source text; v_unit text; v_day date; current_value jsonb; receipt public.robot_manual_imports; receipts jsonb:='[]'::jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_robot_admin() THEN RAISE EXCEPTION 'Acesso ao robô não permitido.' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_targets) IS DISTINCT FROM 'array' OR jsonb_array_length(p_targets) NOT BETWEEN 1 AND 1000 OR jsonb_typeof(p_filenames) IS DISTINCT FROM 'array' OR jsonb_array_length(p_filenames) NOT BETWEEN 1 AND 100 THEN
  RAISE EXCEPTION 'Confirmação manual inválida.' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_filenames) f WHERE jsonb_typeof(f)<>'string' OR length(f#>>'{}') NOT BETWEEN 1 AND 512) OR
    (SELECT count(DISTINCT (v->>'flow_id',v->>'report_date')) FROM jsonb_array_elements(p_targets) v)<>jsonb_array_length(p_targets) THEN
  RAISE EXCEPTION 'Confirmação manual inválida.' USING ERRCODE='22023';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(74821043);
 FOR t IN SELECT value FROM jsonb_array_elements(p_targets) ORDER BY value->>'report_date',value->>'flow_id' LOOP
  v_flow:=t->>'flow_id';
  v_source:=CASE WHEN v_flow IN ('jms-sla-motorista','jms-sla-motorista-rbp') THEN 'jt' WHEN v_flow IN ('imile-ofd-maua','imile-ofd-maua2','imile-ofd-rbp') THEN 'imile' WHEN v_flow='anjun-entrada-rbp' THEN 'anjun' END;
  v_unit:=CASE WHEN v_flow IN ('jms-sla-motorista','imile-ofd-maua') THEN 'maua' WHEN v_flow='imile-ofd-maua2' THEN 'maua2' WHEN v_flow IN ('jms-sla-motorista-rbp','imile-ofd-rbp','anjun-entrada-rbp') THEN 'rbp' END;
  IF v_source IS NULL OR coalesce(t->>'report_date','')!~'^\d{4}-\d{2}-\d{2}$' OR coalesce(t->>'total','')!~'^\d+$' OR coalesce(t->>'delivered','')!~'^\d+$' OR coalesce(t->>'pending','')!~'^\d+$' THEN
   RAISE EXCEPTION 'Unidade, data ou quantidade inválida.' USING ERRCODE='22023';
  END IF;
  v_day:=(t->>'report_date')::date;
  IF v_day>(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'Data futura não permitida.' USING ERRCODE='22023'; END IF;
  SELECT d.by_unit->v_unit INTO current_value FROM public.sla_days d WHERE d.date=v_day AND d.source=v_source FOR SHARE OF d;
  IF current_value IS NULL OR jsonb_typeof(current_value->'drivers') IS DISTINCT FROM 'array' OR
     (current_value->>'total')::integer<>(t->>'total')::integer OR (current_value->>'entregues')::integer<>(t->>'delivered')::integer OR (current_value->>'pendentes')::integer<>(t->>'pending')::integer OR
     (SELECT coalesce(sum((d->>'total')::integer),0) FROM jsonb_array_elements(current_value->'drivers') d)<>(t->>'total')::integer OR
     (SELECT coalesce(sum((d->>'delivered')::integer),0) FROM jsonb_array_elements(current_value->'drivers') d)<>(t->>'delivered')::integer THEN
   RAISE EXCEPTION 'Os dados gravados não conferem com o relatório. Horário do Motor preservado.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.robot_manual_imports(flow_id,report_date,imported_by,filenames,total,delivered,pending)
   VALUES(v_flow,v_day,auth.uid(),p_filenames,(t->>'total')::integer,(t->>'delivered')::integer,(t->>'pending')::integer) RETURNING * INTO receipt;
  receipts:=receipts||jsonb_build_array(jsonb_build_object('flow_id',receipt.flow_id,'report_date',receipt.report_date,'imported_at',receipt.imported_at));
 END LOOP;
 RETURN jsonb_build_object('confirmed',receipts);
END;
$$;
REVOKE ALL ON FUNCTION public.robot_confirm_manual_import(jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.robot_confirm_manual_import(jsonb,jsonb) TO authenticated;
