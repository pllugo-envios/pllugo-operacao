CREATE OR REPLACE FUNCTION public.robot_import_report(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
 SET statement_timeout TO '45s'
AS $function$
declare
  batch_id uuid; previous_id uuid; row_data jsonb; old_units jsonb; merged_units jsonb;
  unit_summary jsonb; driver_payload jsonb; driver_data jsonb; fp text := payload #>> '{import_batches,file_fingerprint}';
begin
  if fp is null or fp !~ '^[a-f0-9]{64}$' then raise exception 'Fingerprint inválido'; end if;
  if jsonb_array_length(coalesce(payload->'warnings', '[]'::jsonb)) > 0 then raise exception 'Relatório não reconhecido'; end if;
  -- Serializa apenas importações do robô; não depende de índice novo em lotes antigos.
  perform pg_advisory_xact_lock(hashtextextended('pllugo.robot_import_report', 0));
  select id into previous_id from public.import_batches where file_fingerprint=fp and status='success' limit 1;
  if previous_id is not null then
    update public.sla_days d set updated_at = now()
    from jsonb_to_recordset(coalesce(payload->'sla_days','[]'::jsonb)) as checked(date date, source text)
    where d.date = checked.date and d.source = checked.source;
    return jsonb_build_object('duplicate',true,'batch_id',previous_id);
  end if;
  insert into public.import_batches (source,filename,report_date,row_count,recognized_rows,order_rows,aggregate_rows,file_fingerprint,status,metadata)
  select r.source,r.filename,r.report_date,r.row_count,r.recognized_rows,r.order_rows,r.aggregate_rows,r.file_fingerprint,'processing',r.metadata
  from jsonb_populate_record(null::public.import_batches,payload->'import_batches') r returning id into batch_id;

    insert into public.orders (source,order_key,tracking_number,unit,first_received_at,last_ofd_at,last_driver_key,last_driver_name,last_delivered_at,last_problem_at,last_problem_reason,last_event_at,current_status,last_import_kind,last_import_file)
    select r.source,r.order_key,r.tracking_number,r.unit,r.first_received_at,r.last_ofd_at,r.last_driver_key,r.last_driver_name,r.last_delivered_at,r.last_problem_at,r.last_problem_reason,r.last_event_at,r.current_status,r.last_import_kind,r.last_import_file from jsonb_populate_recordset(null::public.orders,coalesce(payload->'orders','[]'::jsonb)) r
    on conflict (source,order_key) do update set tracking_number=coalesce(excluded.tracking_number,orders.tracking_number),unit=case when excluded.last_event_at >= coalesce(orders.last_event_at,'-infinity'::timestamptz) then coalesce(excluded.unit,orders.unit) else orders.unit end,first_received_at=least(orders.first_received_at,excluded.first_received_at),last_ofd_at=greatest(orders.last_ofd_at,excluded.last_ofd_at),last_driver_key=case when excluded.last_event_at >= coalesce(orders.last_event_at,'-infinity'::timestamptz) then coalesce(excluded.last_driver_key,orders.last_driver_key) else orders.last_driver_key end,last_driver_name=case when excluded.last_event_at >= coalesce(orders.last_event_at,'-infinity'::timestamptz) then coalesce(excluded.last_driver_name,orders.last_driver_name) else orders.last_driver_name end,last_delivered_at=greatest(orders.last_delivered_at,excluded.last_delivered_at),last_problem_at=greatest(orders.last_problem_at,excluded.last_problem_at),last_problem_reason=case when excluded.last_event_at >= coalesce(orders.last_event_at,'-infinity'::timestamptz) then coalesce(excluded.last_problem_reason,orders.last_problem_reason) else orders.last_problem_reason end,last_event_at=greatest(orders.last_event_at,excluded.last_event_at),current_status=case when excluded.source='anjun' then case when coalesce(excluded.last_delivered_at,orders.last_delivered_at) is not null then 'delivered' when excluded.last_event_at>=coalesce(orders.last_event_at,'-infinity'::timestamptz) then excluded.current_status else orders.current_status end else case when coalesce(excluded.last_delivered_at,orders.last_delivered_at) is not null then 'delivered' when coalesce(excluded.last_problem_at,orders.last_problem_at) is not null then 'problem' when coalesce(excluded.last_ofd_at,orders.last_ofd_at) is not null then 'in_route' when coalesce(excluded.first_received_at,orders.first_received_at) is not null then 'received' else 'unknown' end end,last_import_kind=case when excluded.last_event_at >= coalesce(orders.last_event_at,'-infinity'::timestamptz) then coalesce(excluded.last_import_kind,orders.last_import_kind) else orders.last_import_kind end,last_import_file=case when excluded.last_event_at >= coalesce(orders.last_event_at,'-infinity'::timestamptz) then coalesce(excluded.last_import_file,orders.last_import_file) else orders.last_import_file end;



    insert into public.order_events (event_key,source,order_key,tracking_number,event_type,event_at,unit,driver_key,driver_name,location,actor_name,problem_reason,source_report,metadata,import_batch_id)
    select r.event_key,r.source,r.order_key,r.tracking_number,r.event_type,r.event_at,r.unit,r.driver_key,r.driver_name,r.location,r.actor_name,r.problem_reason,r.source_report,r.metadata,batch_id from jsonb_populate_recordset(null::public.order_events,coalesce(payload->'order_events','[]'::jsonb)) r
    where not exists (select 1 from public.order_events existing where existing.event_key=r.event_key
      and row(existing.source,existing.order_key,existing.tracking_number,existing.event_type,existing.event_at,existing.unit,existing.driver_key,existing.driver_name,existing.location,existing.actor_name,existing.problem_reason,existing.source_report,coalesce(existing.metadata,'{}'::jsonb) - 'filename') is not distinct from row(r.source,r.order_key,r.tracking_number,r.event_type,r.event_at,r.unit,r.driver_key,r.driver_name,r.location,r.actor_name,r.problem_reason,r.source_report,coalesce(r.metadata,'{}'::jsonb) - 'filename'))
    on conflict (event_key) do update set source=excluded.source,order_key=excluded.order_key,tracking_number=excluded.tracking_number,event_type=excluded.event_type,event_at=excluded.event_at,unit=excluded.unit,driver_key=excluded.driver_key,driver_name=excluded.driver_name,location=excluded.location,actor_name=excluded.actor_name,problem_reason=excluded.problem_reason,source_report=excluded.source_report,metadata=excluded.metadata,import_batch_id=excluded.import_batch_id
    where row(order_events.source,order_events.order_key,order_events.tracking_number,order_events.event_type,order_events.event_at,order_events.unit,order_events.driver_key,order_events.driver_name,order_events.location,order_events.actor_name,order_events.problem_reason,order_events.source_report,coalesce(order_events.metadata,'{}'::jsonb) - 'filename') is distinct from row(excluded.source,excluded.order_key,excluded.tracking_number,excluded.event_type,excluded.event_at,excluded.unit,excluded.driver_key,excluded.driver_name,excluded.location,excluded.actor_name,excluded.problem_reason,excluded.source_report,coalesce(excluded.metadata,'{}'::jsonb) - 'filename');



    insert into public.operational_orders (source,operational_date,order_key,data_granularity,order_number,tracking_number,unit,driver_name,driver_key,ofd_at,delivered_at,last_event_at,operational_status,occurrence_type,same_day_success,import_batch_id)
    select r.source,r.operational_date,r.order_key,r.data_granularity,r.order_number,r.tracking_number,r.unit,r.driver_name,r.driver_key,r.ofd_at,r.delivered_at,r.last_event_at,r.operational_status,r.occurrence_type,r.same_day_success,batch_id from jsonb_populate_recordset(null::public.operational_orders,coalesce(payload->'operational_orders','[]'::jsonb)) r
    on conflict (source,operational_date,order_key) do update set data_granularity=coalesce(excluded.data_granularity,operational_orders.data_granularity),order_number=coalesce(excluded.order_number,operational_orders.order_number),tracking_number=coalesce(excluded.tracking_number,operational_orders.tracking_number),unit=coalesce(excluded.unit,operational_orders.unit),driver_name=coalesce(excluded.driver_name,operational_orders.driver_name),driver_key=coalesce(excluded.driver_key,operational_orders.driver_key),ofd_at=greatest(excluded.ofd_at,operational_orders.ofd_at),delivered_at=greatest(excluded.delivered_at,operational_orders.delivered_at),last_event_at=greatest(excluded.last_event_at,operational_orders.last_event_at),operational_status=case when excluded.source='Anjun' then case when coalesce(excluded.delivered_at,operational_orders.delivered_at) is not null then 'delivered' else coalesce(excluded.operational_status,operational_orders.operational_status) end else case when coalesce(excluded.delivered_at,operational_orders.delivered_at) is not null then 'delivered' when coalesce(excluded.occurrence_type,operational_orders.occurrence_type) is not null then 'problem' when coalesce(excluded.ofd_at,operational_orders.ofd_at) is not null then 'in_route' else coalesce(excluded.operational_status,operational_orders.operational_status) end end,occurrence_type=coalesce(excluded.occurrence_type,operational_orders.occurrence_type),same_day_success=case when excluded.source='Anjun' then coalesce(operational_orders.operational_date=(greatest(excluded.delivered_at,operational_orders.delivered_at) at time zone 'America/Sao_Paulo')::date,false) else coalesce(((greatest(excluded.ofd_at,operational_orders.ofd_at) at time zone 'America/Sao_Paulo')::date = (greatest(excluded.delivered_at,operational_orders.delivered_at) at time zone 'America/Sao_Paulo')::date),false) end,import_batch_id=coalesce(excluded.import_batch_id,operational_orders.import_batch_id);


  insert into public.shipment_details(source,unit,order_key,details,observed_at,source_filename,import_batch_id)
  select r.source,r.unit,r.order_key,jsonb_strip_nulls(r.details),r.observed_at,r.source_filename,batch_id
  from jsonb_populate_recordset(null::public.shipment_details,coalesce(payload->'shipment_details','[]'::jsonb)) r
  on conflict(source,unit,order_key) do update set details=shipment_details.details||jsonb_strip_nulls(excluded.details),
    observed_at=excluded.observed_at,source_filename=excluded.source_filename,import_batch_id=excluded.import_batch_id,updated_at=now()
  where excluded.observed_at>=shipment_details.observed_at;

  for row_data in select value from jsonb_array_elements(coalesce(payload->'sla_days','[]'::jsonb)) loop
    merged_units := null;
    if jsonb_typeof(row_data->'by_unit')='object' and row_data->'by_unit' <> '{}'::jsonb then
      select by_unit into old_units from public.sla_days where date=(row_data->>'date')::date and source=row_data->>'source' for update;
      merged_units := coalesce(old_units,'{}'::jsonb) || (row_data->'by_unit');
      select jsonb_build_object('total',sum(coalesce((value->>'total')::numeric,0)),
        'entregues',sum(coalesce((value->>'entregues')::numeric,0)),
        'pendentes',sum(coalesce((value->>'pendentes')::numeric,0)),
        'problematicos',sum(coalesce((value->>'problematicos')::numeric,0)),
        'desconsiderados',sum(coalesce((value->>'desconsiderados')::numeric,0)),
        'desconsiderados_pedidos',(select coalesce(jsonb_agg(x.value),'[]'::jsonb) from jsonb_each(merged_units) u cross join lateral jsonb_array_elements(coalesce(u.value->'desconsiderados_pedidos','[]'::jsonb)) x),
        'sla_sameday',coalesce(round(sum(coalesce((value->>'total')::numeric,0)*coalesce((value->>'sla_sameday')::numeric,0))/nullif(sum(coalesce((value->>'total')::numeric,0)),0),1),0),
        'sla',coalesce(round(100*sum(coalesce((value->>'entregues')::numeric,0))/nullif(sum(coalesce((value->>'total')::numeric,0)),0),1),0))
      into unit_summary from jsonb_each(merged_units);
      row_data := row_data || unit_summary || jsonb_build_object('by_unit',merged_units);
    end if;
    insert into public.sla_days (date,source,total,entregues,pendentes,problematicos,sla,by_unit,sla_sameday,desconsiderados,desconsiderados_pedidos)
    select r.date,r.source,r.total,r.entregues,r.pendentes,r.problematicos,r.sla,r.by_unit,r.sla_sameday,r.desconsiderados,r.desconsiderados_pedidos from jsonb_populate_record(null::public.sla_days,row_data) r
    on conflict (date,source) do update set total=coalesce(excluded.total,sla_days.total),entregues=coalesce(excluded.entregues,sla_days.entregues),pendentes=coalesce(excluded.pendentes,sla_days.pendentes),problematicos=coalesce(excluded.problematicos,sla_days.problematicos),sla=coalesce(excluded.sla,sla_days.sla),by_unit=coalesce(excluded.by_unit,sla_days.by_unit),sla_sameday=coalesce(excluded.sla_sameday,sla_days.sla_sameday),desconsiderados=coalesce(excluded.desconsiderados,sla_days.desconsiderados),desconsiderados_pedidos=coalesce(excluded.desconsiderados_pedidos,sla_days.desconsiderados_pedidos);
    if payload->'sla_drivers_sync' = 'true'::jsonb then
      if merged_units is not null then
        select coalesce(jsonb_agg(jsonb_build_object(
          'date',row_data->>'date','source',row_data->>'source','driver_name',g.driver_name,
          'total',g.total,'delivered',g.delivered,'pendentes',g.pendentes,'problems',g.problems,
          'sla',coalesce(round(100.0*g.delivered/nullif(g.total,0),1),0),
          'occurrences',(select coalesce(jsonb_object_agg(label,quantity),'{}'::jsonb) from (
            select e.key as label,sum((e.value)::numeric) as quantity
            from jsonb_each(merged_units) u
            cross join lateral jsonb_array_elements(coalesce(u.value->'drivers','[]'::jsonb)) d
            cross join lateral jsonb_each(coalesce(nullif(d->'occurrences','null'::jsonb),'{}'::jsonb)) e
            where d->>'name'=g.driver_name group by e.key
          ) occ)
        )),'[]'::jsonb) into driver_payload
        from (select d->>'name' as driver_name,
          sum(coalesce((d->>'total')::integer,0)) as total,
          sum(coalesce((d->>'delivered')::integer,0)) as delivered,
          sum(coalesce((d->>'pendentes')::integer,0)) as pendentes,
          sum(coalesce((d->>'problems')::integer,0)) as problems
          from jsonb_each(merged_units) u
          cross join lateral jsonb_array_elements(coalesce(u.value->'drivers','[]'::jsonb)) d
          where nullif(d->>'name','') is not null group by d->>'name') g;
      else
        select coalesce(jsonb_agg(d),'[]'::jsonb) into driver_payload
        from jsonb_array_elements(coalesce(payload->'sla_drivers','[]'::jsonb)) d
        where d->>'date'=row_data->>'date' and d->>'source'=row_data->>'source';
      end if;

        insert into public.sla_drivers (date,source,driver_name,total,delivered,pendentes,problems,sla,occurrences)
        select r.date,r.source,r.driver_name,r.total,r.delivered,r.pendentes,r.problems,r.sla,r.occurrences
        from jsonb_populate_recordset(null::public.sla_drivers,driver_payload) r
        on conflict(date,source,driver_name) do update set total=excluded.total,delivered=excluded.delivered,
          pendentes=excluded.pendentes,problems=excluded.problems,sla=excluded.sla,occurrences=excluded.occurrences;


      delete from public.sla_drivers old where old.date=(row_data->>'date')::date and old.source=row_data->>'source'
        and not exists(select 1 from jsonb_array_elements(driver_payload) d where d->>'driver_name'=old.driver_name);
    end if;
  end loop;
  update public.import_batches set status='success' where id=batch_id;
  update public.sla_days d set updated_at = now()
  from jsonb_to_recordset(coalesce(payload->'sla_days','[]'::jsonb)) as checked(date date, source text)
  where d.date = checked.date and d.source = checked.source;
  return jsonb_build_object('duplicate',false,'batch_id',batch_id);
end;
$function$;
