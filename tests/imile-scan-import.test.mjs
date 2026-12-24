import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {planImileScans} from '../lib/imile-scan-import.js';
import {compileSlaQuery} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
import {applyAnjunReceipts} from '../lib/anjun-import.js';
const opts={fingerprint:'a'.repeat(64),unit:'maua2',date:'2026-12-23',expected:2,observedAt:'2026-12-23T22:00:00Z'};
test('recebidos iMile agregam só unidades comprovadas e preservam OFD e Anjun',()=>{
 const before=[{date:'2026-12-23',imile:{total:99},anjun:{total:10}}],original=JSON.stringify(before);
 const after=applyAnjunReceipts(before,{basis:'same_day_received',rows:[{source:'imile',unit:'maua',date:'2026-12-23',total:4,routed:3,delivered:2,pending:2},{source:'imile',unit:'maua2',date:'2026-12-23',total:2,routed:1,delivered:1,pending:1}]});
 assert.equal(after[0].imile_received.total,6);assert.equal(after[0].imile_received.entregues,3);assert.equal(after[0].imile_received.by_unit.maua2.total,2);assert.equal(after[0].imile.total,99);assert.equal(after[0].anjun.total,10);assert.equal(JSON.stringify(before),original);
});
test('scans validam data/estação e preservam eventos sem duplicar remessas nem expor detalhes',()=>{
 const row={'Scan time':'2026-12-23 08:00:00','Waybill No.':'TEST','Scan station':'DS PMU','DA Code':'D1','DA Name':'Ana','Delivered time':'2026-12-24 00:00:00','Consignee ZipCode':'00123000'};
 const plan=planImileScans('test.xlsx',[row,{...row,'Scan time':'2026-12-23 09:00:00'}],opts);
 assert.equal(plan.events.length,3);assert.equal(plan.coverage.unique_orders,1);assert.equal(plan.details[0].details.recipient_postal_code,'00123000');assert.ok(!JSON.stringify(plan.events).includes('00123000'));
 assert.throws(()=>planImileScans('test.xlsx',[row,row],{...opts,unit:'maua'}),/Estação/);
 assert.throws(()=>planImileScans('test.xlsx',[row,row],{...opts,date:'2026-12-22'}),/data/);
 assert.throws(()=>planImileScans('test.xlsx',[row,row],{...opts,expected:1}),/total/);
});
async function database(){const db=new PGlite();await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 CREATE FUNCTION public.is_robot_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT COALESCE(auth.jwt()->>'robot_admin','false')='true'$$;
 CREATE TABLE import_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source text,filename text,status text,file_fingerprint text UNIQUE,metadata jsonb);
 CREATE FUNCTION robot_import_report(payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE b uuid;BEGIN SELECT id INTO b FROM import_batches WHERE file_fingerprint=payload#>>'{import_batches,file_fingerprint}';IF b IS NOT NULL THEN RETURN jsonb_build_object('batch_id',b,'duplicate',true);END IF;INSERT INTO import_batches(source,filename,status,file_fingerprint,metadata)VALUES(payload#>>'{import_batches,source}',payload#>>'{import_batches,filename}','success',payload#>>'{import_batches,file_fingerprint}',payload#>'{import_batches,metadata}') RETURNING id INTO b;RETURN jsonb_build_object('batch_id',b,'duplicate',false);END;$$;
 GRANT USAGE ON SCHEMA auth TO authenticated;GRANT ALL ON import_batches TO service_role;
 CREATE TABLE orders(source text,unit text,order_key text,first_received_at timestamptz,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz,driver_name text);
 CREATE TABLE operational_orders(source text,unit text,order_key text,ofd_at timestamptz,delivered_at timestamptz,occurrence_type text,driver_name text,operational_date date);
 CREATE TABLE sla_days(source text,date date,by_unit jsonb,updated_at timestamptz DEFAULT now());
 `);await db.exec(await readFile('supabase/migrations/20261223235637_imile_scan_evidence.sql','utf8'));return db;}
const request=(summary,start='2026-12-23',end=start)=>({schema:'public',table:summary==='received'?'orders':'operational_orders',op:'select',filters:[],orders:[],summary,[summary]:{start,end,...(summary==='received'?{includeImile:true}:{})}});
test('RPC transacional idempotente, isolamento RLS, rota D0 e fallback sem duplicar OFD',async()=>{
 const db=await database();try{
 const route=(key,at,done,station='DS PMU')=>({'Scan time':at,'Waybill No.':key,'Scan station':station,'DA Code':'D1','DA Name':'Ana','Delivered time':done});
 const rows=[route('A','2026-12-23 08:00:00','2026-12-23 23:59:59'),route('A','2026-12-23 09:00:00','2026-12-23 23:59:59'),route('B','2026-12-23 08:00:00','2026-12-24 00:00:00')];
 const routes=planImileScans('routes.xlsx',rows,{...opts,expected:3});
 const call=async p=>(await db.query('SELECT robot_import_imile_scan($1::jsonb) result',[JSON.stringify(p)])).rows[0].result;
 const first=await call(routes),again=await call(routes);assert.equal(first.duplicate,false);assert.equal(again.duplicate,true);assert.equal((await db.query('SELECT count(*)::int n FROM imile_scan_events')).rows[0].n,5);
 const receivedRows=['A','B','PENDING'].map(k=>({'Scan Time':'2026-12-23 06:00:00','Waybill Number':k,'Scan Station':'DS PMU'}));
 await call(planImileScans('received.xlsx',receivedRows,{...opts,expected:3,fingerprint:'b'.repeat(64)}));
 await db.exec(`INSERT INTO sla_days(source,date,by_unit) VALUES('imile','2026-12-23','{"maua2":{"drivers":[{"name":"Legacy","total":999,"delivered":999}]},"maua":{"drivers":[{"name":"Other","total":7,"delivered":6,"pendentes":1}]}}');`);
 const get=async(summary,unit)=>{const c=compileSlaQuery(request(summary),{isAdmin:false,units:[unit]});return (await db.query(c.text,c.values)).rows[0].value;};
 const routeResult=await get('operation','maua2');assert.deepEqual(routeResult.rows.map(r=>[r.total,r.delivered,r.pending]),[[2,1,1]]);
 const receipts=await get('received','maua2');assert.deepEqual(receipts.rows.map(r=>[r.source,r.total,r.routed,r.delivered,r.pending]),[['imile',3,2,1,2]]);
 assert.deepEqual((await get('received','maua')).rows,[]);assert.equal((await get('operation','maua')).rows[0].total,7);
 await assert.rejects(call({...routes,coverage:{...routes.coverage,unit:'maua'}}),/unidade/);
 await db.exec(`SELECT set_config('request.jwt.claims','{"app_metadata":{"sla_units":["maua"]}}',false);SET ROLE authenticated;`);
 assert.equal((await db.query('SELECT count(*)::int n FROM imile_scan_events')).rows[0].n,0);
 await assert.rejects(db.query('SELECT robot_import_imile_scan($1::jsonb)',[JSON.stringify(routes)]),/permission denied/);
 await db.exec(`RESET ROLE;SELECT set_config('request.jwt.claims','{"app_metadata":{"sla_units":["maua2"]}}',false);SET ROLE authenticated;`);
 assert.equal((await db.query('SELECT count(*)::int n FROM imile_scan_events')).rows[0].n,8);
 assert.equal((await db.query('SELECT count(*)::int n FROM imile_shipment_details')).rows[0].n,0);
 }finally{await db.close();}
});
