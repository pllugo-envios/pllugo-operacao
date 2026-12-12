import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {includeAnjun} from '../scripts/build-sla-anjun.mjs';

const bundle=await build({entryPoints:['lib/sla-driver-report.ts'],bundle:true,write:false,platform:'node',format:'esm',packages:'external'});
const compiled=bundle.outputFiles[0].text;
const {parseSlaDriverReport}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const imageBundle=await build({entryPoints:['lib/sla-driver-report-image.ts'],bundle:true,write:false,platform:'node',format:'esm',packages:'external'});
const {layoutDriverReportImages}=await import('data:text/javascript;base64,'+Buffer.from(imageBundle.outputFiles[0].text).toString('base64'));
const scope={units:['rbp'],isAdmin:false};
const row={name:'João da Conceição',carrier:'J&T',carriers:['J&T'],total:100,delivered:83,pendentes:17,days:9,impact:17,status:'Crítico'};
const input={unit:'rbp',carrier:'jt_real',start:'2026-11-01',end:'2026-11-30',search:'',summary:{routeTotal:100,routeDelivered:83,routePending:17,activeDrivers:1,received:null,sla:99},drivers:[row]};

test('ofensores recalcula elegibilidade, ordena pendências e mantém todos os nomes em imagem única',()=>{
 const drivers=[{...row,name:'Maior pendência',total:1000,delivered:899,pendentes:101},{...row,name:'Menor SLA',total:100,delivered:20,pendentes:80},{...row,name:'Na meta',delivered:95,pendentes:5},{...row,name:'Pouco volume',total:4,delivered:0,pendentes:4}];
 const report=parseSlaDriverReport({...input,kind:'offenders',drivers,summary:{routeTotal:1204,routeDelivered:1014,routePending:190,activeDrivers:4,received:null}},scope);
 assert.equal(report.kind,'offenders');assert.equal(report.drivers.length,2);const layout=layoutDriverReportImages(report,(value,size)=>value.length*size*.5);assert.deepEqual(layout.pages[0].rows.map(r=>r.driver.name),['Maior pendência','Menor SLA']);assert.equal(layout.widths.length,6);assert.equal(layout.widths.reduce((a,b)=>a+b,0),1488);
 assert.throws(()=>parseSlaDriverReport({...input,kind:'invalid'},scope),/Tipo/);assert.throws(()=>parseSlaDriverReport({...input,kind:'offenders',drivers:[{...row,delivered:95,pendentes:5}]},scope),/Nenhum motorista com SLA/);
 const many=Array.from({length:40},(_,i)=>({...row,name:'Ofensor '+i,delivered:70,pendentes:30})),complete=parseSlaDriverReport({...input,kind:'offenders',drivers:many,summary:{routeTotal:4000,routeDelivered:2800,routePending:1200,activeDrivers:40,received:null}},scope);
 assert.equal(layoutDriverReportImages(complete,(value,size)=>value.length*size*.5).pages[0].rows.length,40);
});

test('relatório valida unidade e totais, calcula SLA ponderado e projeta somente as colunas solicitadas',()=>{
 const report=parseSlaDriverReport(input,scope);assert.equal(report.unitLabel,'Ribeirão Pires');assert.equal(report.carrierLabel,'J&T');assert.equal(report.summary.sla,83);assert.equal(report.drivers[0].sla,83);
 assert.deepEqual(Object.keys(report.drivers[0]),['name','client','total','delivered','pending','sla']);
 for(const invalid of [{...input,unit:'maua'},{...input,start:'2026-11-31'},{...input,end:'2026-10-01'},{...input,summary:{...input.summary,routePending:18}},{...input,drivers:[{...row,total:2,delivered:3,pendentes:0}]},{...input,drivers:[{...row,total:1.5}]}])assert.throws(()=>parseSlaDriverReport(invalid,scope));
 assert.throws(()=>parseSlaDriverReport(input,{units:[]}),/permitida/);
 assert.throws(()=>parseSlaDriverReport({...input,drivers:[]},scope),/Nenhum motorista/);
 assert.throws(()=>parseSlaDriverReport({...input,drivers:Array(5001).fill(row)},scope),/5.000/);
 const multi=parseSlaDriverReport({...input,unit:'all',carrier:'pllugo',drivers:[{...row,carrier:'Pllugo',carriers:['J&T','iMile']}]},{units:['maua','rbp']});assert.ok(multi.unitLabel.includes('Mauá'));assert.ok(!multi.unitLabel.includes('Todas'));assert.equal(multi.drivers[0].client,'J&T / iMile');
});

test('JPEG exige coorte diária: entregues e pendentes fecham a rota sem inflar o SLA',()=>{
 for(const basis of ['same_day_route','movements']){
  const report=parseSlaDriverReport({...input,basis},scope);
  assert.equal(report.basis,'same_day_route');assert.equal(report.summary.sla,83);assert.equal(report.summary.pending,17);assert.equal(report.drivers[0].delivered,83);
  assert.throws(()=>parseSlaDriverReport({...input,basis,drivers:[{...row,delivered:120,pendentes:10}],summary:{routeTotal:100,routeDelivered:120,routePending:10,activeDrivers:1}},scope),/Totais do motorista/);
  assert.throws(()=>parseSlaDriverReport({...input,basis,drivers:[{...row,pendentes:18}]},scope),/Totais do motorista/);
  assert.throws(()=>parseSlaDriverReport({...input,basis,summary:{...input.summary,routeDelivered:120,routePending:10}},scope),/Totais da operação/);
  assert.throws(()=>parseSlaDriverReport({...input,basis,summary:{...input.summary,routePending:18}},scope),/Totais da operação/);
 }
});

test('JPEG aceita uma pessoa em duas unidades, preserva ambas as linhas e mantém a contagem única de ofensores',()=>{
 const drivers=[{...row,name:'Diego Almeida · Mauá · Unidade 1',total:100,delivered:70,pendentes:30},{...row,name:'Diego Almeida · Mauá · Unidade 2',total:100,delivered:60,pendentes:40}];
 const values={...input,unit:'all',carrier:'pllugo',basis:'same_day_route',drivers,summary:{routeTotal:200,routeDelivered:130,routePending:70,activeDrivers:1}};
 const report=parseSlaDriverReport(values,{isAdmin:true,units:[]});assert.equal(report.people,1);assert.equal(report.summary.activeDrivers,1);assert.equal(report.drivers.length,2);
 const offenders=parseSlaDriverReport({...values,kind:'offenders'},{isAdmin:true,units:[]});assert.equal(offenders.people,1);assert.equal(offenders.drivers.length,2);
 assert.throws(()=>parseSlaDriverReport({...values,drivers:[drivers[0],{...drivers[1],name:'Outra pessoa · Mauá · Unidade 2'}]},{isAdmin:true,units:[]}),/Totais da operação/);
});

test('imagem única inclui todos os motoristas, ajusta a fonte e ordena SLA crescente sem alterar os dados',()=>{
 const drivers=Array.from({length:151},(_,i)=>({...row,name:'Motorista '+String(i+1).padStart(3,'0')+' - João Antônio da Conceição de Freitas'}));
 const inputReport={...input,drivers,summary:{routeTotal:15100,routeDelivered:12533,routePending:2567,activeDrivers:151,received:16000}},before=structuredClone(inputReport);
 const report=parseSlaDriverReport(inputReport,scope),layout=layoutDriverReportImages(report,(value,size)=>value.length*size*.5);
 assert.equal(layout.pages.length,1);assert.equal(layout.pages[0].rows.length,151);assert.ok(layout.pages[0].height<=10000);assert.ok(layout.bodySize<26);
 const indices=layout.pages.flatMap(p=>p.rows.map(r=>r.index));assert.deepEqual(indices,Array.from({length:151},(_,i)=>i));assert.deepEqual(inputReport,before);
 const searched=layoutDriverReportImages({...report,search:'Motorista com nome composto para testar o filtro'},(value,size)=>value.length*size*.5);assert.ok(searched.header>layout.header);
 const mixed=parseSlaDriverReport({...input,drivers:[{...row,name:'Alto',delivered:99,pendentes:1},{...row,name:'Baixo',delivered:10,pendentes:90},{...row,name:'Médio',delivered:50,pendentes:50}],summary:{routeTotal:300,routeDelivered:159,routePending:141,activeDrivers:3,received:null}},scope);
 const ordered=layoutDriverReportImages(mixed,(value,size)=>value.length*size*.5);assert.deepEqual(ordered.pages[0].rows.map(r=>r.driver.name),['Baixo','Médio','Alto']);
 const bySla=layoutDriverReportImages({...mixed,drivers:[{name:'SLA maior',client:'J&T',total:1000,delivered:900,pending:100,sla:90},{name:'SLA menor',client:'J&T',total:100,delivered:10,pending:90,sla:10}]},(value,size)=>value.length*size*.5);assert.deepEqual(bySla.pages[0].rows.map(r=>r.driver.name),['SLA menor','SLA maior']);

});

const html=includeAnjun(await readFile('modules/sla/source.html','utf8')),code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0],tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['isInternalDriver','mergePllugo','jtRouteSummary','jtRouteSourceForDay','sourceForDay','operationalSourceForDay','operationalMetrics','driversForCarrier','driversForCurrentView','searchedDrivers','sortDrivers','operationDriverReport','renderOfensores'];
const fixture={round1:n=>Math.round(n*10)/10,normalizeDriverName:s=>s.toLowerCase(),displayDriverName:s=>s,extractOccurrenceMap:()=>({}),TARGET_SLA:95,saoPauloToday:()=> '2026-12-01',state:{unit:'rbp',carrier:'jt_real',mode:'operacao',period:'yesterday',sort:{col:'name',dir:'asc'}}};
vm.createContext(fixture);vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),fixture);

test('download segue busca e período, ordena SLA crescente e exclui contas internas sem limitar aos 100 da tela',()=>{
 const drivers=Array.from({length:151},(_,i)=>({...row,name:'Motorista '+String(151-i).padStart(3,'0')}));drivers.push({...row,name:'Rafael Romão Silva'},{...row,name:'Vanda Almeida'});
 fixture.filteredHistory=()=>[{date:'2026-11-30',jt:{drivers}}];let search='';fixture.$=()=>({value:search});
 let report=fixture.operationDriverReport();assert.equal(report.start,'2026-11-30');assert.equal(report.end,'2026-11-30');assert.equal(report.drivers.length,151);assert.equal(report.drivers[0].name,'Motorista 001');assert.equal(report.summary.routeTotal,15300);assert.ok(report.drivers.every(d=>!fixture.isInternalDriver(d.name)));
 search='Motorista 001';report=fixture.operationDriverReport();assert.equal(report.drivers.length,1);assert.equal(report.summary.routeTotal,15300);assert.equal(report.search,search);
 fixture.state.period='custom';fixture.state.customStart='2026-11-01';fixture.state.customEnd='2026-11-30';report=fixture.operationDriverReport();assert.equal(report.start,'2026-11-01');
 fixture.state.period=7;report=fixture.operationDriverReport();assert.equal(report.start,'2026-11-25');assert.equal(report.end,'2026-12-01');
 search='Sem resultado';assert.throws(()=>fixture.operationDriverReport(),/Nenhum motorista/);
});

test('exportação de ofensores usa filtros e todos os elegíveis, sem herdar busca oculta de motoristas',()=>{
 const drivers=[{...row,name:'Maior pendência',total:1000,delivered:899,pendentes:101},{...row,name:'Menor SLA',delivered:20,pendentes:80},{...row,name:'Na meta',delivered:95,pendentes:5},{...row,name:'Rafael Romão Silva'}];
 fixture.state.period=1;fixture.filteredHistory=()=>[{date:'2026-12-01',jt:{drivers}}];fixture.$=()=>({value:'Nome invisível nesta aba'});
 const report=fixture.operationDriverReport('offenders');assert.equal(report.kind,'offenders');assert.equal(report.search,'');assert.deepEqual(Array.from(report.drivers,d=>d.name),['Maior pendência','Menor SLA']);assert.equal(report.unit,'rbp');assert.equal(report.carrier,'jt_real');assert.equal(report.start,'2026-12-01');
});

test('tela e JPEG exigem as duas condições estritas: 90% ou 20 pendentes ficam fora',()=>{
 const drivers=[{...row,name:'Elegível 89,9',total:1000,delivered:899,pendentes:101,sla:89.9},{...row,name:'Limite 90',total:1000,delivered:900,pendentes:100,sla:90},{...row,name:'Limite 20',delivered:80,pendentes:20,sla:80},{...row,name:'Elegível 21',delivered:79,pendentes:21,sla:79}];
 const report=parseSlaDriverReport({...input,kind:'offenders',drivers,summary:{routeTotal:2200,routeDelivered:1958,routePending:242,activeDrivers:4,received:null}},scope);
 assert.deepEqual(report.drivers.map(d=>d.name),['Elegível 89,9','Elegível 21']);
 const elements={};fixture.$=id=>elements[id]??=( {} );Object.assign(fixture,{escapeHTML:s=>s,carrierClass:()=>'',fmt:String,fmtPct:n=>n+'%'});fixture.renderOfensores(drivers);
 assert.equal(elements['#ofensor-count'].textContent,2);assert.match(elements['#ofensores-grid'].innerHTML,/Elegível 89,9/);assert.match(elements['#ofensores-grid'].innerHTML,/Elegível 21/);assert.doesNotMatch(elements['#ofensores-grid'].innerHTML,/Limite 90|Limite 20/);
 fixture.filteredHistory=()=>[{date:'2026-12-01',jt:{drivers}}];fixture.$=()=>({value:''});assert.deepEqual(Array.from(fixture.operationDriverReport('offenders').drivers,d=>d.name),['Elegível 89,9','Elegível 21']);
});
