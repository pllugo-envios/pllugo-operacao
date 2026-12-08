CREATE TABLE IF NOT EXISTS public.robot_local_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 flow_id text NOT NULL REFERENCES public.robot_flows(id),
 report_date date NOT NULL,
 requested_by uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),
 started_at timestamptz,
 finished_at timestamptz,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','completed','error')),
 message text,
 CONSTRAINT robot_local_allowed_flows CHECK(flow_id IN ('anjun-entrada-rbp','imile-ofd-maua','imile-ofd-maua2','imile-ofd-rbp'))
);
ALTER TABLE public.robot_local_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.robot_local_requests FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.robot_local_requests TO authenticated;
GRANT ALL ON public.robot_local_requests TO service_role;
CREATE POLICY robot_local_requests_admin_read ON public.robot_local_requests
 FOR SELECT TO authenticated USING ((SELECT public.is_robot_admin()));
CREATE UNIQUE INDEX robot_local_requests_active_idx ON public.robot_local_requests(flow_id)
 WHERE status IN ('pending','processing');
CREATE INDEX robot_local_requests_pending_idx ON public.robot_local_requests(requested_at) WHERE status='pending';

CREATE OR REPLACE FUNCTION public.robot_request_local_update(target_flow_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE request public.robot_local_requests;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_robot_admin() THEN
  RAISE EXCEPTION 'Acesso ao robô não permitido.' USING ERRCODE='42501';
 END IF;
 IF target_flow_id IS NULL OR target_flow_id NOT IN ('anjun-entrada-rbp','imile-ofd-maua','imile-ofd-maua2','imile-ofd-rbp') THEN
  RAISE EXCEPTION 'Fluxo local não permitido.' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.robot_flows WHERE id=target_flow_id AND schedule->>'execution'='local_chrome') THEN
  RAISE EXCEPTION 'A automação local não está configurada.' USING ERRCODE='55000';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(74821042);
 UPDATE public.robot_local_requests SET status='error',finished_at=now(),message='Solicitação expirada. Verifique se o computador da operação está ligado e tente novamente.'
  WHERE flow_id=target_flow_id AND ((status='pending' AND requested_at<now()-interval '20 minutes') OR (status='processing' AND started_at<now()-interval '30 minutes'));
 SELECT * INTO request FROM public.robot_local_requests WHERE flow_id=target_flow_id AND status IN ('pending','processing') LIMIT 1;
 IF request.id IS NULL THEN
  INSERT INTO public.robot_local_requests(flow_id,report_date,requested_by,message)
   VALUES(target_flow_id,(now() AT TIME ZONE 'America/Sao_Paulo')::date,auth.uid(),'Aguardando o computador da operação iniciar o Chrome.') RETURNING * INTO request;
 END IF;
 RETURN pg_catalog.jsonb_build_object('request_id',request.id,'status',request.status,'execution','local_chrome','message',request.message);
END;
$$;
REVOKE ALL ON FUNCTION public.robot_request_local_update(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.robot_request_local_update(text) TO authenticated;
