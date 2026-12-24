import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const code=await readFile('modules/sla/general.js','utf8');
function setup(total=1201){
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,{value:id==='#general-detail-unit'?'all':id==='#general-detail-carrier'?'all':'',textContent:'',innerHTML:'',disabled:false});return elements.get(id)};
 const sheets=[],files=[],requests=[];
 const context={$:get,unitLabel:u=>u,fmt:n=>String(n),workbookReady:async()=>true,
  XLSX:{utils:{book_new:()=>({}),json_to_sheet:data=>data,book_append_sheet:(_b,data,name)=>sheets.push({data,name})},writeFile:(_b,name)=>files.push(name)},
  sb:{generalQuery:async q=>{requests.push(q);return {data:{total,rows:Array.from({length:Math.min(q.limit,total-q.offset)},(_,i)=>({source:'jt',unit:'maua',date:'2026-12-23',order_key:'TEST-'+(i+q.offset),details:{recipient_postal_code:'00123456',declared_value:0,recipient_address:'Endereço de teste'}}))}};}}
 };
 vm.createContext(context);vm.runInContext(code,context);vm.runInContext(`GENERAL_DETAILS={kind:'triage',range:{start:'2026-12-23',end:'2026-12-23'},token:1,total:${total},rows:[]}`,context);return {context,elements,get,sheets,files,requests};
}
test('exportação completa pagina todos os pedidos filtrados e preserva dados e zeros, sem truncar na página visível',async()=>{
 const s=setup();await s.context.generalBulkAction('export');assert.deepEqual(s.requests.map(r=>r.offset),[0,500,1000]);assert.equal(s.files.length,1);assert.equal(s.sheets.find(r=>r.name==='Pedidos').data.length,1201);const first=s.sheets[0].data[0];assert.equal(first.CEP,'00123456');assert.equal(first['Valor declarado'],0);assert.equal(first.Endereço,'Endereço de teste');assert.equal(s.sheets.length,3);
});
test('mudança de quantidade durante exportação bloqueia arquivo incompleto e apresenta erro',async()=>{
 const s=setup();s.context.sb.generalQuery=async()=>({data:{total:1202,rows:[]}});await s.context.generalBulkAction('export');assert.equal(s.files.length,0);assert.match(s.get('#general-detail-message').textContent,/base mudou/);
});
test('triagem usa botão de detalhamento e remove município desconhecido e explicação antiga do painel',()=>{
 const s=setup(0);s.context.state={mode:'geral',carrier:'pllugo'};s.context.escapeHTML=x=>x;s.context.document={createElement:()=>{throw Error('Painel já existe')}};
 s.context.renderGeneralTriage([{jt_received:{by_unit:{maua:{total:8,receipt_audit:{territory_applied:true,raw_total:10,triage:1,unknown:1}}}}}]);
 const html=s.get('#receipt-audit').innerHTML;assert.match(html,/Erro de Triagem/);assert.match(html,/Ver detalhes/);assert.doesNotMatch(html,/Destino a conferir|destinatário em Mauá|<details>/);
});

test('clique no pedido abre tracking limpo e voltar preserva lista, filtros e página; resposta atrasada é ignorada',async()=>{
 const s=setup(51),c=s.context;c.escapeHTML=x=>String(x);c.formatDateTime=x=>x||'—';c.bmTimelineHtml=events=>'TIMELINE:'+events.map(e=>e.event_type).join(',');
 for(const id of ['#general-tracking-back'])s.get(id).focus=()=>{};
 s.get('#general-details').classList={add(){},remove(){}};
 const row={source:'jt',unit:'maua',order_key:'TEST',received_at:'2026-12-23',classification:'unknown',details:{recipient_address:'Test address',recipient_phone:'123',internal_secret:'hidden'}};
 vm.runInContext("GENERAL_DETAILS.page=1;GENERAL_DETAILS.rows=[]",c);c.row=row;vm.runInContext('GENERAL_DETAILS.rows=[row]',c);
 let resolve;c.sb.generalTracking=()=>new Promise(r=>{resolve=r});const pending=c.openGeneralOrder(row);assert.equal(s.get('#general-list-view').hidden,true);assert.match(s.get('#general-tracking-content').innerHTML,/Test address/);assert.doesNotMatch(s.get('#general-tracking-content').innerHTML,/internal_secret|hidden/);
 c.showGeneralList();const before=s.get('#general-tracking-content').innerHTML;resolve({data:{source:'jt',unit:'maua',order_key:'TEST',events:[{event_type:'ofd'}]}});await pending;
 assert.equal(s.get('#general-tracking-content').innerHTML,before);assert.equal(s.get('#general-list-view').hidden,false);assert.equal(vm.runInContext('GENERAL_DETAILS.page',c),1);assert.equal(s.requests.length,0);
 c.sb.generalTracking=async()=>({data:{source:'jt',unit:'maua',order_key:'TEST',total:1,events:[{event_type:'received'}]}});await c.openGeneralOrder(row);assert.match(s.get('#general-tracking-content').innerHTML,/TIMELINE:received/);
 c.sb.generalTracking=async()=>({data:{source:'jt',unit:'rbp',order_key:'TEST',events:[]}});await c.openGeneralOrder(row);assert.match(s.get('#general-tracking-content').innerHTML,/confirmar o histórico/);
});
