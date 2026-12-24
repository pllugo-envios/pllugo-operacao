import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { compileSlaQuery } from "../supabase/functions/pllugo-operacao/lib/sla-query.ts";

const migration = (name) => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const events = await migration("20261224042407_driver_operation_events");
const dispatch = await migration("20261224042656_driver_push_dispatch");

test("operation events target only authorized drivers and dispatch is bounded", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema app; create schema vault; create schema net;
      create table vault.secrets(name text);
      create table vault.decrypted_secrets(name text, decrypted_secret text);
      create function vault.create_secret(text,text) returns void language sql as
        'insert into vault.decrypted_secrets values ($2,$1)';
      create function net.http_post(url text, headers jsonb, timeout_milliseconds integer)
        returns void language sql as 'select';
      create function auth.uid() returns uuid language sql as
        'select nullif(current_setting(''test.uid'',true),'''')::uuid';
      create function app.is_staff() returns boolean language sql as
        'select coalesce(current_setting(''test.staff'',true) = ''yes'',false)';
      create function app.can_see_base(uuid) returns boolean language sql as
        'select $1 = ''00000000-0000-4000-8000-000000000001''::uuid';
      create function app.current_driver_id() returns uuid language sql as 'select auth.uid()';
      create function app.normalize_name(text) returns text language sql as 'select lower($1)';
      create table app.carriers(id uuid default gen_random_uuid(), code text unique, name text, sla_sources text[]);
      create function app.carrier_of_source(text) returns uuid language sql as
        'select id from app.carriers where code = $1';
      create table app.drivers(id uuid primary key, base_id uuid, name_key text, status text);
      create table app.driver_identities(driver_id uuid, carrier_id uuid, alias_key text, confirmed_by uuid);
      create table app.announcements(id uuid, titulo text, corpo text, prioridade text,
        created_at timestamptz default now(), archived_at timestamptz, expires_at timestamptz);
      create table app.announcement_targets(announcement_id uuid, base_id uuid, driver_id uuid);
      create table app.announcement_reads(announcement_id uuid, driver_id uuid, read_at timestamptz);
      create table app.tickets(id uuid primary key, driver_id uuid, base_id uuid, tipo text, motivo text,
        pedido_ref text, prioridade text, prazo timestamptz, created_by uuid, status text default 'aberto');
      create table app.ticket_events(id uuid primary key default gen_random_uuid(), ticket_id uuid, tipo text, autor_id uuid);
      create table app.alerts(id uuid default gen_random_uuid() primary key, driver_id uuid,
        tipo text check (tipo in ('pendentes_atencao','pendentes_critico','sla_baixo')),
        severidade text,dedupe_key text unique,titulo text,mensagem text,contexto jsonb,
        created_at timestamptz default now(),delivered_at timestamptz,read_at timestamptz);
      create table app.settings(key text, value jsonb, base_id uuid);
      create table app.push_subscriptions(driver_id uuid);
      create table public.sla_drivers(driver_id uuid,date date, source text, pendentes int);
      create function app.mark_alerts_delivered(uuid[]) returns void language sql as 'select';
    `);
    await db.exec(events);
    await db.exec(dispatch.replace(/^create extension .*;$/gm, ""));
    const base = "00000000-0000-4000-8000-000000000001";
    const otherBase = "00000000-0000-4000-8000-000000000002";
    const driver = "10000000-0000-4000-8000-000000000001";
    const other = "10000000-0000-4000-8000-000000000002";
    const ticket = "20000000-0000-4000-8000-000000000001";
    const message = "30000000-0000-4000-8000-000000000001";
    await db.query("insert into app.drivers values ($1,$2,'driver','active'),($3,$4,'other','active')", [driver, base, other, otherBase]);
    await db.query("select set_config('test.staff','yes',false),set_config('test.uid',$1,false)", [other]);
    const args = { p_request_id: ticket, p_driver_id: driver, p_tipo: "ocorrencia", p_motivo: "Revisar entrega", p_pedido_ref: null };
    const compiled = compileSlaQuery({ schema: "app", rpc: "staff_create_driver_ticket", args }, { isAdmin: true });
    assert.equal((await db.query(compiled.text, compiled.values)).rows[0].value, ticket);
    await db.query(compiled.text, compiled.values);
    await assert.rejects(db.query("select app.staff_create_driver_ticket($1,$2,'ocorrencia','teste')", [ticket, other]), { code: "42501" });
    assert.throws(() => compileSlaQuery({ schema: "app", rpc: "staff_create_driver_ticket", args }, { isAdmin: false, units: ["rbp"] }));
    await db.query("insert into app.ticket_events(ticket_id,tipo,autor_id) values ($1,'mensagem',$2)", [ticket, other]);
    await db.query("insert into app.announcements(id,titulo,corpo,prioridade) values ($1,'Aviso','Teste','normal')", [message]);
    await db.query("insert into app.announcement_targets values ($1,$2,null),($1,null,$3)", [message, base, driver]);
    await assert.rejects(db.query("insert into app.announcement_targets values ($1,$2,null)", [message, otherBase]), { code: "42501" });
    const alerts = (await db.query("select driver_id,tipo from app.alerts order by tipo")).rows;
    assert.deepEqual(alerts, ["comunicado", "nova_pendencia", "resposta_operacao"].map(tipo => ({ driver_id: driver, tipo })));
    await db.query("select set_config('test.staff','no',false),set_config('test.uid',$1,false)", [driver]);
    await db.query("insert into app.ticket_events(ticket_id,tipo,autor_id) values ($1,'mensagem',$2)", [ticket, driver]);
    assert.equal((await db.query("select count(*)::int as n from app.my_announcements()")).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int as n from app.alerts")).rows[0].n, 3);
    assert.equal((await db.query("select app.resolve_driver('anjun','driver') as id")).rows[0].id, null);
    await db.query("insert into app.driver_identities select $1,id,'driver',$1 from app.carriers where code='anjun'", [driver]);
    assert.equal((await db.query("select app.resolve_driver('anjun','driver') as id")).rows[0].id, driver);
    await db.query("insert into public.sla_drivers values ($1,(now() at time zone 'America/Sao_Paulo')::date,'jt',15),($1,(now() at time zone 'America/Sao_Paulo')::date,'jt_real',3),($1,(now() at time zone 'America/Sao_Paulo')::date,'anjun',20)", [driver]);
    await db.exec("select app.queue_driver_sla_alerts(); select app.queue_driver_sla_alerts();");
    assert.equal(Number((await db.query("select contexto->>'pendentes' as count from app.alerts where tipo='pendentes_critico'")).rows[0].count), 23);
    await db.query("insert into app.push_subscriptions values ($1)", [driver]);
    await assert.rejects(db.query("select * from app.claim_driver_push('invalid')"), { code: "42501" });
    const claim = "select * from app.claim_driver_push((select decrypted_secret from vault.decrypted_secrets))";
    assert.equal((await db.query(claim)).rows.length, 1);
    assert.equal((await db.query(claim)).rows.length, 0);
    assert.equal((await db.query("select count(*)::int as n from app.driver_push_attempts")).rows[0].n, 1);
  } finally {
    await db.close();
  }
});
