// Sandboxed module: session tokens and database credentials stay in the host.
(() => {
 const hostOrigin=new URL(document.querySelector('base')?.href||document.referrer).origin,channel=document.querySelector('meta[name=pllugo-channel]')?.content||location.hash.slice(1),pending=new Map();let seq=0,identity=null,readyResolve,currentSelected=null;
 const ready=new Promise(resolve=>{readyResolve=resolve});
 const queue=[];let active=0;
 function pump(){while(active<4&&queue.length){active++;queue.shift()()}}
 function request(payload){return ready.then(()=>new Promise(resolve=>{queue.push(()=>{const id=++seq;let settled=false;const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);pending.delete(id);active--;resolve(value);pump()},timer=setTimeout(()=>finish({data:null,error:{message:'O serviço demorou a responder. Tente novamente.'}}),payload.mobileOpen?(String(payload.mobileOpen.flow).startsWith('imile-')?1080000:180000):45000);pending.set(id,finish);parent.postMessage({type:'pllugo-sla-request',channel,id,payload},hostOrigin)});pump()}))}
 addEventListener('message',event=>{if(event.source!==parent||event.origin!==hostOrigin||event.data?.channel!==channel)return;const m=event.data;if(m.type==='pllugo-sla-init'){identity=m.user;window.pllugoSlaScope=m.scope||{isAdmin:false,units:[],labels:[]};applyScope();mountFixedControls();readyResolve();if(typeof selectMode==='function')navigate(m.view)}if(m.type==='pllugo-sla-motor')document.getElementById('btn-robot')?.click();if(m.type==='pllugo-sla-mobile-closed'){if(typeof refreshRobotPanel==='function')void refreshRobotPanel();if(typeof refreshDashboardFromRobot==='function')void refreshDashboardFromRobot()}if(m.type==='pllugo-sla-result'){pending.get(m.id)?.(m.result);pending.delete(m.id)}if(m.type==='pllugo-sla-navigate')navigate(m.view)});
 function mountFixedControls(){
  const filters=document.querySelector('.filters'),clients=document.querySelector('.carrier-tabs');
  if(filters&&clients&&!document.querySelector('.sla-fixed-filters')){const bar=document.createElement('div');bar.className='sla-fixed-filters';filters.before(bar);bar.append(filters,clients);const resize=()=>document.documentElement.style.setProperty('--sla-fixed-height',Math.ceil(bar.getBoundingClientRect().height)+'px');resize();if(typeof ResizeObserver!=='undefined')new ResizeObserver(resize).observe(bar);}
  const panel=document.getElementById('robot-panel');if(panel&&panel.parentElement!==document.body)document.body.append(panel);
  if(document.body.dataset.headerBound)return;document.body.dataset.headerBound='true';
  let last='';const publish=()=>{const badge=document.getElementById('robot-badge'),motor=typeof robotHasAccess!=='undefined'&&robotHasAccess;const data={type:'pllugo-sla-header',channel,text:document.getElementById('last-update')?.textContent||'Carregando…',motor,attention:!!badge&&badge.style.display!=='none',warning:badge?.style.backgroundColor==='rgb(217, 131, 9)',title:badge?.title||'Motor de dados'};const key=JSON.stringify(data);if(key!==last){last=key;parent.postMessage(data,hostOrigin)}};
  for(const id of ['last-update','robot-badge','robot-menu']){const el=document.getElementById(id);if(el)new MutationObserver(publish).observe(el,{childList:true,subtree:true,attributes:true,characterData:true});}publish();
 }
 function applyScope(){
  const scope=window.pllugoSlaScope,units=scope.units||[];
  for(const id of ['unit-filter','bm-filter-unit']){const select=document.getElementById?.(id);if(!select)continue;for(const option of [...select.options]){if(option.value==='all'){option.textContent=scope.allUnits?'Todas as unidades':'Unidades permitidas';if(units.length===1)option.remove()}else if(!units.includes(option.value)&&!(scope.isAdmin&&option.value==='none'))option.remove()}select.value=units.length===1?units[0]:'all'}
  if(typeof state!=='undefined')state.unit=units.length===1?units[0]:'all';
  if(typeof BM!=='undefined')BM.filters.unit=units.length===1?units[0]:'all';
 }
 function navigate(view){let mode=String(view||'SLA:geral').replace('SLA:','');if(mode==='driver'&&!window.pllugoSlaScope?.isAdmin)mode='geral';if(mode===currentSelected)return;currentSelected=mode;const driver=mode==='driver';document.body.classList.toggle('driver-only',driver);if(!driver&&typeof selectMode==='function')selectMode(mode);if(driver&&typeof window.pllugoDriverInit==='function')window.pllugoDriverInit();window.scrollTo(0,0)}
 class Query {
  constructor(schema,table){this.q={schema,table,op:'select',columns:'*',filters:[],orders:[],limit:1000,offset:0}}
  select(columns='*'){this.q.columns=columns;this.q.returning=true;return this}
  summary(kind){this.q.summary=kind;return this}
  range(from,to){this.q.offset=from;this.q.limit=to-from+1;return this}
  limit(limit){this.q.limit=limit;return this}
  order(column,options={}){this.q.orders.push({column,...options});return this}
  filter(column,op,value){this.q.filters.push({column,op,value});return this}
  eq(c,v){return this.filter(c,'eq',v)} neq(c,v){return this.filter(c,'neq',v)} gte(c,v){return this.filter(c,'gte',v)} lte(c,v){return this.filter(c,'lte',v)} gt(c,v){return this.filter(c,'gt',v)} lt(c,v){return this.filter(c,'lt',v)} in(c,v){return this.filter(c,'in',v)} is(c,v){return this.filter(c,'is',v)} like(c,v){return this.filter(c,'like',v)}
  insert(rows){this.q.op='insert';this.q.rows=Array.isArray(rows)?rows:[rows];return this}
  upsert(rows,options={}){this.insert(rows);this.q.op='upsert';this.q.conflict=options.onConflict;return this}
  update(row){this.q.op='update';this.q.rows=[row];return this}
  delete(){this.q.op='delete';return this}
  single(){this.q.single='required';return this} maybeSingle(){this.q.single='optional';return this}
  then(resolve,reject){return request(this.q).then(resolve,reject)}
 }
 const schema=name=>({from:table=>new Query(name,table),rpc:(rpc,args={})=>request({schema:name,rpc,args})});
 window.pllugoSlaClient={...schema('public'),schema,operationSummary:(start,end)=>request({schema:'public',table:'operational_orders',op:'select',filters:[],orders:[],summary:'operation',operation:{start,end}}),auth:{getSession:async()=>{await ready;return {data:{session:{user:identity}}}},getUser:async()=>{await ready;return {data:{user:identity}}},onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null}),signInWithPassword:async()=>({error:{message:'Entre pelo app Pllugo.'}})}};
 window.pllugoSlaClient.receivedSummary=(start,end)=>request({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'received',received:{start,end,includeImile:true,includeJt:true,territory:true}});
 window.pllugoSlaClient.generalQuery=general=>request({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'general',general});
 window.pllugoSlaClient.generalTracking=tracking=>request({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'tracking',tracking});
 window.pllugoSlaClient.inventory=inventory=>request({schema:'public',table:'orders',op:'select',filters:[],orders:[],summary:'inventory',inventory});
 window.pllugoSlaClient.operationDriverOrders=(date,driver)=>request({schema:'public',table:'operational_orders',op:'select',filters:[],orders:[],summary:'operation',operation:{start:date,end:date,driver}});
 window.pllugoSlaClient.towerSummary=(start,end)=>request({schema:'public',table:'operational_orders',op:'select',filters:[],orders:[],summary:'operation',operation:{start,end,observations:true}});
 window.pllugoSlaReady=ready;
 window.pllugoCopyOrders=async text=>{const result=await request({copyOrders:text});if(result.error)throw Error(result.error.message||'Copie a lista selecionada.');return result.data;};
 window.pllugoExportDriverReport=async report=>{
  const result=await request({driverReport:report});
  if(result.error)throw Error(result.error.message||'Não foi possível gerar as imagens.');
  return result.data;
 };
 window.pllugoMobileTransport=async(path,body)=>{
  const result=await request({mobileControl:{path,body}});
  if(result.error||!result.mobileResponse)throw Error(result.error?.message||'Controle indisponível.');
  const r=result.mobileResponse;return new Response(r.body,{status:r.status,headers:{'Content-Type':r.contentType,...(r.rect?{'X-Control-Rect':r.rect}:{})}});
 };
 window.PllugoMobileLogin={open:async options=>{
  const result=await request({mobileOpen:{flow:options.flow}});
  if(result.error)throw Error(result.error.message);
 },close:()=>{}};
 window.pllugoSlaSelected=mode=>{currentSelected=mode;parent.postMessage({type:'pllugo-sla-view',channel,view:'SLA:'+mode},hostOrigin)};
 const announce=()=>parent.postMessage({type:'pllugo-sla-ready',channel},hostOrigin);announce();const timer=setInterval(announce,300);ready.then(()=>clearInterval(timer));
})();
