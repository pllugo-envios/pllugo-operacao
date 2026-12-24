import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery,slaResult} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
import {applyAnjunReceipts,planAnjunRows} from '../lib/anjun-import.js';
const request=(extra={})=>({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'received',received:{start:'2026-12-22',end:'2026-12-23'},...extra});
test('recebidos preserva pendentes sem motorista, corte diário, reexpedições e isolamento por unidade',async()=>{
 const db=new PGlite();try{
 await db.exec(`CREATE TABLE imile_scan_events(unit text,order_key text,event_type text,event_at timestamptz,driver_name text); CREATE TABLE imile_scan_coverage(unit text,date date,kind text); CREATE TABLE orders(source text,unit text,order_key text,first_received_at timestamptz,last_ofd_at timestamptz,last_delivered_at timestamptz);
 CREATE TABLE order_events(source text,unit text,order_key text,event_type text,event_at timestamptz);
 INSERT INTO orders VALUES
 ('anjun','rbp','PENDING','2026-12-22T08:00-03',NULL,NULL),
 ('anjun','rbp','D0','2026-12-22T08:00-03','2026-12-22T10:00-03','2026-12-23T02:59:59Z'),
 ('anjun','rbp','LATE','2026-12-22T08:00-03','2026-12-22T10:00-03','2026-12-23T03:00:00Z'),
 ('anjun','rbp','HISTORY','2026-12-22T08:00-03','2026-12-23T10:00-03','2026-12-23T20:00-03'),
 ('anjun','rbp','NEXT','2026-12-23T08:00-03','2026-12-23T10:00-03','2026-12-23T12:00-03'),
 ('anjun','maua','FOREIGN','2026-12-22T08:00-03','2026-12-22T10:00-03','2026-12-22T12:00-03');
 INSERT INTO order_events VALUES
 ('anjun','rbp','HISTORY','ofd','2026-12-22T10:00-03'),('anjun','rbp','HISTORY','ofd','2026-12-22T10:00-03'),
 ('anjun','rbp','HISTORY','delivered','2026-12-22T20:00-03'),('anjun','rbp','HISTORY','delivered','2026-12-22T20:00-03');`);
 const c=compileSlaQuery(request(),{isAdmin:false,units:['rbp']}),value=slaResult((await db.query(c.text,c.values)).rows,c).data;
 assert.equal(value.basis,'same_day_received');assert.deepEqual(value.rows.map(r=>[r.date,r.total,r.routed,r.delivered,r.pending]),[['2026-12-22',4,3,2,2],['2026-12-23',1,1,1,0]]);
 assert.equal((await db.query('SELECT count(*)::int n FROM orders')).rows[0].n,6);
 const denied=compileSlaQuery(request(),{isAdmin:false,units:['maua']});assert.deepEqual(slaResult((await db.query(denied.text,denied.values)).rows,denied).data.rows,[]);
 const history=applyAnjunReceipts([{date:'2026-12-22',anjun:{total:3}}],value);assert.equal(history[0].anjun.total,3);assert.equal(history[0].anjun_received.total,4);assert.equal(history[1].anjun_received.entregues,1);
 }finally{await db.close();}
});
test('resumo recebido rejeita datas/filtros indevidos e detalhes só aceitam escrita administrativa restrita',()=>{
 for(const change of [{received:{start:'2026-02-30',end:'2026-12-23'}},{received:{start:'2026-12-23',end:'2026-12-22'}},{received:{start:'2025-01-01',end:'2026-12-23'}},{received:{start:'2026-12-22',end:'2026-12-23',sql:'x'}},{table:'operational_orders'},{op:'delete'}])assert.throws(()=>compileSlaQuery(request(change)));
 const q={schema:'public',table:'shipment_details',op:'upsert',rows:[{source:'anjun',unit:'rbp',order_key:'test',details:{recipient_postal_code:'09400000'},observed_at:'2026-12-23T10:00:00-03:00',source_filename:'test.xlsx'}],conflict:'source,unit,order_key',filters:[],orders:[]};
 assert.throws(()=>compileSlaQuery(q,{isAdmin:false,units:['rbp']}));assert.throws(()=>compileSlaQuery({...q,op:'select'}));
 const c=compileSlaQuery(q,{isAdmin:true,units:['rbp']});assert.ok(c.text.includes('EXCLUDED."observed_at">=t."observed_at"'));assert.ok(!c.text.includes('09400000'));
});
test('detalhes preservam números/CEP e valores zero fora do histórico de eventos comum',()=>{
 const row={'Número do Waybill':'TEST','Ponto Responsável':'SP-R-D239','Tempo de entrada  no ponto':'2026-12-22 05:00:00','Status do Pacote':'Aguardando entrega','Valor Declarado':0,'CEP do destinatário':'09400000','Número do Destinatário':'0012','Endereço do Destinatário':'Endereço de teste'};
 const plan=planAnjunRows('Exportar Dados de Pacotes-20261223112013044-TEST.xlsx',[row]);
 assert.equal(plan.shipment_details[0].details.declared_value,0);assert.equal(plan.shipment_details[0].details.recipient_postal_code,'09400000');assert.equal(plan.shipment_details[0].observed_at,'2026-12-23T11:20:13-03:00');
 assert.equal(plan.shipment_details[0].details.recipient_number,'0012');assert.ok(!JSON.stringify(plan.order_events).includes('Endereço de teste'));assert.ok(!JSON.stringify(plan.orders).includes('0012'));
 assert.throws(()=>planAnjunRows('test.xlsx',[{...row,'Valor Declarado':'inválido'}]),/numérico/);
});
