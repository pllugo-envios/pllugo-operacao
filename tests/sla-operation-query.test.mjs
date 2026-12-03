import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery,slaResult} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
const request=(extra={})=>({schema:'public',table:'operational_orders',op:'select',filters:[],orders:[],summary:'operation',operation:{start:'2026-11-02',end:'2026-11-02'},...extra});
test('operação exige período válido, somente leitura e filtros próprios',()=>{
 for(const change of [{operation:{start:'2026-02-30',end:'2026-03-01'}},{operation:{start:'2025-01-01',end:'2026-11-02'}},{operation:{start:'2026-11-03',end:'2026-11-02'}},{operation:{start:'2026-11-02',end:'2026-11-02',sql:'drop'}},{table:'orders'},{op:'delete'},{filters:[{column:'unit',op:'eq',value:'rbp'}]}])assert.throws(()=>compileSlaQuery(request(change)));
 assert.throws(()=>compileSlaQuery(request(),{isAdmin:false,units:[],allUnits:false}));
 const c=compileSlaQuery(request(),{isAdmin:false,units:['rbp'],allUnits:false});assert.equal(c.scalar,true);assert.equal(c.requiresRobot,false);assert.ok(c.values.includes('2026-11-02T00:00:00-03:00'));assert.ok(c.values.includes('2026-11-03T00:00:00-03:00'));
});
test('conta saídas e baixas pela data efetiva, deduplica rotas e conserva o recorte de unidade',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE orders(source text,unit text,order_key text,last_driver_name text,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE operational_orders(source text,unit text,order_key text,driver_name text,operational_date date,ofd_at timestamptz,occurrence_type text);
 CREATE TABLE sla_days(date date,source text,total int,entregues int,pendentes int,problematicos int,sla numeric,sla_sameday numeric,desconsiderados int,desconsiderados_pedidos jsonb,by_unit jsonb,updated_at timestamptz);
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
 INSERT INTO sla_days VALUES('2026-11-02','imile',110,89,21,0,80.9,NULL,0,'[]','{"rbp":{"total":100,"entregues":80,"pendentes":20,"drivers":[{"name":"Dora","total":100,"delivered":80,"pendentes":20,"problems":0}]},"maua":{"total":10,"entregues":9,"pendentes":1,"drivers":[{"name":"Eva","total":10,"delivered":9,"pendentes":1,"problems":0}]}}',now());`);
 const compiled=compileSlaQuery(request(),{isAdmin:false,units:['rbp'],allUnits:false});
 const value=slaResult((await db.query(compiled.text,compiled.values)).rows,compiled).data;
 assert.equal(value.start,'2026-11-02');assert.equal(value.end,'2026-11-02');assert.ok(value.rows.every(r=>r.unit==='rbp'));
 const totals=value.rows.reduce((s,r)=>({total:s.total+Number(r.total),delivered:s.delivered+Number(r.delivered),pending:s.pending+Number(r.pending)}),{total:0,delivered:0,pending:0});
 assert.deepEqual(totals,{total:103,delivered:84,pending:21});
 const anjun=value.rows.find(r=>r.source==='Anjun');assert.equal(anjun.total,1);assert.equal(anjun.delivered,2);assert.equal(anjun.pending,0);
 assert.equal(value.rows.find(r=>r.driver_name==='Bruno').total,1);assert.equal(value.rows.find(r=>r.driver_name==='Carlos').delivered,0);assert.equal(value.rows.find(r=>r.driver_name==='Sem motorista identificado').delivered,1);
 assert.equal(value.rows.find(r=>r.driver_name==='Sem motorista identificado').total,0,'Assinatura comprovada pode entrar nas entregas, mas saída sem motorista não entra na rota.');
 const admin=compileSlaQuery(request(),{isAdmin:true,units:[]});const all=slaResult((await db.query(admin.text,admin.values)).rows,admin).data;assert.ok(all.rows.some(r=>r.unit==='maua'));
 assert.equal((await db.query("SELECT count(*)::int n FROM orders")).rows[0].n,6);
 }finally{await db.close()}
});
