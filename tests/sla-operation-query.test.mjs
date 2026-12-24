import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery,slaResult} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
const request=(extra={})=>({schema:'public',table:'operational_orders',op:'select',filters:[],orders:[],summary:'operation',operation:{start:'2026-11-02',end:'2026-11-02'},...extra});
test('operação exige período válido, somente leitura e filtros próprios',()=>{
 for(const change of [{operation:{start:'2026-02-30',end:'2026-03-01'}},{operation:{start:'2025-01-01',end:'2026-11-02'}},{operation:{start:'2026-11-03',end:'2026-11-02'}},{operation:{start:'2026-11-02',end:'2026-11-02',sql:'drop'}},{table:'orders'},{op:'delete'},{filters:[{column:'unit',op:'eq',value:'rbp'}]}])assert.throws(()=>compileSlaQuery(request(change)));
 assert.throws(()=>compileSlaQuery(request(),{isAdmin:false,units:[],allUnits:false}));
 for(const driver of [false,{}, {unit:'all',source:'J&T',names:['Ana']},{unit:'rbp',source:'J&T',names:[]},{unit:'rbp',source:'J&T',names:['x'.repeat(181)]}])assert.throws(()=>compileSlaQuery(request({operation:{start:'2026-11-02',end:'2026-11-02',driver}})));
 const c=compileSlaQuery(request(),{isAdmin:false,units:['rbp'],allUnits:false});assert.equal(c.scalar,true);assert.equal(c.requiresRobot,false);assert.ok(c.values.includes('2026-11-02T00:00:00-03:00'));assert.ok(c.values.includes('2026-11-03T00:00:00-03:00'));
});
test('conta somente entrega no dia da rota, deduplica pedidos e conserva o recorte de unidade',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE imile_scan_events(unit text,order_key text,event_type text,event_at timestamptz,driver_name text); CREATE TABLE imile_scan_coverage(unit text,date date,kind text); CREATE TABLE orders(source text,unit text,order_key text,last_driver_name text,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE operational_orders(source text,unit text,order_key text,driver_name text,operational_date date,ofd_at timestamptz,occurrence_type text);
 CREATE TABLE sla_days(date date,source text,total int,entregues int,pendentes int,problematicos int,sla numeric,sla_sameday numeric,desconsiderados int,desconsiderados_pedidos jsonb,by_unit jsonb,updated_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz,driver_name text);
 INSERT INTO orders VALUES
 ('anjun','rbp','OLD','Ana','2026-11-01T10:00-03:00','2026-11-02T00:01-03:00'),
 ('anjun','rbp','NEW','Ana','2026-11-02T10:00-03:00','2026-11-02T23:59:59-03:00'),
 ('jt','rbp','DUP','Bruno','2026-11-02T11:00-03:00','2026-11-02T16:00-03:00'),
 ('jt','rbp','NEXT','Carlos','2026-11-02T10:00-03:00','2026-11-03T00:00-03:00'),
 ('jt','rbp','UNKNOWN',NULL,NULL,'2026-11-02T09:00-03:00'),
 ('jt','maua','OTHER','Ana','2026-11-02T10:00-03:00','2026-11-02T11:00-03:00');
 INSERT INTO operational_orders VALUES
 ('Anjun','rbp','OLD','Ana','2026-10-30','2026-11-01T10:00-03:00',NULL),
 ('Anjun','rbp','NEW','Ana','2026-10-30','2026-11-02T10:00-03:00',NULL),
 ('J&T','rbp','DUP','Bruno','2026-11-01','2026-11-02T10:00-03:00',NULL),
 ('J&T','rbp','DUP','Bruno','2026-11-02','2026-11-02T11:00-03:00',NULL),
 ('J&T','rbp','NEXT','Carlos','2026-11-02','2026-11-02T10:00-03:00','Atenção'),
 ('Anjun','rbp','NO_DRIVER',NULL,'2026-11-01','2026-11-02T12:00-03:00',NULL),
 ('Anjun','rbp','BLANK_DRIVER','   ','2026-11-01','2026-11-02T12:00-03:00',NULL),
 ('J&T','maua','OTHER','Ana','2026-11-02','2026-11-02T10:00-03:00',NULL);
 ALTER TABLE operational_orders ADD COLUMN delivered_at timestamptz;
 INSERT INTO sla_days VALUES('2026-11-02','imile',110,89,21,0,80.9,NULL,0,'[]','{"rbp":{"total":100,"entregues":80,"pendentes":20,"drivers":[{"name":"Dora","total":100,"delivered":80,"pendentes":20,"problems":0}]},"maua":{"total":10,"entregues":9,"pendentes":1,"drivers":[{"name":"Eva","total":10,"delivered":9,"pendentes":1,"problems":0}]}}',now());`);
 const compiled=compileSlaQuery(request(),{isAdmin:false,units:['rbp'],allUnits:false});
 const value=slaResult((await db.query(compiled.text,compiled.values)).rows,compiled).data;
 const detail=compileSlaQuery(request({operation:{start:'2026-11-02',end:'2026-11-02',driver:{unit:'rbp',source:'J&T',names:['Bruno','Carlos']}}}),{isAdmin:false,units:['rbp'],allUnits:false});
 const detailRows=slaResult((await db.query(detail.text,detail.values)).rows,detail).data;assert.equal(detailRows.total,2);assert.ok(detailRows.rows.every(r=>r.unit==='rbp'));assert.equal(detailRows.rows.find(r=>r.order_key==='NEXT').delivered_at,null);assert.equal(detailRows.rows.find(r=>r.order_key==='DUP').done,true);
 const denied=compileSlaQuery(request({operation:{start:'2026-11-02',end:'2026-11-02',driver:{unit:'maua',source:'J&T',names:['Ana']}}}),{isAdmin:false,units:['rbp'],allUnits:false});assert.equal(slaResult((await db.query(denied.text,denied.values)).rows,denied).data.total,0);
 assert.equal(value.start,'2026-11-02');assert.equal(value.end,'2026-11-02');assert.ok(value.rows.every(r=>r.unit==='rbp'));
 const totals=value.rows.reduce((s,r)=>({total:s.total+Number(r.total),delivered:s.delivered+Number(r.delivered),pending:s.pending+Number(r.pending)}),{total:0,delivered:0,pending:0});
 assert.deepEqual(totals,{total:105,delivered:82,pending:23});assert.equal(value.basis,'same_day_route');
 const anjun=value.rows.find(r=>r.source==='Anjun');assert.equal(anjun.total,1);assert.equal(anjun.delivered,1);assert.equal(anjun.pending,0);
 assert.equal(value.rows.find(r=>r.driver_name==='Bruno').total,1);assert.equal(value.rows.find(r=>r.driver_name==='Carlos').delivered,0);
 assert.equal(value.rows.find(r=>r.driver_name==='Sem motorista identificado').total,2,'Saídas Anjun comprovadas entram mesmo sem motorista.');
 assert.ok(value.rows.every(r=>Number(r.total)===Number(r.delivered)+Number(r.pending)));
 const admin=compileSlaQuery(request(),{isAdmin:true,units:[]});const all=slaResult((await db.query(admin.text,admin.values)).rows,admin).data;assert.ok(all.rows.some(r=>r.unit==='maua'));
 assert.equal((await db.query("SELECT count(*)::int n FROM orders")).rows[0].n,6);
 }finally{await db.close()}
});

test('período de vários dias mantém corte diário, fuso brasileiro, reexpedições e evidência histórica',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE imile_scan_events(unit text,order_key text,event_type text,event_at timestamptz,driver_name text); CREATE TABLE imile_scan_coverage(unit text,date date,kind text); CREATE TABLE orders(source text,unit text,order_key text,last_driver_name text,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE operational_orders(source text,unit text,order_key text,driver_name text,operational_date date,ofd_at timestamptz,delivered_at timestamptz,occurrence_type text);
 CREATE TABLE sla_days(date date,source text,by_unit jsonb,updated_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz,driver_name text);
 INSERT INTO orders VALUES
 ('jt','maua','LATE','Ana','2026-11-02T10:00-03:00','2026-11-03T10:00-03:00'),
 ('jt','maua','MIDNIGHT','Ana','2026-11-02T10:00-03:00','2026-11-03T03:00:00Z'),
 ('jt','maua','BRT','Ana','2026-11-02T10:00-03:00','2026-11-03T02:59:59Z'),
 ('jt','maua','BEFORE','Ana','2026-11-02T12:00-03:00','2026-11-02T11:00-03:00'),
 ('jt','maua','REDISPATCH','Bruno','2026-11-03T12:00-03:00','2026-11-03T13:00-03:00'),
 ('jt','maua','HISTORY','Outro','2026-11-03T12:00-03:00','2026-11-03T13:00-03:00'),
 ('anjun','rbp','OLD','Clara','2026-11-01T10:00-03:00','2026-11-02T12:00-03:00'),
 ('anjun','rbp','NEW','Nome na assinatura','2026-11-02T10:00-03:00','2026-11-02T15:00-03:00'),
 ('jt','maua','WITHOUT_ROUTE','Sem rota',NULL,'2026-11-02T12:00-03:00');
 INSERT INTO operational_orders VALUES
 ('J&T','maua','LATE','Ana','2026-11-02','2026-11-02T10:00-03:00','2026-11-03T10:00-03:00','Ocorrência'),
 ('J&T','maua','MIDNIGHT','Ana','2026-11-02','2026-11-02T10:00-03:00',NULL,NULL),
 ('J&T','maua','BRT','Ana','2026-11-02','2026-11-02T10:00-03:00',NULL,NULL),
 ('J&T','maua','BEFORE','Ana','2026-11-02','2026-11-02T12:00-03:00',NULL,NULL),
 ('J&T','maua','REDISPATCH','Ana','2026-11-02','2026-11-02T10:00-03:00','2026-11-03T13:00-03:00',NULL),
 ('J&T','maua','REDISPATCH','Bruno','2026-11-03','2026-11-03T12:00-03:00','2026-11-03T13:00-03:00',NULL),
 ('J&T','maua','HISTORY','Motorista antigo','2026-11-01','2026-11-02T09:00-03:00','2026-11-02T16:00-03:00',NULL),
 ('J&T','maua','HISTORY','Ana','2026-11-02','2026-11-02T10:00-03:00','2026-11-02T16:00-03:00',NULL),
 ('J&T','maua','ONLY_HISTORY','Ana','2026-11-02','2026-11-02T10:00-03:00','2026-11-02T16:00-03:00',NULL),
 ('J&T','maua','NO_SIGNATURE','Ana','2026-11-02','2026-11-02T10:00-03:00',NULL,NULL),
 ('Anjun','rbp','OLD','Clara','2026-11-01','2026-11-01T10:00-03:00','2026-11-02T12:00-03:00',NULL),
 ('Anjun','rbp','NEW','Clara','2026-11-02','2026-11-02T10:00-03:00',NULL,NULL);`);
 const get=async(start,end)=>{const c=compileSlaQuery(request({operation:{start,end}}));return slaResult((await db.query(c.text,c.values)).rows,c).data;};
 const all=await get('2026-11-01','2026-11-03'),single=[];
 for(const day of ['2026-11-01','2026-11-02','2026-11-03'])single.push(...(await get(day,day)).rows);
 assert.deepEqual(all.rows,single.sort((a,b)=>a.unit.localeCompare(b.unit)||a.source.localeCompare(b.source)||a.date.localeCompare(b.date)||a.driver_name.localeCompare(b.driver_name)));
 const ana=all.rows.find(r=>r.driver_name==='Ana');assert.deepEqual([ana.total,ana.delivered,ana.pending,ana.problems],[8,3,5,1]);
 const bruno=all.rows.find(r=>r.driver_name==='Bruno');assert.deepEqual([bruno.total,bruno.delivered,bruno.pending],[1,1,0]);
 const clara=all.rows.filter(r=>r.driver_name==='Clara');assert.deepEqual(clara.map(r=>[r.date,r.total,r.delivered,r.pending]),[['2026-11-01',1,0,1],['2026-11-02',1,1,0]]);
 assert.ok(!all.rows.some(r=>['Outro','Motorista antigo','Nome na assinatura','Sem rota'].includes(r.driver_name)));
 assert.ok(all.rows.every(r=>r.total===r.delivered+r.pending&&r.delivered<=r.total));
 assert.equal((await db.query('SELECT count(*)::int n FROM operational_orders')).rows[0].n,12);
 }finally{await db.close()}
});

test('Anjun preserva a rota antiga ao reimportar coorte reexpedida e deduplica eventos sem somar entregas tardias',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE imile_scan_events(unit text,order_key text,event_type text,event_at timestamptz,driver_name text); CREATE TABLE imile_scan_coverage(unit text,date date,kind text); CREATE TABLE orders(source text,unit text,order_key text,last_driver_name text,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE operational_orders(source text,unit text,order_key text,driver_name text,operational_date date,ofd_at timestamptz,delivered_at timestamptz,occurrence_type text);
 CREATE TABLE sla_days(date date,source text,by_unit jsonb,updated_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz,driver_name text);
 INSERT INTO orders VALUES('anjun','rbp','NEXT','Atual','2026-11-03T10:00-03:00','2026-11-03T16:00-03:00'),('anjun','rbp','KNOWN','Atual','2026-11-03T10:00-03:00','2026-11-03T16:00-03:00');
 INSERT INTO operational_orders VALUES('Anjun','rbp','NEXT','Atual','2026-11-02','2026-11-03T10:00-03:00','2026-11-03T16:00-03:00',NULL),('Anjun','rbp','KNOWN','Atual','2026-11-02','2026-11-03T10:00-03:00','2026-11-03T16:00-03:00',NULL);
 INSERT INTO order_events VALUES
 ('anjun','rbp','NEXT','ofd','2026-11-02T10:00-03:00','Motorista antigo'),('anjun','rbp','NEXT','ofd','2026-11-02T10:00-03:00','Motorista antigo'),
 ('anjun','rbp','KNOWN','ofd','2026-11-02T10:00-03:00','Motorista antigo'),('anjun','rbp','KNOWN','delivered','2026-11-02T16:00-03:00','Motorista antigo'),
 ('anjun','maua','FOREIGN','ofd','2026-11-02T10:00-03:00','Motorista de outra unidade'),('anjun','maua','FOREIGN','delivered','2026-11-02T16:00-03:00','Motorista de outra unidade');`);
 const c=compileSlaQuery(request(),{isAdmin:false,units:['rbp'],allUnits:false});const data=slaResult((await db.query(c.text,c.values)).rows,c).data;
 assert.equal(data.rows.length,1);assert.deepEqual([data.rows[0].driver_name,data.rows[0].total,data.rows[0].delivered,data.rows[0].pending],['Motorista antigo',2,1,1]);
 assert.equal((await db.query('SELECT count(*)::int n FROM order_events')).rows[0].n,6);
 }finally{await db.close()}
});

test('Anjun inclui saída sem nome com prova de rota, sem duplicar nem aceitar entrega fora do dia',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE imile_scan_events(unit text,order_key text,event_type text,event_at timestamptz,driver_name text); CREATE TABLE imile_scan_coverage(unit text,date date,kind text); CREATE TABLE orders(source text,unit text,order_key text,last_driver_name text,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE operational_orders(source text,unit text,order_key text,driver_name text,operational_date date,ofd_at timestamptz,delivered_at timestamptz,occurrence_type text);
 CREATE TABLE sla_days(date date,source text,by_unit jsonb,updated_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz,driver_name text);
 INSERT INTO operational_orders VALUES
 ('Anjun','rbp','SIGNED',NULL,'2026-11-02','2026-11-02T10:00-03:00','2026-11-02T23:59:59-03:00',NULL),
 ('Anjun','rbp','LATE',' ','2026-11-02','2026-11-02T10:00-03:00','2026-11-03T00:00-03:00',NULL),
 ('Anjun','rbp','NO_ROUTE',NULL,'2026-11-02',NULL,'2026-11-02T11:00-03:00',NULL),
 ('Anjun','rbp','NAMED',NULL,'2026-11-02','2026-11-02T10:00-03:00',NULL,NULL),
 ('J&T','rbp','JT_UNCHANGED',NULL,'2026-11-02','2026-11-02T10:00-03:00',NULL,NULL);
 INSERT INTO order_events VALUES
 ('anjun','rbp','SIGNED','ofd','2026-11-02T10:00-03:00',NULL),
 ('anjun','rbp','HISTORICAL','ofd','2026-11-02T11:00-03:00',' '),
 ('anjun','rbp','HISTORICAL','ofd','2026-11-02T11:00-03:00',NULL),
 ('anjun','rbp','HISTORICAL','delivered','2026-11-02T12:00-03:00',NULL),
 ('anjun','rbp','NAMED','ofd','2026-11-02T10:00-03:00','Ana'),
 ('anjun','maua','OTHER_UNIT','ofd','2026-11-02T10:00-03:00',NULL);`);
 const c=compileSlaQuery(request(),{isAdmin:false,units:['rbp'],allUnits:false});
 const data=slaResult((await db.query(c.text,c.values)).rows,c).data;
 assert.equal(data.rows.length,2);
 const unknown=data.rows.find(r=>r.driver_name==='Sem motorista identificado');assert.deepEqual([unknown.total,unknown.delivered,unknown.pending],[3,2,1]);
 assert.equal(data.rows.find(r=>r.driver_name==='Ana').total,1);assert.ok(data.rows.every(r=>r.source==='Anjun'&&r.unit==='rbp'));
 }finally{await db.close()}
});
