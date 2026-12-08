import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
test('abertura iMile pode esperar o agendador local sem interromper em 45s; consultas normais continuam limitadas',async()=>{
 const timers=new Map(),sent=[],listeners={},parent={postMessage:m=>sent.push(m)};let seq=0,settled=false;
 const scope={URL,Map,Promise,setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},clearTimeout:id=>timers.delete(id),setInterval:()=>0,clearInterval(){},document:{referrer:'https://pllugo-envios.github.io/pllugo-operacao/',querySelector:s=>s==='meta[name=pllugo-channel]'?{content:'test'}:null,getElementById:()=>null,body:{dataset:{},classList:{toggle(){}}}},location:{hash:''},parent,addEventListener:(name,fn)=>listeners[name]=fn,scrollTo(){}};scope.window=scope;
 vm.runInNewContext(await readFile('modules/sla/bridge.js','utf8'),scope);const reply=data=>listeners.message({source:parent,origin:'https://pllugo-envios.github.io',data:{channel:'test',...data}});reply({type:'pllugo-sla-init',user:{id:'admin'}});
 const opening=scope.PllugoMobileLogin.open({flow:'imile-ofd-maua'}).then(()=>settled=true);const ordinary=Promise.resolve(scope.pllugoSlaClient.from('sla_days').select('date'));await new Promise(setImmediate);
 for(const timer of [...timers.values()])if(timer.ms<=60000)timer.fn();await new Promise(setImmediate);assert.equal(settled,false);assert.match((await ordinary).error.message,/demorou/);
 const req=sent.find(m=>m.payload?.mobileOpen);reply({type:'pllugo-sla-result',id:req.id,result:{data:true,error:null}});await opening;assert.equal(settled,true);
});
