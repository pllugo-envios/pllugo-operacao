import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
import {includeAnjun} from '../scripts/build-sla-anjun.mjs';

const html=includeAnjun(await readFile('modules/sla/source.html','utf8'));
const code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0];
const tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const functions=['isInternalDriver','driversForCarrier','mergePllugo','jtRouteSummary','jtRouteSourceForDay','sourceForDay','aggregate','operationalSourceForDay','operationalMetrics','towerDriverRowsForDay','towerDriverKey','buildTowerAnalysis','renderOfensores','bmSyncDriverFilter'];
const scope={round1:n=>Math.round(n*10)/10,normalizeDriverName:s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),displayDriverName:s=>s,extractOccurrenceMap:()=>({}),TARGET_SLA:95,OPERATION_END_HOUR:21,state:{unit:'all',carrier:'pllugo'},towerReferenceDate:()=> '2026-11-30',currentMinutesSP:()=>1080,unitMapForDay:()=>({}),escapeHTML:s=>s,fmt:String,fmtPct:n=>n+'%',carrierClass:s=>s};
vm.createContext(scope);
vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&functions.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
const row=(name,total=10,delivered=0)=>({name,total,delivered,pendentes:total-delivered,problems:0});
function source(drivers){const total=drivers.reduce((s,d)=>s+d.total,0),delivered=drivers.reduce((s,d)=>s+d.delivered,0);const unit={total,entregues:delivered,pendentes:total-delivered,sla:100*delivered/total,drivers};return {...unit,by_unit:{rbp:{...unit}}};}
const day={date:'2026-11-30',jt:source([row('Rafael Romão',40,10),row('Rafael Romão Da Silva',5),row('Rafael Romão Silva',15),row('Vanda Almeida',1),row('Motorista J&T',100,80)]),imile:source([row('Vanda Almeida',7),row('Rafael Romao',4),row('Motorista iMile',50,45)]),anjun:source([row('VandaAlmeidaD239',7),row('Motorista Anjun',30,25)])};

test('somente os aliases confirmados das contas internas são excluídos, incluindo acentos e sufixo Anjun',()=>{
 for(const name of ['Rafael Romão','RAFAEL ROMAO','Rafael Romão Da Silva',' Rafael  Romão Silva ','Vanda Almeida','VandaAlmeidaD239','vanda.almeida.d239'])assert.equal(scope.isInternalDriver(name),true,name);
 for(const name of ['Rafael Silva','Rafael Romão Junior','Rafael Romão da Silva Junior','Vanda Santos','Vanda Almeida Silva','VandaAlmeidaD240','Motorista J&T',''])assert.equal(scope.isInternalDriver(name),false,name);
});

test('listas e ofensores excluem contas internas em todos os clientes, mantendo volumes e SLA das unidades consistentes',()=>{
 const before=JSON.stringify(day);
 for(const carrier of ['pllugo','jt','jt_real','imile','anjun']){
  scope.state.carrier=carrier;
  const drivers=scope.driversForCarrier(carrier,[day]);
  assert.ok(drivers.length>0);assert.ok(drivers.every(d=>!scope.isInternalDriver(d.name)));
  const agg=scope.aggregate([day],carrier),op=scope.operationalMetrics([day],drivers);
  assert.equal(op.routeTotal,agg.total);assert.equal(op.routeDelivered,agg.entregues);assert.equal(op.routePending,agg.pendentes);assert.equal(op.sla,agg.sla);
  assert.equal(op.activeDrivers,drivers.length);assert.equal(op.avgPerDriver,drivers.reduce((s,d)=>s+d.total,0)/drivers.length);
  const elements={'#ofensor-count':{},'#ofensores-grid':{}};scope.$=key=>elements[key];scope.renderOfensores(drivers);
  assert.equal(elements['#ofensor-count'].textContent,drivers.filter(d=>d.sla<95&&d.total>=5).length);
  assert.ok(!/Rafael|Vanda/.test(elements['#ofensores-grid'].innerHTML));
 }
 assert.equal(JSON.stringify(day),before);
 const historical={date:'2026-10-05',jt_real:day.jt,imile:day.imile};
 const future={...day,date:'2026-12-01'};
 assert.equal(scope.driversForCarrier('jt_real',[historical]).length,1);
 assert.equal(scope.driversForCarrier('pllugo',[future]).length,3);
});

test('Torre ignora as contas internas em snapshots novos e históricos já armazenados',()=>{
 scope.state.unit='all';
 const rows=scope.towerDriverRowsForDay(day);
 assert.equal(rows.length,3);assert.ok(rows.every(d=>!scope.isInternalDriver(d.name)));
 const snapshots=[{date:'2026-11-30',stamp:'2026-11-30T19:00:00Z',drivers:[{...row('Rafael Romão Silva',80,0),carrier:'J&T',unit:'rbp'},{...row('VandaAlmeidaD239',50,0),carrier:'Anjun',unit:'rbp'},{...row('Motorista real',100,10),carrier:'iMile',unit:'rbp'}]},{date:'2026-11-30',stamp:'2026-11-30T21:00:00Z',drivers:[{...row('Rafael Romão Silva',80,0),carrier:'J&T',unit:'rbp'},{...row('VandaAlmeidaD239',50,0),carrier:'Anjun',unit:'rbp'},{...row('Motorista real',100,20),carrier:'iMile',unit:'rbp'}]}];
 const before=JSON.stringify(snapshots);scope.towerSnapshots=()=>snapshots;
 const analysis=scope.buildTowerAnalysis();assert.equal(analysis.length,1);assert.equal(analysis[0].name,'Motorista real');assert.equal(JSON.stringify(snapshots),before);
});

test('filtro de motorista remove os aliases e libera seleção antiga de conta interna',()=>{
 const select={value:'Vanda Almeida',innerHTML:'',options:[]};scope.$=()=>select;
 scope.BASE_CACHE={summary:{drivers:['Vanda Almeida','Rafael Romão','Motorista real']}};scope.BM={filters:{driver:'Vanda Almeida'}};
 scope.bmSyncDriverFilter();assert.ok(!/Rafael|Vanda/.test(select.innerHTML));assert.ok(select.innerHTML.includes('Motorista real'));assert.equal(scope.BM.filters.driver,'all');assert.equal(select.value,'all');
});
