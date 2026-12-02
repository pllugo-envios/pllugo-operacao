import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
const source=await readFile('modules/sla/operation.js','utf8'),tree=ts.createSourceFile('operation.js',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['operationTarget','operationTotals','operationCarrierMatches','operationDrivers','operationSuggestions','buildOperationModel'];
const scope={TARGET_SLA:95,round1:n=>Math.round(n*10)/10,normalizeDriverName:s=>s.trim().toLowerCase(),displayDriverName:s=>s.trim(),isInternalDriver:s=>['vanda almeida','rafael romão'].includes(s.trim().toLowerCase())};
vm.createContext(scope);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
const row=(unit,source,driver,total,delivered,pending)=>({unit,source,driver_name:driver,date:'2026-12-02',total,delivered,pending,problems:0});
test('operação separa unidade e cliente, mantém totais oficiais e remove contas internas da lista de pessoas',()=>{
 const data={rows:[row('maua','J&T','Ana',100,80,20),row('maua','iMile','ANA',100,90,10),row('rbp','Anjun','Ana',80,50,30),row('rbp','Anjun','Vanda Almeida',10,1,9)]},before=JSON.stringify(data);
 const model=scope.buildOperationModel(data,'all','pllugo',['maua','rbp']);
 assert.equal(model.total,290);assert.equal(model.delivered,221);assert.equal(model.pending,69);assert.equal(model.activeDrivers,2);assert.equal(model.units.length,2);
 assert.equal(model.drivers.filter(d=>d.unit==='maua').length,1);assert.equal(model.drivers.find(d=>d.unit==='maua').total,200);
 assert.equal(model.units.find(u=>u.unit==='maua').clients.length,2);assert.equal(model.units.find(u=>u.unit==='rbp').clients.length,1);
 const rbp=model.units.find(u=>u.unit==='rbp');assert.equal(rbp.needed,35);assert.equal(rbp.suggested,26);assert.equal(rbp.unallocated,9);assert.equal(rbp.drivers[0].suggested,26);
 const imile=scope.buildOperationModel(data,'maua','imile',['maua','rbp']);assert.equal(imile.total,100);assert.equal(imile.delivered,90);assert.equal(imile.needed,5);
 const restricted=scope.buildOperationModel(data,'all','pllugo',['rbp']);assert.equal(restricted.total,90);assert.ok(restricted.drivers.every(d=>d.unit==='rbp'));
 assert.equal(JSON.stringify(data),before);
});
test('meta usa arredondamento inteiro e entrega de rota anterior não é limitada à saída do período',()=>{
 assert.equal(scope.operationTarget(101,94),2);assert.equal(scope.operationTarget(100,95),0);assert.equal(scope.operationTarget(100,140),0);
 const model=scope.buildOperationModel({rows:[row('rbp','Anjun','Ana',1,3,0),row('rbp','Anjun','Bruno',0,2,0)]},'rbp','anjun',['rbp']);
 assert.equal(model.total,1);assert.equal(model.delivered,5);assert.equal(model.sla,500);assert.equal(model.pending,0);assert.equal(model.needed,0);assert.equal(model.drivers.length,2);
});
test('sugestões somam o objetivo possível, são proporcionais e nunca superam a pendência ou a meta individual',()=>{
 const drivers=[{key:'a',name:'A',total:100,delivered:50,needed:45,pendentes:50},{key:'b',name:'B',total:100,delivered:80,needed:15,pendentes:20},{key:'c',name:'C',total:20,delivered:19,needed:0,pendentes:1}];
 const result=scope.operationSuggestions(drivers,31);assert.equal(result.drivers.reduce((s,d)=>s+d.suggested,0),31);assert.equal(result.unallocated,0);
 assert.ok(result.drivers.every(d=>Number.isInteger(d.suggested)&&d.suggested<=d.pendentes&&d.suggested<=d.needed));assert.equal(result.drivers.length,2);
 const met=scope.operationSuggestions(drivers,0);assert.ok(met.drivers.every(d=>d.suggested===0));
});
test('tela tem duas abas e abre motoristas; metas, prioridades e clientes por unidade preservam a ordem',async()=>{
 const html=await readFile('modules/sla/source.html','utf8');const operation=html.slice(html.indexOf('<div class="operation-section"'),html.indexOf('<div class="section tower-section"'));
 assert.doesNotMatch(operation,/data-op-view="resumo"|Recebidos na base|Backlog|Retidos|Base elegível|Performance por cliente/);
 assert.match(operation,/data-op-view="motoristas"/);assert.match(operation,/data-op-view="ofensores"/);
 assert.ok(operation.indexOf('id="operation-needed"')<operation.indexOf('id="operation-priorities"'));assert.ok(operation.indexOf('id="operation-priorities"')<operation.indexOf('id="operation-units"'));
 assert.ok(html.includes("if (m === 'operacao') state.operationView = 'motoristas';"));
 const nav=await readFile('lib/app-modules.ts','utf8');assert.match(nav,/'SLA:geral','SLA Geral'/);assert.match(nav,/'SLA:operacao','SLA Operação'/);
});
