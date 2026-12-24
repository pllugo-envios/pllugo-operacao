import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';
import {includeAnjun} from '../scripts/build-sla-anjun.mjs';import {applyAnjunReceipts} from '../lib/anjun-import.js';
const html=includeAnjun(await readFile('modules/sla/source.html','utf8'));
const script=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function receivedStageTotals'));
const tree=ts.createSourceFile('dashboard.js',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['mergePllugo','jtRouteSourceForDay','sourceForDay','receivedStageTotals','historyForUnit','aggregate','renderHero'];
const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:'',classList:{remove(){},add(){}}});return elements.get(id)};
const context={state:{mode:'geral',carrier:'pllugo',unit:'all',period:1},DASH_DATA:{history:[]},round1:n=>Math.round(n*10)/10,fmt:n=>String(n),slaCategory:()=>({cls:'ok',label:'Teste'}),document:{querySelector:get},$:get,filteredHistory:()=>context.historyForUnit(context.state.unit),TARGET_SLA:95};
vm.createContext(context);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),context);
const row=(date,source,unit,total,routed,delivered,triage=0)=>({date,source,unit,total,routed,delivered,pending:total-delivered,raw_total:total+triage,triage,unknown:0});
test('recebidos fecham entregues + em rota ainda não entregue + pendentes sem saída por dia, unidade e cliente',()=>{
 context.DASH_DATA.history=applyAnjunReceipts([],{basis:'same_day_received',territoryApplied:true,rows:[row('2026-12-22','jt','maua',100,80,60,5),row('2026-12-22','imile','maua2',50,40,30),row('2026-12-22','anjun','rbp',30,20,10),row('2026-12-23','anjun','rbp',20,20,15)]});
 const before=JSON.stringify(context.DASH_DATA.history);
 for(const unit of ['all','maua','maua2','rbp'])for(const carrier of ['pllugo','jt_real','imile','anjun']){
  context.state.unit=unit;context.state.carrier=carrier;const days=context.filteredHistory(),agg=context.aggregate(days,carrier),stages=context.receivedStageTotals(days,carrier);
  assert.equal(agg.total,agg.entregues+stages.inRoute+stages.pending);assert.equal(agg.pendentes,stages.inRoute+stages.pending);
 }
 context.state.unit='all';context.state.carrier='pllugo';const days=context.filteredHistory(),agg=context.aggregate(days,'pllugo');context.renderHero(agg,[]);
 assert.equal(get('#hero-total').textContent,'200');assert.equal(get('#hero-entregues').textContent,'115');assert.equal(get('#hero-in-route').textContent,'45');assert.equal(get('#hero-pendentes').textContent,'40');assert.equal(get('#hero-pendentes-sub').textContent,'Aguardam saída em rota');assert.equal(get('#hero-sla').textContent,'57.5');
 assert.equal(JSON.stringify(context.DASH_DATA.history),before);
});
test('período sem recebimentos comprovados não inventa rota e mantém estado sem dados',()=>{
 context.DASH_DATA.history=[];context.state.unit='all';context.state.carrier='imile';const agg=context.aggregate([],'imile');context.renderHero(agg,[]);
 assert.equal(get('#hero-in-route').textContent,'—');assert.equal(get('#hero-pendentes').textContent,'—');assert.equal(get('#hero-sla').textContent,'—');
 const general=html.slice(html.indexOf('id="hero-section"'),html.indexOf('id="executive-kpis"'));assert.match(general,/>Em Rota</);assert.doesNotMatch(general,/Motoristas ativos/);
});
