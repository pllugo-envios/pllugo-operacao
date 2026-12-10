import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';
const html=await readFile('modules/sla/source.html','utf8'),code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0],tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),names=['mergeManualMonitoringHistory','reconcileManualMonitoringHistory'];
const scope={Map,Date,saoPauloToday:()=> '2026-12-09',dateOnlySaoPauloValue:value=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value))};vm.createContext(scope);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
const row=(id,patch={})=>({source:'J&T',unit:'rbp',operational_date:'2026-12-08',order_key:id,driver_name:'Teste',ofd_at:'2026-12-08T12:00:00Z',...patch});
test('historical manual import retains omitted orders and confirmed signatures without counting later-day deliveries',()=>{
 const a=row('missing'),b=row('newly-delivered'),c=row('known-delivery',{delivered_at:'2026-12-09T02:50:00Z'}),d=row('next-day');
 const values=scope.mergeManualMonitoringHistory([a,b,c,d],[row('newly-delivered',{delivered_at:'2026-12-09T02:55:00Z'}),row('known-delivery'),row('next-day',{delivered_at:'2026-12-09T03:01:00Z'})]);
 assert.equal(values.length,4);assert.ok(values.find(o=>o.order_key==='missing'));assert.equal(values.filter(o=>o.same_day_success).length,2);assert.equal(values.find(o=>o.order_key==='next-day').same_day_success,false);
 assert.throws(()=>scope.mergeManualMonitoringHistory([row('foreign',{unit:'maua'})],[a]),/outra unidade/);
});
test('only previous dates query their exact unit cohort; current-day imports remain unchanged',async()=>{
 const query=[],q={eq(column,value){query.push([column,value]);return this},order(column){query.push(['order',column]);return this}};
 scope.fetchAllRows=async(table,filter)=>{assert.equal(table,'operational_orders');filter(q);return [row('missing')]};
 const current=row('today',{operational_date:'2026-12-09'}),knowledge={reportKind:'jt_delivery_monitoring',operationalOrders:[current,row('observed')]};
 await scope.reconcileManualMonitoringHistory([knowledge]);assert.equal(knowledge.operationalOrders.length,3);assert.equal(knowledge.operationalOrders[0],current);assert.deepEqual(query,[['source','J&T'],['unit','rbp'],['operational_date','2026-12-08'],['order','order_key']]);
});
