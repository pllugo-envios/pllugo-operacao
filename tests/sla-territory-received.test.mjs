import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery,slaResult} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
import {planJtReceiptRows} from '../lib/jt-receipt-import.js';
import {applyAnjunReceipts} from '../lib/anjun-import.js';
test('abrangência separa destino externo e ausente, deduplica leituras e conserva D0 por unidade/fonte',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;
 CREATE TABLE orders(source text,unit text,order_key text,first_received_at timestamptz,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz,source_report text,metadata jsonb);
 CREATE TABLE shipment_details(source text,unit text,order_key text,details jsonb);
 CREATE TABLE imile_shipment_details(unit text,order_key text,details jsonb);
 CREATE TABLE imile_scan_events(unit text,order_key text,event_type text,event_at timestamptz);
 CREATE TABLE imile_scan_coverage(unit text,date date,kind text);`);
 await db.exec(await fs.readFile(new URL('../supabase/migrations/20261224012538_sla_receipt_territory.sql',import.meta.url),'utf8'));
 await db.exec(`INSERT INTO orders VALUES
 ('anjun','rbp','A','2026-12-23T08:00-03','2026-12-23T09:00-03','2026-12-23T23:59:59-03','Ribeirão Pires'),
 ('anjun','rbp','B','2026-12-23T08:00-03',NULL,NULL,'Rio Grande da Serra'),
 ('anjun','rbp','C','2026-12-23T08:00-03','2026-12-23T09:00-03','2026-12-23T10:00-03','Mauá'),
 ('anjun','rbp','D','2026-12-23T08:00-03',NULL,NULL,NULL),
 ('jt','maua','A','2026-12-23T08:00-03','2026-12-23T09:00-03','2026-12-24T00:00-03','MAUA'),
 ('jt','maua','F','2026-12-23T08:00-03','2026-12-23T09:00-03','2026-12-23T10:00-03','Santo André');
 INSERT INTO order_events VALUES ('jt','maua','A','received','2026-12-23T08:00-03','jt_received_scans','{}'),('jt','maua','A','received','2026-12-23T08:01-03','jt_received_scans','{}');
 INSERT INTO imile_scan_events VALUES ('maua2','X','received','2026-12-23T08:00-03','Mauá'),('maua2','X','ofd','2026-12-23T09:00-03','Mauá'),('maua2','X','delivered','2026-12-23T10:00-03','Mauá'),('maua2','Y','received','2026-12-23T08:00-03','São Paulo');
 INSERT INTO imile_scan_coverage VALUES ('maua2','2026-12-23','received');`);
 await db.exec("ALTER TABLE orders ADD COLUMN last_import_kind text DEFAULT 'jt_received_scans'");
 const req={schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'received',received:{start:'2026-12-23',end:'2026-12-23',includeJt:true,includeImile:true,territory:true}};
 const c=compileSlaQuery(req,{isAdmin:true,units:['maua','maua2','rbp']}),v=slaResult((await db.query(c.text,c.values)).rows,c).data;
 const a=v.rows.find(r=>r.source==='anjun'),j=v.rows.find(r=>r.source==='jt'),im=v.rows.find(r=>r.source==='imile');
 assert.deepEqual([a.raw_total,a.total,a.triage,a.unknown,a.delivered],[4,2,1,1,1]);assert.equal(a.triage_cities.find(c=>c.city==='Mauá').quantity,1);
 assert.deepEqual([j.raw_total,j.total,j.routed,j.delivered,j.pending],[2,1,1,0,1]);assert.deepEqual([im.raw_total,im.total,im.triage,im.delivered],[2,1,1,1]);
 const scoped=compileSlaQuery(req,{isAdmin:false,units:['maua']});assert.deepEqual(slaResult((await db.query(scoped.text,scoped.values)).rows,scoped).data.rows.map(r=>r.unit),['maua']);
 const history=applyAnjunReceipts([],v);assert.equal(history[0].jt_received.by_unit.maua.receipt_audit.triage,1);
 const combined=applyAnjunReceipts([],{...v,rows:[im,{...im,unit:'maua',total:2,routed:1,delivered:1,pending:1,raw_total:5,triage:3,unknown:0}]});assert.equal(combined[0].imile_received.desconsiderados,4);
 await db.exec(`INSERT INTO shipment_details VALUES ('anjun','rbp','D','{"recipient_city":"RIBEIRÃO PIRES"}');`);
 const after=slaResult((await db.query(c.text,c.values)).rows,c).data.rows.find(r=>r.source==='anjun');assert.equal(after.total,3);assert.equal(after.unknown,0);
 }finally{await db.close();}
});
test('parser J&T valida tipo, dia e base, preserva releituras e não altera rota ou agregado',()=>{
 const row={'Número de pedido JMS':'TEST','Tempo de digitalização':'2026-12-23 07:30:00','Base de escaneamento':'F RBP-SP','Tipo de bipagem':'bipe de recebimento','Município de Destino':'Rio Grande da Serra','CEP destino':'09450000'};
 const p=planJtReceiptRows('receipt.xlsx',[row,{...row,'Tempo de digitalização':'2026-12-23 07:31:00'}],'a'.repeat(64),1,{unit:'rbp',date:'2026-12-23',expected:2});
 assert.equal(p.orders.length,1);assert.equal(p.order_events.length,2);assert.equal(p.sla_days.length,0);assert.equal(p.operational_orders.length,0);assert.equal(p.order_events[0].metadata.recipient_postal_code,'09450000');
 for(const patch of [{'Base de escaneamento':'F MAUA-SP'},{'Tempo de digitalização':'2026-12-24 00:00:00'},{'Tipo de bipagem':'bipe de saída para entrega'}])assert.throws(()=>planJtReceiptRows('bad.xlsx',[{...row,...patch}],'a'.repeat(64),1,{unit:'rbp',date:'2026-12-23',expected:1}));
});
