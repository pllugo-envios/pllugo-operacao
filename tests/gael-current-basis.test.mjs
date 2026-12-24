import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const code=await readFile('public/modules/sla/assets/gael/gael.config.js','utf8');
function setup(){
 const c={window:{},document:{readyState:'loading',addEventListener(){},querySelector:()=>({textContent:'54,5%'})},state:{mode:'torre',unit:'all',carrier:'anjun'},CURRENT_TOWER:{key:'2026-12-23',error:'',data:{rows:[{date:'2026-12-23',source:'Anjun',unit:'rbp',total:1013,delivered:503,pending:510}]}},CURRENT_RECEIPT_STARTS:{anjun:'2026-12-22'},BASE_CACHE:{},towerReferenceDate:()=> '2026-12-23',operationCarrierMatches:(source,carrier)=>carrier==='pllugo'||source==='Anjun',operationDrivers:rows=>rows.length?[{name:'Ana',dailyHistory:[{date:'2026-12-23',total:1013,delivered:503}]}]:[],operationTotals:rows=>{const total=rows.reduce((n,r)=>n+r.total,0),delivered=rows.reduce((n,r)=>n+r.delivered,0);return {total,delivered,pending:total-delivered,sla:total?Math.round(1000*delivered/total)/10:0};},round1:n=>Math.round(n*10)/10};
 vm.createContext(c);vm.runInContext(code,c);return c;
}
test('Gael na Torre usa a mesma base verificada do painel, sem ler o SLA oculto',()=>{
 const c=setup(),a=c.gaelAgg();assert.equal(a.total,1013);assert.equal(a.entregues,503);assert.equal(a.sla,49.7);assert.equal(c.window.GAEL_CONFIG.data.fields.sla(),49.7);assert.equal(c.gaelBaseHistory(30).length,0);assert.equal(c.gaelDriverDaily('Ana')[0].total,1013);
 c.towerReferenceDate=()=> '2026-12-24';assert.equal(c.gaelAgg().total,0);assert.equal(c.gaelDrivers().length,0);
});
test('Gael na Gestão de Base ignora resumo antigo durante carregamento ou falha',()=>{
 const c=setup();c.state.mode='base';c.BASE_CACHE.summary={eligibleReceivedCount:100,deliveredSameDayCount:80,drivers:[]};assert.equal(c.gaelAgg().sla,80);assert.equal(c.gaelDrivers().length,0);c.BASE_CACHE.loading=true;assert.equal(c.gaelAgg().total,0);c.BASE_CACHE.loading=false;c.BASE_CACHE.error='offline';assert.equal(c.gaelAgg().total,0);
});
