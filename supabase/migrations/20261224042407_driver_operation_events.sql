-- The operation and driver apps share these records. New events only.
alter table app.alerts drop constraint alerts_tipo_check;
alter table app.alerts add constraint alerts_tipo_check check (tipo in (
  'pendentes_atencao', 'pendentes_critico', 'sla_baixo',
  'comunicado', 'nova_pendencia', 'resposta_operacao'
));

create function app.queue_driver_operation_event()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'announcement_targets' then
    if auth.uid() is not null and not (
      app.is_staff() and (
        (new.base_id is not null and app.can_see_base(new.base_id))
        or exists (select 1 from app.drivers d where d.id = new.driver_id
                   and d.status = 'active' and app.can_see_base(d.base_id))
      )
    ) then
      raise exception 'Destinatário fora da base permitida.' using errcode = '42501';
    end if;
    insert into app.alerts (driver_id, tipo, severidade, dedupe_key, titulo, mensagem, contexto)
    select d.id, 'comunicado', case when a.prioridade = 'importante' then 'atencao' else 'info' end,
           'announcement:' || a.id || ':' || d.id,
           'Novo comunicado da Pllugo', 'Abra Mensagens para ler o comunicado.',
           jsonb_build_object('announcement_id', a.id, 'url', '/mensagens/comunicado/' || a.id)
      from app.announcements a
      join app.drivers d on d.id = new.driver_id or d.base_id = new.base_id
     where a.id = new.announcement_id and a.archived_at is null
       and (a.expires_at is null or a.expires_at > now()) and d.status = 'active'
    on conflict (dedupe_key) do nothing;
  elsif tg_table_name = 'tickets' then
    if new.status = 'aberto' then
      insert into app.alerts (driver_id, tipo, severidade, dedupe_key, titulo, mensagem, contexto)
      select d.id, 'nova_pendencia', case when new.prioridade = 'normal' then 'info' else 'atencao' end,
             'ticket:' || new.id,
             'Nova pendência na sua rota', 'Abra Pendências para ver os detalhes.',
             jsonb_build_object('ticket_id', new.id, 'url', '/pendencias/' || new.id)
        from app.drivers d where d.id = new.driver_id and d.status = 'active'
                                    and d.base_id = new.base_id
      on conflict (dedupe_key) do nothing;
    end if;
  elsif new.tipo = 'mensagem' and app.is_staff() and new.autor_id = auth.uid() then
    insert into app.alerts (driver_id, tipo, severidade, dedupe_key, titulo, mensagem, contexto)
    select t.driver_id, 'resposta_operacao', 'info', 'ticket-event:' || new.id,
           'A operação atualizou sua pendência', 'Abra o app para ver a resposta.',
           jsonb_build_object('ticket_id', t.id, 'url', '/pendencias/' || t.id)
      from app.tickets t
      join app.drivers d on d.id = t.driver_id and d.status = 'active' and d.base_id = t.base_id
     where t.id = new.ticket_id and app.can_see_base(t.base_id)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;

-- The same announcement can target both a base and a specific driver.
create or replace function app.my_announcements()
returns table (id uuid, titulo text, corpo text, prioridade text,
               created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with me as (select d.id, d.base_id from app.drivers d
              where d.id = app.current_driver_id() and d.status = 'active')
  select a.id, a.titulo, a.corpo, a.prioridade, a.created_at, r.read_at
    from app.announcements a cross join me
    left join app.announcement_reads r on r.announcement_id = a.id and r.driver_id = me.id
   where a.archived_at is null and (a.expires_at is null or a.expires_at > now())
     and exists (select 1 from app.announcement_targets t
                 where t.announcement_id = a.id and (t.driver_id = me.id or t.base_id = me.base_id))
   order by a.created_at desc;
$$;

revoke all on function app.queue_driver_operation_event() from public, anon, authenticated;
create trigger driver_alert_announcement after insert on app.announcement_targets
  for each row execute function app.queue_driver_operation_event();
create trigger driver_alert_ticket after insert on app.tickets
  for each row execute function app.queue_driver_operation_event();
create trigger driver_alert_staff_reply after insert on app.ticket_events
  for each row execute function app.queue_driver_operation_event();

create function app.staff_create_driver_ticket(
  p_request_id uuid,
  p_driver_id uuid,
  p_tipo text,
  p_motivo text,
  p_pedido_ref text default null,
  p_prioridade text default 'normal',
  p_prazo timestamptz default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  driver_base uuid;
  ticket_id uuid;
begin
  if not app.is_staff() or auth.uid() is null then
    raise exception 'Apenas a operação pode abrir pendências.' using errcode = '42501';
  end if;
  select d.base_id into driver_base from app.drivers d
  where d.id = p_driver_id and d.status = 'active';
  if driver_base is null or not app.can_see_base(driver_base) then
    raise exception 'Motorista indisponível nesta base.' using errcode = '42501';
  end if;
  if p_request_id is null or coalesce(length(btrim(p_motivo)), 0) not between 1 and 1000
     or length(p_pedido_ref) > 120 then
    raise exception 'Informe o motivo da pendência.' using errcode = '22023';
  end if;

  insert into app.tickets (id, driver_id, base_id, tipo, motivo, pedido_ref, prioridade, prazo, created_by)
  values (p_request_id, p_driver_id, driver_base, p_tipo, btrim(p_motivo),
          nullif(btrim(p_pedido_ref), ''), p_prioridade, p_prazo, auth.uid())
  on conflict (id) do nothing
  returning id into ticket_id;

  if ticket_id is null then
    select t.id into ticket_id from app.tickets t
    where t.id = p_request_id and t.created_by = auth.uid() and t.driver_id = p_driver_id
      and t.base_id = driver_base and t.tipo = p_tipo and t.motivo = btrim(p_motivo)
      and t.pedido_ref is not distinct from nullif(btrim(p_pedido_ref), '')
      and t.prioridade = p_prioridade and t.prazo is not distinct from p_prazo;
    if ticket_id is null then
      raise exception 'Identificador de pendência em uso.' using errcode = '23505';
    end if;
  end if;
  return ticket_id;
end;
$$;

revoke all on function app.staff_create_driver_ticket(uuid, uuid, text, text, text, text, timestamptz)
  from public, anon;
grant execute on function app.staff_create_driver_ticket(uuid, uuid, text, text, text, text, timestamptz)
  to authenticated;

insert into app.carriers (code, name, sla_sources)
values ('anjun', 'Anjun', array['anjun'])
on conflict (code) do nothing;

-- Anjun imports use explicit source-scoped confirmations, including their history.
create or replace function app.resolve_driver(p_source text, p_raw_name text)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_key text := app.normalize_name(p_raw_name);
  v_carrier uuid := app.carrier_of_source(p_source);
  v_driver uuid;
begin
  if v_key is null then return null; end if;

  select i.driver_id into v_driver
    from app.driver_identities i
    join app.drivers d on d.id = i.driver_id and d.status = 'active'
   where i.alias_key = v_key and i.carrier_id is not distinct from v_carrier
     and (p_source <> 'anjun' or i.confirmed_by is not null)
   limit 1;
  if v_driver is not null or p_source = 'anjun' then return v_driver; end if;

  select (array_agg(distinct i.driver_id))[1] into v_driver
    from app.driver_identities i
    join app.drivers d on d.id = i.driver_id and d.status = 'active'
    join app.carriers c on c.id = i.carrier_id
   where i.alias_key = v_key and c.code <> 'anjun'
  having count(distinct i.driver_id) = 1;
  if v_driver is not null then return v_driver; end if;
  if exists (
    select 1 from app.driver_identities i join app.carriers c on c.id = i.carrier_id
    where i.alias_key = v_key and c.code <> 'anjun'
  ) then return null; end if;

  select (array_agg(d.id))[1] into v_driver from app.drivers d
   where d.name_key = v_key and d.status = 'active'
  having count(*) = 1;
  return v_driver;
end;
$$;
