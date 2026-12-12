import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';
import * as pllugoAnjunImport from '../lib/anjun-import.js';
import {includeAnjun} from '../scripts/build-sla-anjun.mjs';
const html=includeAnjun(await readFile('modules/sla/source.html','utf8')),code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0],tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['classifyAndProcess','detectOrderKnowledgeReport','buildOrderKnowledge','reconcileManualMonitoringHistory','buildManualDayResults','manualImportTargets','upsertOrderKnowledge'];
const scope={Date,Intl,Map,Set,pllugoAnjunImport,saoPauloToday:()=> '2026-12-12',buildMonitoringDayResults:()=>[],chunkArray:rows=>[rows],chunkImportRows:rows=>[rows],normalizeRowsForColumns:(rows,fields)=>rows.map(row=>Object.fromEntries(fields.map(key=>[key,row[key]??null])))};
vm.createContext(scope);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
const row=(id,extra={})=>({'Número do Waybill':id,'Ponto Responsável':'SP-R-D239','Tempo de entrada  no ponto':'2026-12-11 08:00:00','Tempo de Entrega no Ponto':'2026-12-11 10:00:00','Tempo de Assinatura':'2026-12-11 20:00:00','Status do Pacote':'Pedido entregue','Entregador':'Motorista teste',...extra});

test('reconhece Anjun antes da J&T, valida ID, ponto, status, data e exclui entregas de outro dia',()=>{
 const rows=[row('same'),row('late',{'Tempo de Assinatura':'2026-12-12 00:00:01'}),row('no-driver',{'Entregador':'','Tempo de Entrega no Ponto':'','Tempo de Assinatura':'','Status do Pacote':'Aguardando entrega'})];
 assert.equal(scope.detectOrderKnowledgeReport('Exportar Dados de Pacotes.xlsx',rows),'anjun_received_cohort');
 const k=scope.buildOrderKnowledge('Exportar Dados de Pacotes.xlsx',rows),results=scope.classifyAndProcess(k.filename,rows);
 assert.equal(k.reportKind,'anjun_received_cohort');assert.equal(k.reportDate,'2026-12-11');assert.ok(k.orders.every(o=>o.source==='anjun'&&o.unit==='rbp'));assert.ok(k.operationalOrders.every(o=>o.source==='Anjun'));
 assert.deepEqual([results[0].source,results[0].data.total,results[0].data.entregues,results[0].data.pendentes],['anjun',2,1,1]);
 assert.equal(results[0].data.recebidos,3);assert.equal(scope.buildManualDayResults([k])[0].source,'anjun');
 const targets=scope.manualImportTargets(results,[k]);assert.equal(targets[0].flow_id,'anjun-entrada-rbp');assert.equal(targets[0].report_date,'2026-12-11');
 for(const invalid of [[row('wrong-point',{'Ponto Responsável':'OTHER'})],[row('wrong-date',{'Tempo de entrada  no ponto':'2026-02-30 10:00:00'})],[row('missing-id',{'Número do Waybill':''})],[row('wrong-status',{'Status do Pacote':'Unknown'})],[row('no-signature',{'Tempo de Assinatura':''})],[row('duplicate'),row('duplicate',{'Entregador':'Outra pessoa'})],[row('date-one'),row('date-two',{'Tempo de entrada  no ponto':'2026-12-10 08:00:00'})]])assert.throws(()=>scope.buildOrderKnowledge('dados.xlsx',invalid));
});

test('histórico Anjun preserva pedidos ausentes e consulta somente o cliente, unidade e dia corretos',async()=>{
 const k=scope.buildOrderKnowledge('dados.xlsx',[row('incoming')]),retained={...k.operationalOrders[0],order_key:'retained'},filters=[];
 scope.fetchAllRows=async(table,filter)=>{assert.equal(table,'operational_orders');const q={eq:(column,value)=>{filters.push([column,value]);return q},order:()=>q};filter(q);return [retained]};
 await scope.reconcileManualMonitoringHistory([k]);assert.equal(k.operationalOrders.length,2);assert.deepEqual(filters,[['source','Anjun'],['unit','rbp'],['operational_date','2026-12-11']]);
 const result=scope.buildManualDayResults([k])[0];assert.equal(result.data.total,2);assert.equal(result.data.entregues,2);
 assert.throws(()=>pllugoAnjunImport.mergeAnjunHistory([{...retained,source:'J&T'}],k.operationalOrders),/outra unidade ou data/);
});

test('base granular Anjun grava nomes próprios de fonte e data de recebimento, sem gerar registros J&T',async()=>{
 const k=scope.buildOrderKnowledge('dados.xlsx',[row('test')]),calls=[];
 scope.fetchAllRows=async table=>{assert.equal(table,'orders');return []};
 scope.sb={from:table=>({insert:values=>{calls.push({table,op:'insert',values});return {select:()=>({single:async()=>({data:{id:'batch'},error:null})})}},upsert:async values=>{calls.push({table,op:'upsert',values});return {error:null}},update:values=>({eq:async()=>{calls.push({table,op:'update',values});return {error:null}}})})};
 const summary=await scope.upsertOrderKnowledge([k]);assert.equal(summary.orders,1);assert.equal(summary.events,3);
 const batch=calls.find(c=>c.table==='import_batches'&&c.op==='insert').values[0];assert.equal(batch.source,'anjun');assert.equal(batch.report_date,'2026-12-11');
 const order=calls.find(c=>c.table==='orders').values[0];assert.equal(order.source,'anjun');assert.equal(order.first_received_at,'2026-12-11T08:00:00-03:00');
 const operational=calls.find(c=>c.table==='operational_orders').values[0];assert.equal(operational.source,'Anjun');assert.equal(operational.unit,'rbp');
 assert.equal(calls.at(-1).values.status,'success');
});

test('relatório histórico não apaga assinatura, rota ou motorista mais recentes do pedido',()=>{
 const incoming=scope.buildOrderKnowledge('antigo.xlsx',[row('same')]).orders;
 const previous=[{...incoming[0],last_ofd_at:'2026-12-12T09:00:00-03:00',last_delivered_at:'2026-12-12T12:00:00-03:00',last_driver_name:'Motorista atual',last_event_at:'2026-12-12T12:00:00-03:00',last_import_file:'atual.xlsx'}];
 const value=pllugoAnjunImport.mergeAnjunCurrentOrders(previous,incoming)[0];assert.equal(value.last_ofd_at,previous[0].last_ofd_at);assert.equal(value.last_delivered_at,previous[0].last_delivered_at);assert.equal(value.last_driver_name,'Motorista atual');assert.equal(value.last_import_file,'atual.xlsx');assert.equal(value.current_status,'delivered');
 assert.throws(()=>pllugoAnjunImport.mergeAnjunCurrentOrders([{...previous[0],unit:'maua'}],incoming),/outra unidade/);
});
