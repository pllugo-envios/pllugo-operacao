import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';import {includeAnjun} from '../scripts/build-sla-anjun.mjs';
const html=includeAnjun(await readFile('modules/sla/source.html','utf8'));
const code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0];
const tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['mergePllugo','jtRouteSummary','jtRouteSourceForDay','sourceForDay','operationalSourceForDay','aggregate','isInternalDriver','driversForCarrier','historyForUnit','operationalMetrics'];
const scope={round1:n=>Math.round(n*10)/10,normalizeDriverName:s=>s.toLowerCase(),displayDriverName:s=>s,extractOccurrenceMap:()=>({}),TARGET_SLA:95,state:{carrier:'jt_real',unit:'all'},DASH_DATA:{history:[]}};
vm.createContext(scope);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
function unit(name,total,delivered){return {total,entregues:delivered,pendentes:total-delivered,problematicos:0,sla:100*delivered/total,drivers:[{name,total,delivered,pendentes:total-delivered,problems:0}]};}
function source(by_unit){const parts=Object.values(by_unit);return {...parts[0],total:parts.reduce((s,p)=>s+p.total,0),entregues:parts.reduce((s,p)=>s+p.entregues,0),pendentes:parts.reduce((s,p)=>s+p.pendentes,0),drivers:parts.flatMap(p=>p.drivers),by_unit};}
function sameViews(days,carrier){scope.state.carrier=carrier;const general=scope.aggregate(days,carrier),drivers=scope.driversForCarrier(carrier,days,{operationalJt:true}),operation=scope.operationalMetrics(days,drivers);assert.equal(general.total,operation.routeTotal);assert.equal(general.entregues,operation.routeDelivered);assert.equal(general.pendentes,operation.routePending);assert.equal(general.sla,operation.sla);return general;}
test('outubro: prazo não substitui rota; fonte é escolhida uma vez por unidade e dia',()=>{
 const closedMaua=unit('Motorista A',999,900);closedMaua.drivers=[{name:'Motorista A',total:100,delivered:90,pendentes:10}];
 const closedRbp=unit('Motorista B',60,40),monitorMaua=unit('Motorista A',120,110),imile=unit('Motorista C',20,10);
 const days=[{date:'2026-10-03',jt_real:source({maua:closedMaua})},{date:'2026-10-04',jt:source({maua:monitorMaua}),jt_real:source({maua:closedMaua,rbp:closedRbp}),imile:source({maua:imile})}];
 scope.DASH_DATA.history=days;
 for(const filter of ['all','maua','rbp']){
  const scoped=scope.historyForUnit(filter);for(const carrier of ['jt','jt_real','pllugo','imile'])sameViews(scoped,carrier);
 }
 const jt=sameViews(days,'jt_real');assert.equal(jt.total,280);assert.equal(jt.entregues,240);
 assert.equal(sameViews(scope.historyForUnit('maua'),'jt_real').total,220);assert.equal(sameViews(scope.historyForUnit('rbp'),'jt_real').total,60);
});
test('base recebida sem motorista não entra na rota; dados originais não são alterados',()=>{
 const u=unit('Motorista A',300,250);u.drivers=[{name:'Motorista A',total:100,delivered:90,pendentes:10},{name:'Sem entregador atribuído',unassigned:true,total:200,delivered:160,pendentes:40}];
 const day={date:'2026-10-10',jt_real:source({maua:u})},before=JSON.stringify(day);
 const actual=sameViews([day],'jt_real');assert.equal(actual.total,100);assert.equal(actual.entregues,90);assert.equal(JSON.stringify(day),before);
});
test('novembro: J&T, iMile e Anjun continuam somando uma vez e com filtros independentes',()=>{
 const day={date:'2026-11-05',jt:source({rbp:unit('A',100,80)}),imile:source({rbp:unit('B',50,40)}),anjun:source({rbp:unit('C',25,20)})};
 assert.equal(sameViews([day],'pllugo').total,175);assert.equal(sameViews([day],'pllugo').entregues,140);
 for(const carrier of ['jt_real','imile','anjun'])sameViews([day],carrier);
});
