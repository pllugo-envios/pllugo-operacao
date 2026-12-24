import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
const source=await readFile('modules/sla/operation.js','utf8'),tree=ts.createSourceFile('operation.js',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['operationTarget','operationTotals','operationCarrierMatches','operationDrivers','operationPriorityAllocation','buildOperationModel'];
const scope={TARGET_SLA:95,round1:n=>Math.round(n*10)/10,normalizeDriverName:s=>s.trim().toLowerCase(),displayDriverName:s=>s.trim(),isInternalDriver:s=>['vanda almeida','rafael romão'].includes(s.trim().toLowerCase())};
vm.createContext(scope);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
const row=(unit,source,driver,total,delivered,pending)=>({unit,source,driver_name:driver,date:'2026-12-02',total,delivered,pending,problems:0});
test('operação separa unidade e cliente, mantém totais oficiais e remove contas internas da lista de pessoas',()=>{
 const data={rows:[row('maua','J&T','Ana',100,80,20),row('maua','iMile','ANA',100,90,10),row('rbp','Anjun','Ana',80,50,30),row('rbp','Anjun','Vanda Almeida',10,1,9)]},before=JSON.stringify(data);
 const model=scope.buildOperationModel(data,'all','pllugo',['maua','rbp']);
 assert.equal(model.total,290);assert.equal(model.delivered,221);assert.equal(model.pending,69);assert.equal(model.activeDrivers,1);assert.equal(model.drivers.length,2);assert.equal(model.units.length,2);
 assert.equal(model.drivers.filter(d=>d.unit==='maua').length,1);assert.equal(model.drivers.find(d=>d.unit==='maua').total,200);
 assert.equal(model.units.find(u=>u.unit==='maua').clients.length,2);assert.equal(model.units.find(u=>u.unit==='rbp').clients.length,1);
 const rbp=model.units.find(u=>u.unit==='rbp');assert.equal(rbp.needed,35);assert.equal(rbp.drivers.length,1);assert.equal(rbp.drivers[0].name,'Ana');assert.equal(rbp.drivers[0].assignedToGoal,30);assert.equal(rbp.unallocated,5);
 const imile=scope.buildOperationModel(data,'maua','imile',['maua','rbp']);assert.equal(imile.total,100);assert.equal(imile.delivered,90);assert.equal(imile.needed,5);
 const restricted=scope.buildOperationModel(data,'all','pllugo',['rbp']);assert.equal(restricted.total,90);assert.ok(restricted.drivers.every(d=>d.unit==='rbp'));
 assert.equal(JSON.stringify(data),before);
});
test('meta e SLA usam os totais das rotas com entregas concluídas no mesmo dia',()=>{
 assert.equal(scope.operationTarget(101,94),2);assert.equal(scope.operationTarget(100,95),0);assert.equal(scope.operationTarget(100,140),0);
 const model=scope.buildOperationModel({rows:[row('rbp','Anjun','Ana',10,8,2),row('rbp','Anjun','Bruno',10,9,1)]},'rbp','anjun',['rbp']);
 assert.equal(model.total,20);assert.equal(model.delivered,17);assert.equal(model.sla,85);assert.equal(model.pending,3);assert.equal(model.needed,2);assert.equal(model.drivers.length,2);
 assert.equal(model.total,model.delivered+model.pending);assert.ok(model.drivers.every(d=>d.total===d.delivered+d.pendentes&&d.sla<=100));
});

test('saída sem motorista participa do volume e da meta sem inventar pessoa no ranking',()=>{
 const model=scope.buildOperationModel({rows:[row('rbp','Anjun','Ana',100,90,10),row('rbp','Anjun','Sem motorista identificado',8,0,8)]},'rbp','anjun',['rbp']);
 assert.equal(model.total,108);assert.equal(model.delivered,90);assert.equal(model.pending,18);assert.equal(model.needed,13);
 assert.equal(model.activeDrivers,1);assert.equal(model.drivers.length,1);assert.equal(model.drivers[0].name,'Ana');assert.equal(model.units[0].unidentified,8);
 assert.equal(model.units[0].drivers.reduce((sum,d)=>sum+d.assignedToGoal,0)+model.units[0].unallocated,model.needed);
});
test('prioridades mantêm somente motoristas abaixo da meta e ordenam pelas maiores pendências',()=>{
 const model=scope.buildOperationModel({rows:[row('rbp','Anjun','A',100,80,20),row('rbp','Anjun','B',100,50,50),row('rbp','Anjun','C',20,19,1)]},'rbp','anjun',['rbp']);
 assert.deepEqual(Array.from(model.units[0].drivers,d=>d.name),['B','A']);
 assert.ok(model.units[0].drivers.every(d=>d.needed>0&&d.pendentes>0));
 assert.equal(model.units[0].needed,60);assert.deepEqual(Array.from(model.units[0].drivers,d=>d.assignedToGoal),[43,17]);assert.equal(model.units[0].unallocated,0);
});
test('meta da unidade é rateada pelas pendências, fecha a soma e não altera os dados de origem',()=>{
 const drivers=[{key:'a',pendentes:300},{key:'b',pendentes:200},{key:'c',pendentes:100}],before=JSON.stringify(drivers);
 const result=scope.operationPriorityAllocation(drivers,150);
 assert.deepEqual(Array.from(result.drivers,d=>d.assignedToGoal),[75,50,25]);assert.equal(result.unallocated,0);assert.equal(JSON.stringify(drivers),before);
 const thirds=scope.operationPriorityAllocation([{key:'c',pendentes:1},{key:'a',pendentes:1},{key:'b',pendentes:1}],2);
 assert.deepEqual(Array.from(thirds.drivers,d=>[d.key,d.assignedToGoal]),[['c',0],['a',1],['b',1]]);
 for(const target of [0,1,2,599,600,601,900]){
  const share=scope.operationPriorityAllocation(drivers,target);
  assert.equal(share.drivers.reduce((sum,d)=>sum+d.assignedToGoal,0)+share.unallocated,target);
  assert.ok(share.drivers.every(d=>Number.isInteger(d.assignedToGoal)&&d.assignedToGoal>=0&&d.assignedToGoal<=d.pendentes));
 }
 assert.equal(scope.operationPriorityAllocation([],150).unallocated,150);
});
test('rateio inteiro permanece proporcional e estável mesmo com empates e volumes diferentes',()=>{
 for(let n=1;n<=60;n++){
  const drivers=Array.from({length:n},(_,i)=>({key:'driver-'+String(i).padStart(3,'0'),pendentes:(i*29+n*7)%113}));
  const capacity=drivers.reduce((sum,d)=>sum+d.pendentes,0),target=Math.floor(capacity*.73);
  const result=scope.operationPriorityAllocation(drivers,target),reversed=scope.operationPriorityAllocation([...drivers].reverse(),target);
  assert.equal(result.drivers.reduce((sum,d)=>sum+d.assignedToGoal,0),target);
  for(const d of result.drivers){assert.ok(Math.abs(d.assignedToGoal-target*d.pendentes/capacity)<1);assert.equal(d.assignedToGoal,reversed.drivers.find(r=>r.key===d.key).assignedToGoal);}
 }
});
test('tela tem duas abas e abre motoristas; metas vêm antes da performance por unidade',async()=>{
 const html=await readFile('modules/sla/source.html','utf8');const operation=html.slice(html.indexOf('<div class="operation-section"'),html.indexOf('<div class="section tower-section"'));
 assert.doesNotMatch(operation,/data-op-view="resumo"|Recebidos na base|Backlog|Retidos|Base elegível|Performance por cliente/);
 assert.match(operation,/data-op-view="motoristas"/);assert.match(operation,/data-op-view="ofensores"/);
 assert.ok(operation.indexOf('id="operation-needed"')<operation.indexOf('id="operation-units"'));
 assert.match(html,/if \(m === 'operacao'\) \{ state\.operationView = 'motoristas';/);
 const nav=await readFile('lib/app-modules.ts','utf8');assert.match(nav,/'SLA:geral','SLA Geral'/);assert.match(nav,/'SLA:operacao','SLA Operação'/);
});

test('trocar do Geral para Operação oculta recebimentos e renderiza a operação sem interromper a navegação',async()=>{
 const html=await readFile('modules/sla/source.html','utf8');
 const script=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function refresh()'));
 assert.ok(script);
 const parsed=ts.createSourceFile('dashboard.js',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const functions=parsed.statements.filter(n=>ts.isFunctionDeclaration(n)&&['refresh','applyModeVisibility'].includes(n.name?.text));
 assert.equal(functions.length,2);
 const elements=new Map(['#receipt-audit','#hero-section','#operation-section','#ranking-section'].map(id=>[id,{hidden:false,style:{display:''}}]));
 const rendered=[];const context={state:{mode:'operacao',operationView:'motoristas'},$:id=>elements.get(id),renderOperationDashboard:()=>rendered.push('operation')};
 vm.createContext(context);vm.runInContext(functions.map(n=>n.getText(parsed)).join('\n'),context);
 assert.doesNotThrow(()=>context.refresh());assert.deepEqual(rendered,['operation']);
 assert.equal(elements.get('#receipt-audit').hidden,true);assert.equal(elements.get('#hero-section').style.display,'none');assert.equal(elements.get('#operation-section').style.display,'');assert.equal(elements.get('#ranking-section').style.display,'');
 context.state.mode='geral';context.applyModeVisibility();assert.equal(elements.get('#receipt-audit').hidden,false);assert.equal(elements.get('#operation-section').style.display,'none');
});
