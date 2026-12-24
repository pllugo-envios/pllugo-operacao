import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery,slaResult} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
const request=extra=>({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'inventory',inventory:{start:'2026-12-23',end:'2026-12-23',...extra}});
test('inventário usa provas novas, idade própria, destinos separados, entrega D0 e IDs exatos por unidade',async()=>{
 const db=new PGlite();try{await db.exec(`
 CREATE TABLE orders(source text,unit text,order_key text,first_received_at timestamptz,last_ofd_at timestamptz,last_delivered_at timestamptz,last_driver_name text,sla_destination_city text);
 CREATE TABLE order_events(source text,unit text,order_key text,event_at timestamptz,event_type text,source_report text,driver_name text,problem_reason text);
 CREATE TABLE imile_scan_events(unit text,order_key text,event_at timestamptz,event_type text,driver_name text,sla_destination_city text);
 INSERT INTO orders VALUES ('jt','maua','NEW','2026-08-01T08:00-03',NULL,NULL,NULL,'Mauá'),('jt','maua','LEGACY','2026-08-01T08:00-03',NULL,NULL,NULL,'Mauá'),('anjun','rbp','TRIAGE','2026-12-23T08:00-03',NULL,NULL,NULL,'Mauá'),('anjun','rbp','DONE','2026-12-23T08:00-03','2026-12-23T10:00-03','2026-12-23T23:59:59-03','Driver','Ribeirão Pires'),('anjun','rbp','LATE','2026-12-23T08:00-03','2026-12-23T10:00-03','2026-12-24T00:01-03','Driver','Ribeirão Pires');
 INSERT INTO order_events VALUES ('jt','maua','NEW','2026-12-23T15:00-03','received','jt_received_scans',NULL,NULL),('jt','maua','NEW','2026-12-23T15:01-03','received','jt_received_scans',NULL,NULL),('jt','maua','LEGACY','2026-12-23T08:00-03','received','jt_receiving',NULL,NULL),('anjun','rbp','TRIAGE','2026-12-23T08:00-03','received','anjun_received_cohort',NULL,NULL),('anjun','rbp','DONE','2026-12-23T08:00-03','received','anjun_received_cohort',NULL,NULL),('anjun','rbp','LATE','2026-12-23T08:00-03','received','anjun_received_cohort',NULL,NULL),('anjun','rbp','OLD','2026-11-23T08:00-03','received','anjun_received_cohort',NULL,NULL);
 INSERT INTO imile_scan_events VALUES ('maua2','NEW','2026-12-23T08:00-03','received',NULL,'Mauá'),('maua2','NEW','2026-12-23T09:00-03','ofd','Driver','Mauá'),('maua2','NEW','2026-12-23T11:00-03','delivered','Driver','Mauá');`);
 const run=async(extra={},scope={isAdmin:true,units:['maua','maua2','rbp']})=>{const c=compileSlaQuery(request(extra),scope);return slaResult((await db.query(c.text,c.values)).rows,c).data;};
 const first=await run();assert.equal(first.total,5);assert.equal(first.basis,'verified_inventory_v2');assert.equal(first.rows.filter(r=>r.order_key==='NEW').length,2);
 const jt=first.rows.find(r=>r.source==='jt');assert.equal(jt.age_days,0);assert.match(jt.first_received_at,/2026-12-23/);assert.equal(jt.receipt_days.length,1);assert.equal(jt.current_status,'received');
 const late=first.rows.find(r=>r.order_key==='LATE');assert.equal(late.current_status,'in_route');assert.equal(late.receipt_days[0].delivered_at,null);
 assert.equal(first.rows.find(r=>r.order_key==='TRIAGE').classification,'triage');assert.ok(first.rows.find(r=>r.source==='imile').receipt_days[0].delivered_at);
 assert.equal((await run()).revision,first.revision);const pages=await Promise.all([run({limit:2,offset:0}),run({limit:2,offset:2})]);assert.equal(pages[0].revision,pages[1].revision);
 assert.equal((await run({unit:'rbp'},{isAdmin:false,units:['maua']})).total,0);assert.equal((await run({carrier:'imile'},{isAdmin:false,units:['maua2']})).total,1);
 assert.equal((await run({end:'2026-12-21',start:'2026-12-21'})).total,0);
 const tomorrow=await run({start:'2026-12-24',end:'2026-12-24'});assert.equal(tomorrow.total,1);assert.equal(tomorrow.rows[0].order_key,'NEW');assert.equal(tomorrow.rows[0].receipt_days.length,0);
 }finally{await db.close();}
});
test('inventário rejeita filtros, limites, operações e unidades manipulados',()=>{
 for(const extra of [{unit:'foreign'},{carrier:'raw'},{limit:5001},{offset:-1},{start:'2026-02-30'},{end:'2026-12-22'},{sql:'select *'}])assert.throws(()=>compileSlaQuery(request(extra)));
 for(const extra of [{op:'delete'},{table:'shipment_details'},{schema:'app'},{filters:[{column:'unit',op:'eq',value:'maua'}]}])assert.throws(()=>compileSlaQuery({...request({}),...extra}));
});
