// SLA Operação measures dispatch and delivery on the same calendar day.
const SLA_LOADING_REASONS=new Set();
let SLA_LOADING_SHOW=null,SLA_LOADING_LONG=null;
function setSlaLoading(reason,active){
 if(active)SLA_LOADING_REASONS.add(reason);else SLA_LOADING_REASONS.delete(reason);
 const overlay=$('#sla-data-loading');if(!overlay)return;
 const busy=state.mode==='operacao'?SLA_LOADING_REASONS.has('operation'):SLA_LOADING_REASONS.has('history')||SLA_LOADING_REASONS.has('units');
 document.querySelector('main')?.setAttribute('aria-busy',String(busy));
 if(!busy){clearTimeout(SLA_LOADING_SHOW);clearTimeout(SLA_LOADING_LONG);SLA_LOADING_SHOW=null;SLA_LOADING_LONG=null;overlay.hidden=true;return;}
 if(!overlay.hidden||SLA_LOADING_SHOW!==null)return;
 // Avoid a distracting flash when the period is already in memory.
 SLA_LOADING_SHOW=setTimeout(()=>{SLA_LOADING_SHOW=null;overlay.hidden=false;$('#sla-loading-detail').textContent='Preparando o período selecionado.';},160);
 SLA_LOADING_LONG=setTimeout(()=>{$('#sla-loading-detail').textContent='A consulta continua em andamento.';},8000);
}
let OPERATION_CACHE={key:'',data:null,error:'',pending:null,checked:0};
const OPERATION_PERIODS=new Map();
function clearOperationCache(){OPERATION_PERIODS.clear();OPERATION_CACHE={key:'',data:null,error:'',pending:null,checked:0};}
function operationPeriodCache(key){
 let cache=OPERATION_PERIODS.get(key);
 if(!cache){cache={key,data:null,error:'',pending:null,checked:0};OPERATION_PERIODS.set(key,cache);}
 else {OPERATION_PERIODS.delete(key);OPERATION_PERIODS.set(key,cache);}
 while(OPERATION_PERIODS.size>8)OPERATION_PERIODS.delete(OPERATION_PERIODS.keys().next().value);
 return cache;
}
let OPERATION_MODEL=null,OPERATION_PRIORITY_UNIT=null;
function operationRange(){
 let end=saoPauloToday(),start=end;
 if(state.period==='custom')return {start:state.customStart,end:state.customEnd};
 const date=new Date(end+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-(state.period==='yesterday'?1:Math.max(0,Number(state.period)-1)));start=date.toISOString().slice(0,10);if(state.period==='yesterday')end=start;
 return {start,end};
}
function operationRangeKey(){const r=operationRange();return r.start+'|'+r.end;}
function operationTarget(total,delivered){return Math.max(0,Math.ceil(total*TARGET_SLA/100)-delivered);}
function operationTotals(rows){
 const sum={total:0,delivered:0,pending:0,problems:0};
 for(const row of rows){sum.total+=Number(row.total)||0;sum.delivered+=Number(row.delivered)||0;sum.pending+=Number(row.pending)||0;sum.problems+=Number(row.problems)||0;}
 return {...sum,sla:sum.total?round1(100*sum.delivered/sum.total):0,needed:operationTarget(sum.total,sum.delivered),hasData:rows.length>0};
}
function operationCarrierMatches(source,carrier){return carrier==='pllugo'||source===({jt:'J&T',jt_real:'J&T',imile:'iMile',anjun:'Anjun'})[carrier];}
function operationDrivers(rows,carrier){
 const map=new Map();
 for(const row of rows){
  const name=String(row.driver_name||'').trim();if(!name||name==='Sem motorista identificado'||isInternalDriver(name))continue;
  const canonical=normalizeDriverName(name),key=row.unit+'|'+canonical;
  let d=map.get(key);if(!d){d={key,unit:row.unit,name:displayDriverName(name),carrier:carrier==='pllugo'?'Pllugo':row.source,carriers:[],aliases:[],total:0,delivered:0,pendentes:0,problems:0,occurrences:{},dailyHistory:[],activeDates:[]};map.set(key,d);}
  if(!d.carriers.includes(row.source))d.carriers.push(row.source);if(!d.aliases.includes(name))d.aliases.push(name);
  const total=Number(row.total)||0,delivered=Number(row.delivered)||0,pending=Number(row.pending)||0,problems=Number(row.problems)||0;
  d.total+=total;d.delivered+=delivered;d.pendentes+=pending;d.problems+=problems;
  if(!d.activeDates.includes(row.date))d.activeDates.push(row.date);
  let daily=d.dailyHistory.find(h=>h.date===row.date);if(!daily){daily={date:row.date,total:0,delivered:0,pendentes:0,problems:0,sla:0};d.dailyHistory.push(daily);}
  daily.total+=total;daily.delivered+=delivered;daily.pendentes+=pending;daily.problems+=problems;daily.sla=daily.total?round1(100*daily.delivered/daily.total):0;
 }
 return [...map.values()].map(d=>({...d,days:d.activeDates.length,sla:d.total?round1(100*d.delivered/d.total):0,needed:operationTarget(d.total,d.delivered),occurrences:{...(d.problems?{'Ocorrências registradas':d.problems}:{}),...(d.pendentes>d.problems?{'Pendente sem baixa':d.pendentes-d.problems}:{})}})).sort((a,b)=>b.pendentes-a.pendentes||a.sla-b.sla||a.name.localeCompare(b.name,'pt-BR'));
}

function operationPriorityAllocation(drivers,needed){
 const target=Math.max(0,Math.ceil(Number(needed)||0));
 const shares=drivers.map(driver=>({driver,capacity:Math.max(0,Math.floor(Number(driver.pendentes)||0)),assignedToGoal:0,remainder:0}));
 const capacity=shares.reduce((sum,item)=>sum+item.capacity,0),allocatable=Math.min(target,capacity);
 if(capacity&&allocatable){
  for(const item of shares){const quota=allocatable*item.capacity/capacity;item.assignedToGoal=Math.floor(quota);item.remainder=quota-item.assignedToGoal;}
  let remaining=allocatable-shares.reduce((sum,item)=>sum+item.assignedToGoal,0);
  const ranked=[...shares].sort((a,b)=>b.remainder-a.remainder||b.capacity-a.capacity||a.driver.key.localeCompare(b.driver.key,'pt-BR'));
  for(const item of ranked){if(!remaining)break;if(item.assignedToGoal<item.capacity){item.assignedToGoal++;remaining--;}}
 }
 return {drivers:shares.map(item=>({...item.driver,assignedToGoal:item.assignedToGoal})),unallocated:target-allocatable};
}
function buildOperationModel(data,unit,carrier,allowedUnits){
 const allowed=new Set(allowedUnits),all=(data?.rows||[]).filter(r=>allowed.has(r.unit));
 const rows=all.filter(r=>(unit==='all'||r.unit===unit)&&operationCarrierMatches(r.source,carrier));
 const totals=operationTotals(rows),drivers=operationDrivers(rows,carrier);
 const units=(unit==='all'?allowedUnits:[unit]).filter(key=>allowed.has(key)).map(key=>{
  const subset=rows.filter(r=>r.unit===key),value=operationTotals(subset),people=operationDrivers(subset,carrier);
  const clients=['J&T','iMile','Anjun'].filter(source=>subset.some(r=>r.source===source)).map(source=>({source,...operationTotals(subset.filter(r=>r.source===source))}));
  const priorities=operationPriorityAllocation(people.filter(d=>d.total>0&&d.needed>0&&d.pendentes>0),value.needed);
  const unidentified=subset.filter(r=>!String(r.driver_name||'').trim()||String(r.driver_name).trim()==='Sem motorista identificado').reduce((sum,r)=>sum+(Number(r.total)||0),0);
  return {unit:key,...value,clients,...priorities,unidentified};
 });
 return {...totals,drivers,units,activeDrivers:new Set(drivers.map(d=>normalizeDriverName(d.name))).size,routeTotal:totals.total,routeDelivered:totals.delivered,routePending:totals.pending,received:null};
}
function operationBrand(name){return typeof slaBrand==='function'?slaBrand(name):escapeHTML(name);}
function operationNumber(value){return fmt(Number(value)||0);}
function operationPercentage(value){return Number(value).toFixed(1).replace('.',',')+'%';}
function operationModelForCurrentView(){
 if(OPERATION_CACHE.key!==operationRangeKey()||!OPERATION_CACHE.data)return null;
 return buildOperationModel(OPERATION_CACHE.data,state.unit,state.carrier,window.pllugoSlaScope?.units||['maua','maua2','rbp']);
}
function operationUnitPriority(unit){
 const status=!unit.hasData||!unit.total?'neutral':unit.needed?'attention':'on-target';
 const label=status==='attention'?'Meta pendente':status==='on-target'?'Meta atingida':'Sem operação';
 const detail=!unit.hasData?'Aguardando relatório':!unit.total?'Sem saídas no período':unit.needed?`Faltam ${operationNumber(unit.needed)} entregas para 95% · ${operationNumber(unit.drivers.length)} motorista(s) em atenção`:'Unidade dentro da meta de 95%';
 const icon=status==='on-target'?'<path d="m7 12 3 3 7-7"/>':status==='attention'?'<path d="M12 7v6m0 3v1"/>':'<path d="M8 12h8"/>';
 return `<button type="button" class="op-unit-priority ${status}" data-op-priority="${escapeHTML(unit.unit)}" aria-label="Ver prioridades de ${escapeHTML(unitLabel(unit.unit))}: ${label}"><span class="op-unit-priority-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/>${icon}</svg></span><span class="op-unit-priority-copy"><span class="op-unit-priority-heading"><strong>Prioridades do dia</strong><small>${label}</small></span><span class="op-unit-priority-summary">${detail}</span></span><svg class="op-unit-priority-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`;
}
function renderOperationUnitCards(model){
 const box=$('#operation-units');if(!box)return;box.dataset.count=String(model.units.length);box.dataset.clients=model.units.length===1?String(model.units[0].clients.length):'';
 box.innerHTML=model.units.map(u=>`<article class="op-unit-card"><div class="op-unit-head"><strong>${escapeHTML(unitLabel(u.unit))}</strong><span style="color:${u.hasData?slaCategory(u.sla).color:'var(--gray-400)'}">${u.hasData&&u.total?operationPercentage(u.sla):'—'}</span></div><div class="op-unit-totals"><span>Em rota<strong>${u.hasData?operationNumber(u.total):'—'}</strong></span><span>Entregues<strong>${u.hasData?operationNumber(u.delivered):'—'}</strong></span><span>Para a meta<strong>${u.hasData?operationNumber(u.needed):'—'}</strong></span></div>${u.unidentified?`<p class="op-unidentified">${operationNumber(u.unidentified)} pedido(s) sem motorista identificado</p>`:""}${operationUnitPriority(u)}<div class="op-client-list">${u.clients.length?u.clients.map(c=>`<div class="op-client-row"><span class="op-client-brand">${operationBrand(c.source)}</span><span><small>Em rota</small><b>${operationNumber(c.total)}</b></span><span><small>Entregues</small><b>${operationNumber(c.delivered)}</b></span><strong style="color:${slaCategory(c.sla).color}">${c.total?operationPercentage(c.sla):'—'}</strong></div>`).join(''):'<p class="op-no-data">Nenhum relatório neste período.</p>'}</div></article>`).join('');
}
function renderOperationDataStatus(error,loading,hasData){
 const banner=$('#data-quality-banner'),title=$('#data-quality-title'),text=$('#data-quality-text'),pill=$('#data-quality-pill');if(!banner)return;
 banner.hidden=false;banner.dataset.clean=String(!error&&(loading||hasData));banner.className='control-status'+(error||!loading&&!hasData?' warn':'');
 title.textContent=error?'Não foi possível consultar a operação':loading&&!hasData?'Consultando a operação…':hasData?'':'Sem dados para o período';
 text.textContent=error?(hasData?'Exibindo a última consulta deste período. ':'')+error:hasData?'':'Escolha outro período ou importe os relatórios da unidade.';
 pill.textContent=error?'REVISAR':loading?'CONSULTANDO':hasData?'CONSULTADO':'SEM DADOS';
 $('#operation-retry').hidden=!error;
}
function renderOperationDashboard(force=false){
 const range=operationRange(),key=range.start+'|'+range.end;
 if(OPERATION_CACHE.key!==key)OPERATION_CACHE=operationPeriodCache(key);
 const cache=OPERATION_CACHE;
 if(!cache.pending&&(force||!cache.data&&!cache.error||Date.now()-cache.checked>60000)){
  cache.error='';
  cache.pending=Promise.resolve().then(()=>{if(!sb?.operationSummary)throw Error('Reabra o app para carregar a operação.');return sb.operationSummary(range.start,range.end);}).then(result=>{if(result.error)throw Error(result.error.message||'Consulta indisponível.');if(result.data?.start!==range.start||result.data?.end!==range.end||!Array.isArray(result.data.rows))throw Error('A consulta retornou outro período.');cache.data=result.data;}).catch(error=>{cache.error=error.message||'Atualize para tentar novamente.';}).finally(()=>{cache.pending=null;cache.checked=Date.now();if(OPERATION_CACHE===cache&&state.mode==='operacao')renderOperationDashboard();});
 }
 setSlaLoading('operation',!!cache.pending);
 OPERATION_MODEL=operationModelForCurrentView();
 const model=OPERATION_MODEL||buildOperationModel({rows:[]},state.unit,state.carrier,window.pllugoSlaScope?.units||['maua','maua2','rbp']);
 const hasData=model.hasData,ready=!!cache.data;
 $('#day-count').textContent=ready?String(Math.round((Date.parse(range.end)-Date.parse(range.start))/86400000)+1):'—';
 $('#window-info').textContent=range.start===range.end?range.start.slice(5):range.start.slice(5)+' – '+range.end.slice(5);
 renderOperationDataStatus(cache.error,!!cache.pending,hasData);
 $('#operation-sla').textContent=hasData&&model.total?model.sla.toFixed(1).replace('.',','):'—';
 $('#operation-score').style.color=hasData?slaCategory(model.sla).color:'var(--gray-400)';
 $('#operation-pill').textContent=!hasData?'Aguardando dados':!model.total?'Sem saídas no período':model.needed?'Abaixo da meta':'Meta atingida';
 $('#operation-pill').className='hero-status-pill '+(!hasData?'':model.needed?'crit':'ok');
 $('#operation-score-text').textContent='Entregas concluídas no mesmo dia da saída em rota.';
 for(const [id,value] of [['operation-route',model.total],['operation-done',model.delivered],['operation-pending',model.pending],['operation-driver-count',model.activeDrivers],['operation-needed',model.needed]])$("#"+id).textContent=hasData?operationNumber(value):'—';
 $('#operation-gap').textContent=hasData&&model.total?(model.sla>=TARGET_SLA?'+':'')+(model.sla-TARGET_SLA).toFixed(1).replace('.',',')+' p.p.':'—';
 $('#operation-gap').style.color=model.needed?'var(--pllugo-red)':'#168454';
 $('#operation-needed-sub').textContent=!hasData?'Aguardando relatório':model.needed?'entregas para chegar a 95%':model.total?'Meta atingida':'Sem saídas no período';
 $('#operation-pending-sub').textContent='Sem entrega concluída no dia da rota';
 renderOperationUnitCards(model);
 if(ready){const drivers=model.drivers;renderRanking(searchedDrivers(drivers));renderIndividualList(searchedDrivers(drivers));renderOfensores(drivers);renderCauses({total:model.total},drivers);if(state.selectedDriver)showDriverDetail();}
 else $('#driver-body').innerHTML='<tr><td colspan="10" class="op-no-data">'+(cache.error?'Não foi possível carregar os motoristas.':'Consultando os motoristas…')+'</td></tr>';
}
function renderOperationPriorityDialog(){
 const unit=OPERATION_MODEL?.units.find(u=>u.unit===OPERATION_PRIORITY_UNIT);if(!unit)return;
 $('#op-priority-title').textContent=unitLabel(unit.unit);
 $('#op-priority-description').textContent='Meta da unidade distribuída proporcionalmente às pendências de cada motorista.';
 $('#op-priority-totals').innerHTML=[['Em rota',unit.total],['Entregues',unit.delivered],['Para a meta',unit.needed]].map(([label,value])=>`<div><span>${label}</span><strong>${operationNumber(value)}</strong></div>`).join('');
 const search=normalizeDriverName($('#op-priority-search').value||'');
 const drivers=unit.drivers.filter(d=>!search||normalizeDriverName(d.name).includes(search));
 $('#op-priority-drivers').innerHTML=drivers.length?drivers.map(d=>`<article class="op-risk-driver"><div class="op-risk-name"><strong>${escapeHTML(d.name)}</strong><span>${d.carriers.map(operationBrand).join(' ')}</span></div><div class="op-risk-values"><span>Em rota<b>${operationNumber(d.total)}</b></span><span>Entregues<b>${operationNumber(d.delivered)}</b></span><span>Pendentes<b>${operationNumber(d.pendentes)}</b></span><span>Parte da meta<b>${operationNumber(d.assignedToGoal)}</b></span></div></article>`).join(''):'<div class="op-priority-empty">'+(search?'Nenhum motorista encontrado.':'Nenhum motorista abaixo da meta com pendência na rota.')+'</div>';
 $('#op-priority-unallocated').textContent=unit.unallocated?`${operationNumber(unit.unallocated)} entregas da meta excedem as pendências dos motoristas em atenção. Confira as demais rotas e os pedidos sem motorista identificado.`:'';
}
function openOperationPriority(unit){
 OPERATION_PRIORITY_UNIT=unit;$('#op-priority-search').value='';renderOperationPriorityDialog();const dialog=$('#operation-priority-modal');if(!dialog.open)dialog.showModal();
}
if(typeof document!=='undefined'){
 document.addEventListener('click',event=>{
  const priority=event.target.closest('[data-op-priority]');if(priority){openOperationPriority(priority.dataset.opPriority);return;}
 });
 $('#operation-priority-modal')?.addEventListener('click',event=>{if(event.target===event.currentTarget)event.currentTarget.close();});
 $('#op-priority-close')?.addEventListener('click',()=>$('#operation-priority-modal').close());
 $('#op-priority-search')?.addEventListener('input',renderOperationPriorityDialog);
 $('#operation-retry')?.addEventListener('click',()=>renderOperationDashboard(true));
 setInterval(()=>{if(state.mode==='operacao'&&document.visibilityState!=='hidden')renderOperationDashboard();},60000);
}
