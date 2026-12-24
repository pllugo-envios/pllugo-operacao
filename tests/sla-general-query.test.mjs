import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery,slaResult} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
const request=(kind='summary',extra={})=>({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'general',general:{start:'2026-12-23',end:'2026-12-23',kind,...extra}});
test('backlog inclui recebimento depois de 11h30; retenção cruza dias, conserva corte e não soma rota, entrega ou triagem',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE orders(source text,unit text,order_key text,first_received_at timestamptz,last_ofd_at timestamptz,last_delivered_at timestamptz,last_driver_name text,sla_destination_city text,last_import_kind text);
 CREATE TABLE order_events(source text,unit text,order_key text,event_at timestamptz,event_type text,source_report text,metadata jsonb,location text);
 CREATE TABLE imile_scan_events(unit text,order_key text,event_at timestamptz,event_type text,driver_name text,sla_destination_city text);
 CREATE TABLE shipment_details(source text,unit text,order_key text,details jsonb,source_filename text,observed_at timestamptz);
 CREATE TABLE imile_shipment_details(unit text,order_key text,details jsonb,source_filename text,observed_at timestamptz);
 INSERT INTO orders VALUES
 ('jt','maua','LATE','2026-12-23T14:00-03',NULL,NULL,NULL,'Mauá','jt_received_scans'),
 ('jt','maua','ROUTE','2026-12-23T08:00-03','2026-12-23T09:00-03',NULL,'Driver','Mauá','jt_received_scans'),
 ('jt','maua','TRIAGE','2026-12-23T08:00-03',NULL,NULL,NULL,'Santo André','jt_received_scans'),
 ('jt','maua','UNKNOWN','2026-12-12T08:00-03',NULL,NULL,NULL,NULL,'jt_received_scans'),
 ('anjun','rbp','FOUR','2026-12-19T08:00-03',NULL,NULL,NULL,'Ribeirão Pires','anjun_received_cohort'),
 ('anjun','rbp','SIX','2026-12-17T08:00-03',NULL,NULL,NULL,'Rio Grande da Serra','anjun_received_cohort'),
 ('anjun','rbp','SEVEN','2026-12-16T08:00-03',NULL,NULL,NULL,'Ribeirão Pires','anjun_received_cohort'),
 ('anjun','rbp','DONE','2026-12-16T08:00-03','2026-12-23T09:00-03','2026-12-23T10:00-03',NULL,'Ribeirão Pires','anjun_received_cohort'),
 ('anjun','rbp','NEXT-DAY','2026-12-23T08:00-03',NULL,'2026-12-24T10:00-03',NULL,'Ribeirão Pires','anjun_received_cohort');
 INSERT INTO order_events VALUES ('jt','maua','TRIAGE','2026-12-23T08:00-03','received','jt_received_scans','{"recipient_postal_code":"00123456"}','F MAUA-SP'),('jt','maua','TRIAGE','2026-12-23T08:01-03','received','jt_received_scans','{"recipient_postal_code":"00123456"}','F MAUA-SP');
 INSERT INTO imile_scan_events VALUES ('maua2','IM','2026-12-16T08:00-03','received',NULL,'Mauá'),('maua2','IM','2026-12-16T08:01-03','received',NULL,'Mauá'),('maua2','OUT','2026-12-23T08:00-03','received',NULL,'São Paulo');
 INSERT INTO imile_shipment_details VALUES ('maua2','OUT','{"recipient_city":"São Paulo","declared_value":0}','example.xlsx','2026-12-23T23:00-03');`);
 await db.exec("ALTER TABLE orders ADD COLUMN current_status text DEFAULT 'received'");
 const run=async(kind,extra={},scope={isAdmin:true,units:['maua','maua2','rbp']})=>{const c=compileSlaQuery(request(kind,extra),scope);return slaResult((await db.query(c.text,c.values)).rows,c).data;};
 const summary=await run('summary'),m=summary.rows.find(r=>r.source==='jt'),a=summary.rows.find(r=>r.source==='anjun'),im=summary.rows.find(r=>r.source==='imile');
 assert.deepEqual([m.backlog,m.retained3,m.unclassified],[1,1,1]);assert.deepEqual([a.backlog,a.retained3,a.retained6],[1,3,1]);assert.deepEqual([im.retained3,im.retained6],[1,1]);
 const list=await run('triage');assert.equal(list.total,2);assert.equal(list.rows.find(r=>r.source==='jt').details.recipient_postal_code,'00123456');assert.equal(list.rows.find(r=>r.source==='imile').details.declared_value,0);
 assert.deepEqual((await run('retidos6')).rows.map(r=>r.order_key).sort(),['IM','SEVEN','UNKNOWN']);assert.equal((await run('backlog')).total,2);
 const scoped=await run('triage',{}, {isAdmin:false,units:['maua']});assert.equal(scoped.total,1);assert.deepEqual(scoped.rows[0].details,{});
 assert.equal((await run('triage',{unit:'rbp'},{isAdmin:false,units:['maua']})).total,0);
 assert.equal((await run('triage',{search:"' OR true --"})).total,0);
 }finally{await db.close();}
});
test('detalhamento rejeita permissões, operações e limites manipulados; campos privados são exclusivos de administrador',()=>{
 for(const general of [{start:'2026-02-30'},{kind:'raw'},{unit:'foreign'},{carrier:'all;drop'},{search:'x'.repeat(121)},{limit:501},{offset:-1}])assert.throws(()=>compileSlaQuery(request('triage',general),{isAdmin:true,units:['maua']}));
 for(const mutation of [{op:'delete'},{schema:'app'},{table:'shipment_details'},{filters:[{column:'unit',op:'eq',value:'maua'}]}])assert.throws(()=>compileSlaQuery({...request('triage'),...mutation},{isAdmin:true,units:['maua']}));
 const c=compileSlaQuery(request('triage'),{isAdmin:false,units:['rbp']});assert.doesNotMatch(c.text,/public\.shipment_details|public\.imile_shipment_details/);assert.ok(c.values.includes('["rbp"]'));
});

const trackingRequest=extra=>({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'tracking',tracking:{source:'jt',unit:'maua',orderKey:'SHARED',...extra}});
test('tracking isola pedido, cliente e unidade, mantém cronologia sem duplicar importações e não expõe metadados privados',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE order_events(source text,unit text,order_key text,event_at timestamptz,event_type text,driver_name text,location text,problem_reason text,metadata jsonb);
 CREATE TABLE imile_scan_events(unit text,order_key text,event_at timestamptz,event_type text,driver_name text,metadata jsonb);
 INSERT INTO order_events VALUES
 ('jt','maua','SHARED','2026-12-23T09:00-03','ofd','Test driver','Mauá',NULL,'{"phone":"private"}'),
 ('jt','maua','SHARED','2026-12-23T08:00-03','received',NULL,'Mauá',NULL,'{}'),
 ('jt','maua','SHARED','2026-12-23T08:00-03','received',NULL,'Mauá',NULL,'{"filename":"second import"}'),
 ('jt','rbp','SHARED','2026-12-23T07:00-03','delivered',NULL,'Wrong unit',NULL,'{}'),
 ('anjun','maua','SHARED','2026-12-23T07:00-03','delivered',NULL,'Wrong carrier',NULL,'{}'),
 ('jt','maua','OTHER','2026-12-23T07:00-03','delivered',NULL,'Wrong parcel',NULL,'{}');
 INSERT INTO imile_scan_events VALUES ('maua2','SHARED','2026-12-23T08:00-03','received',NULL,'{"recipient_name":"private"}');`);
 const run=async(extra={},scope={isAdmin:true,units:['maua','maua2','rbp']})=>{const c=compileSlaQuery(trackingRequest(extra),scope);return slaResult((await db.query(c.text,c.values)).rows,c).data;};
 const jt=await run();assert.equal(jt.total,2);assert.deepEqual(jt.events.map(e=>e.event_type),['received','ofd']);assert.doesNotMatch(JSON.stringify(jt),/metadata|private|Wrong/);
 assert.equal((await run({}, {isAdmin:false,units:['rbp']})).total,0);
 assert.equal((await run({source:'imile',unit:'maua2'})).events[0].event_type,'received');
 assert.equal((await run({source:'imile',unit:'maua2'},{isAdmin:false,units:['maua']})).total,0);
 assert.equal((await run({orderKey:"' OR true --"})).total,0);assert.equal((await run({orderKey:'MISSING'})).total,0);
 }finally{await db.close();}
});
test('tracking rejeita parâmetros manipulados e limita históricos grandes explicitamente',()=>{
 for(const extra of [{source:'unknown'},{unit:'all'},{orderKey:''},{orderKey:'x'.repeat(181)},{orderKey:'bad\0id'},{raw:true}])assert.throws(()=>compileSlaQuery(trackingRequest(extra)));
 for(const mutation of [{op:'delete'},{schema:'app'},{table:'shipment_details'},{filters:[{column:'unit',op:'eq',value:'rbp'}]}])assert.throws(()=>compileSlaQuery({...trackingRequest({}),...mutation}));
 assert.match(compileSlaQuery(trackingRequest({})).text,/LIMIT 500/);
});
