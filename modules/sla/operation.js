// SLA Operação owns its movement model; SLA Geral keeps its existing cohort model.
let OPERATION_CACHE={key:'',data:null,error:'',pending:null,checked:0};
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
  let d=map.get(key);if(!d){d={key,unit:row.unit,name:displayDriverName(name),carrier:carrier==='pllugo'?'Pllugo':row.source,carriers:[],total:0,delivered:0,pendentes:0,problems:0,occurrences:{},dailyHistory:[],activeDates:[]};map.set(key,d);}
  if(!d.carriers.includes(row.source))d.carriers.push(row.source);
  const total=Number(row.total)||0,delivered=Number(row.delivered)||0,pending=Number(row.pending)||0,problems=Number(row.problems)||0;
  d.total+=total;d.delivered+=delivered;d.pendentes+=pending;d.problems+=problems;
  if(!d.activeDates.includes(row.date))d.activeDates.push(row.date);
  let daily=d.dailyHistory.find(h=>h.date===row.date);if(!daily){daily={date:row.date,total:0,delivered:0,pendentes:0,problems:0,sla:0};d.dailyHistory.push(daily);}
  daily.total+=total;daily.delivered+=delivered;daily.pendentes+=pending;daily.problems+=problems;daily.sla=daily.total?round1(100*daily.delivered/daily.total):0;
 }
 return [...map.values()].map(d=>({...d,days:d.activeDates.length,sla:d.total?round1(100*d.delivered/d.total):0,needed:operationTarget(d.total,d.delivered),occurrences:{...(d.problems?{'Ocorrências registradas':d.problems}:{}),...(d.pendentes>d.problems?{'Pendente sem baixa':d.pendentes-d.problems}:{})}})).sort((a,b)=>b.pendentes-a.pendentes||a.sla-b.sla||a.name.localeCompare(b.name,'pt-BR'));
}
function operationSuggestions(drivers,needed){
 const candidates=drivers.filter(d=>d.total>0&&d.needed>0&&d.pendentes>0).map(d=>({...d,capacity:Math.min(d.needed,d.pendentes)}));
 const capacity=candidates.reduce((n,d)=>n+d.capacity,0),budget=Math.min(needed,capacity);
 const allocations=candidates.map(d=>{const exact=capacity?budget*d.capacity/capacity:0;return {...d,suggested:Math.floor(exact),fraction:exact-Math.floor(exact)};});
 let left=budget-allocations.reduce((n,d)=>n+d.suggested,0);
 const ordered=[...allocations].sort((a,b)=>b.fraction-a.fraction||b.capacity-a.capacity||a.name.localeCompare(b.name,'pt-BR'));
 for(const d of ordered)if(left>0&&d.suggested<d.capacity){d.suggested++;left--;}
 return {drivers:allocations.sort((a,b)=>b.suggested-a.suggested||b.needed-a.needed||b.pendentes-a.pendentes),suggested:budget,unallocated:Math.max(0,needed-budget)};
}
function buildOperationModel(data,unit,carrier,allowedUnits){
 const allowed=new Set(allowedUnits),all=(data?.rows||[]).filter(r=>allowed.has(r.unit));
 const rows=all.filter(r=>(unit==='all'||r.unit===unit)&&operationCarrierMatches(r.source,carrier));
 const totals=operationTotals(rows),drivers=operationDrivers(rows,carrier);
 const units=(unit==='all'?allowedUnits:[unit]).filter(key=>allowed.has(key)).map(key=>{
  const subset=rows.filter(r=>r.unit===key),value=operationTotals(subset),people=operationDrivers(subset,carrier);
  const clients=['J&T','iMile','Anjun'].filter(source=>subset.some(r=>r.source===source)).map(source=>({source,...operationTotals(subset.filter(r=>r.source===source))}));
  return {unit:key,...value,clients,drivers:people,...operationSuggestions(people,value.needed)};
 });
 return {...totals,drivers,units,activeDrivers:drivers.length,routeTotal:totals.total,routeDelivered:totals.delivered,routePending:totals.pending,received:null};
}
function operationBrand(name){return typeof slaBrand==='function'?slaBrand(name):escapeHTML(name);}
function operationNumber(value){return fmt(Number(value)||0);}
function operationPercentage(value){return Number(value).toFixed(1).replace('.',',')+'%';}
function operationModelForCurrentView(){
 if(OPERATION_CACHE.key!==operationRangeKey()||!OPERATION_CACHE.data)return null;
 return buildOperationModel(OPERATION_CACHE.data,state.unit,state.carrier,window.pllugoSlaScope?.units||['maua','maua2','rbp']);
}
function renderOperationUnitCards(model){
 const box=$('#operation-units');if(!box)return;
 box.innerHTML=model.units.map(u=>`<article class="op-unit-card"><button class="op-unit-head" type="button" data-op-unit="${escapeHTML(u.unit)}"><strong>${escapeHTML(unitLabel(u.unit))}</strong><span style="color:${u.hasData?slaCategory(u.sla).color:'var(--gray-400)'}">${u.hasData&&u.total?operationPercentage(u.sla):'—'}<i aria-hidden="true">↗</i></span></button><div class="op-unit-totals"><span>Em rota<strong>${u.hasData?operationNumber(u.total):'—'}</strong></span><span>Entregues<strong>${u.hasData?operationNumber(u.delivered):'—'}</strong></span><span>Para a meta<strong>${u.hasData?operationNumber(u.needed):'—'}</strong></span></div><div class="op-client-list">${u.clients.length?u.clients.map(c=>`<button type="button" class="op-client-row" data-op-unit="${escapeHTML(u.unit)}" data-op-client="${escapeHTML(c.source)}"><span class="op-client-brand">${operationBrand(c.source)}</span><span><small>Em rota</small><b>${operationNumber(c.total)}</b></span><span><small>Entregues</small><b>${operationNumber(c.delivered)}</b></span><strong style="color:${slaCategory(c.sla).color}">${c.total?operationPercentage(c.sla):'—'}</strong></button>`).join(''):'<p class="op-no-data">Nenhum relatório neste período.</p>'}</div></article>`).join('');
}
function renderOperationPriorities(model){
 const box=$('#operation-priorities');if(!box)return;
 box.innerHTML=model.units.map(u=>`<button type="button" class="op-priority ${u.needed?'attention':'on-target'}" data-op-priority="${escapeHTML(u.unit)}"><span class="op-priority-heading"><strong>${escapeHTML(unitLabel(u.unit))}</strong><span aria-hidden="true">↗</span></span><b>${u.hasData?operationNumber(u.drivers.length):'—'} <small>motorista(s) em atenção</small></b><span class="op-priority-goal">${u.hasData?(u.needed?'<strong>'+operationNumber(u.needed)+'</strong> entregas para a meta de 95%':u.total?'Meta da unidade atingida':'Sem saídas no período'):'Aguardando dados'}</span><span class="op-priority-foot">${u.hasData?'Ver motoristas e sugestões de entrega':'Conferir unidade'}</span></button>`).join('');
}
function renderOperationDataStatus(error,loading,hasData){
 const banner=$('#data-quality-banner'),title=$('#data-quality-title'),text=$('#data-quality-text'),pill=$('#data-quality-pill');if(!banner)return;
 banner.hidden=false;banner.className='control-status'+(error||!loading&&!hasData?' warn':'');
 title.textContent=error?'Não foi possível consultar a operação':loading&&!hasData?'Consultando a operação…':hasData?'Entregas pela data efetiva':'Sem dados para o período';
 text.textContent=error?(hasData?'Exibindo a última consulta deste período. ':'')+error:hasData?'Inclui entregas de rotas anteriores ao período. iMile segue os totais diários do OFD.':'Escolha outro período ou importe os relatórios da unidade.';
 pill.textContent=error?'REVISAR':loading?'CONSULTANDO':hasData?'CONSULTADO':'SEM DADOS';
 $('#operation-retry').hidden=!error;
}
function renderOperationDashboard(force=false){
 const range=operationRange(),key=range.start+'|'+range.end;
 if(OPERATION_CACHE.key!==key)OPERATION_CACHE={key,data:null,error:'',pending:null,checked:0};
 const cache=OPERATION_CACHE;
 if(!cache.pending&&(force||!cache.data&&!cache.error||Date.now()-cache.checked>60000)){
  cache.error='';
  cache.pending=Promise.resolve().then(()=>{if(!sb?.operationSummary)throw Error('Reabra o app para carregar a operação.');return sb.operationSummary(range.start,range.end);}).then(result=>{if(result.error)throw Error(result.error.message||'Consulta indisponível.');if(result.data?.start!==range.start||result.data?.end!==range.end||!Array.isArray(result.data.rows))throw Error('A consulta retornou outro período.');cache.data=result.data;}).catch(error=>{cache.error=error.message||'Atualize para tentar novamente.';}).finally(()=>{cache.pending=null;cache.checked=Date.now();if(OPERATION_CACHE===cache&&state.mode==='operacao')renderOperationDashboard();});
 }
 OPERATION_MODEL=operationModelForCurrentView();
 const model=OPERATION_MODEL||buildOperationModel({rows:[]},state.unit,state.carrier,window.pllugoSlaScope?.units||['maua','maua2','rbp']);
 const hasData=model.hasData,ready=!!cache.data;
 $('#day-count').textContent=ready?String(Math.round((Date.parse(range.end)-Date.parse(range.start))/86400000)+1):'—';
 $('#window-info').textContent=range.start===range.end?range.start.slice(5):range.start.slice(5)+' – '+range.end.slice(5);
 renderOperationDataStatus(cache.error,!!cache.pending,hasData);
 $('#operation-scope').textContent=(state.unit==='all'?'Unidades selecionadas':unitLabel(state.unit))+' · '+({pllugo:'Pllugo',jt:'J&T',jt_real:'J&T',imile:'iMile',anjun:'Anjun'})[state.carrier];
 $('#operation-sla').textContent=hasData&&model.total?model.sla.toFixed(1).replace('.',','):'—';
 $('#operation-score').style.color=hasData?slaCategory(model.sla).color:'var(--gray-400)';
 $('#operation-pill').textContent=!hasData?'Aguardando dados':!model.total?'Entregas de rotas anteriores':model.needed?'Abaixo da meta':'Meta atingida';
 $('#operation-pill').className='hero-status-pill '+(!hasData?'':model.needed?'crit':'ok');
 $('#operation-score-text').textContent='Saídas e entregas registradas no período, independentemente do recebimento.';
 for(const [id,value] of [['operation-route',model.total],['operation-done',model.delivered],['operation-pending',model.pending],['operation-driver-count',model.activeDrivers],['operation-needed',model.needed]])$("#"+id).textContent=hasData?operationNumber(value):'—';
 $('#operation-gap').textContent=hasData&&model.total?(model.sla>=TARGET_SLA?'+':'')+(model.sla-TARGET_SLA).toFixed(1).replace('.',',')+' p.p.':'—';
 $('#operation-gap').style.color=model.needed?'var(--pllugo-red)':'#168454';
 $('#operation-needed-sub').textContent=!hasData?'Aguardando relatório':model.needed?'entregas para chegar a 95%':model.total?'Meta atingida':'Sem saídas no período';
 $('#operation-pending-sub').textContent='Das rotas do período, sem baixa até o fim dele';
 renderOperationPriorities(model);renderOperationUnitCards(model);
 if(ready){const drivers=model.drivers;renderRanking(searchedDrivers(drivers));renderIndividualList(searchedDrivers(drivers));renderOfensores(drivers);renderCauses({total:model.total},drivers);if(state.selectedDriver)showDriverDetail();}
 else $('#driver-body').innerHTML='<tr><td colspan="11" class="op-no-data">'+(cache.error?'Não foi possível carregar os motoristas.':'Consultando os motoristas…')+'</td></tr>';
}
function operationPriorityMessage(driver,unit){
 const name=driver.name,unitName=unitLabel(unit.unit);
 return `Olá, ${name}! Acompanhamento ${unitName}: ${operationNumber(driver.delivered)} entregues, ${operationNumber(driver.total)} em rota no período e ${operationNumber(driver.pendentes)} pendentes da rota. Para a sua meta de 95%, faltam ${operationNumber(driver.needed)} entregas. ${unit.needed?'Sugestão para ajudar a unidade a atingir 95%: priorize mais '+operationNumber(driver.suggested)+' entrega(s).':'A unidade já atingiu a meta de volume; vamos acompanhar os pedidos restantes.'}`;
}
function renderOperationPriorityDialog(){
 const unit=OPERATION_MODEL?.units.find(u=>u.unit===OPERATION_PRIORITY_UNIT);if(!unit)return;
 $('#op-priority-title').textContent=unitLabel(unit.unit);
 $('#op-priority-description').textContent=unit.needed?operationNumber(unit.needed)+' entregas para a unidade atingir 95%. Sugestão proporcional ao que falta para cada motorista, limitada aos pedidos pendentes.':'Meta da unidade atingida. A lista mantém os motoristas abaixo da meta individual.';
 $('#op-priority-totals').innerHTML=[['Em rota',unit.total],['Entregues',unit.delivered],['Para a meta',unit.needed]].map(([label,value])=>`<div><span>${label}</span><strong>${operationNumber(value)}</strong></div>`).join('');
 const search=normalizeDriverName($('#op-priority-search').value||'');
 const drivers=unit.drivers.filter(d=>!search||normalizeDriverName(d.name).includes(search));
 $('#op-priority-drivers').innerHTML=drivers.length?drivers.map(d=>`<article class="op-risk-driver"><div class="op-risk-name"><strong>${escapeHTML(d.name)}</strong><span>${d.carriers.map(operationBrand).join(' ')}</span></div><div class="op-risk-values"><span>Em rota<b>${operationNumber(d.total)}</b></span><span>Entregues<b>${operationNumber(d.delivered)}</b></span><span>Pendentes<b>${operationNumber(d.pendentes)}</b></span><span>Para seus 95%<b>${operationNumber(d.needed)}</b></span></div><div class="op-risk-action"><span>${unit.needed?'Sugestão para a unidade: <strong>+'+operationNumber(d.suggested)+' entrega(s)</strong>':'Siga acompanhando seus pedidos pendentes'}</span><button type="button" data-op-copy="${escapeHTML(encodeURIComponent(d.key))}">Copiar orientação</button></div></article>`).join(''):'<div class="op-priority-empty">'+(search?'Nenhum motorista encontrado.':'Nenhum motorista abaixo da meta com pendência na rota.')+'</div>';
 $('#op-priority-unallocated').textContent=unit.unallocated?operationNumber(unit.unallocated)+' entrega(s) do objetivo ainda não puderam ser distribuídas entre estes motoristas. Confira os demais pedidos e responsáveis.':'';
}
function openOperationPriority(unit){
 OPERATION_PRIORITY_UNIT=unit;$('#op-priority-search').value='';renderOperationPriorityDialog();const dialog=$('#operation-priority-modal');if(!dialog.open)dialog.showModal();
}
if(typeof document!=='undefined'){
 document.addEventListener('click',event=>{
  const priority=event.target.closest('[data-op-priority]');if(priority){openOperationPriority(priority.dataset.opPriority);return;}
  const scope=event.target.closest('[data-op-unit]');if(scope){state.unit=scope.dataset.opUnit;$('#unit-filter').value=state.unit;if(scope.dataset.opClient){state.carrier=({'J&T':'jt_real',iMile:'imile',Anjun:'anjun'})[scope.dataset.opClient];$$('[data-carrier]').forEach(t=>t.classList.toggle('active',t.dataset.carrier===state.carrier));}refresh();return;}
  const copy=event.target.closest('[data-op-copy]');if(copy){const unit=OPERATION_MODEL?.units.find(u=>u.unit===OPERATION_PRIORITY_UNIT),driver=unit?.drivers.find(d=>d.key===decodeURIComponent(copy.dataset.opCopy));if(!driver)return;navigator.clipboard.writeText(operationPriorityMessage(driver,unit)).then(()=>showToast('Orientação copiada.','Contato com motorista')).catch(()=>showToast('Não foi possível copiar. Tente novamente.','Contato com motorista'));}
 });
 $('#operation-priority-modal')?.addEventListener('click',event=>{if(event.target===event.currentTarget)event.currentTarget.close();});
 $('#op-priority-close')?.addEventListener('click',()=>$('#operation-priority-modal').close());
 $('#op-priority-search')?.addEventListener('input',renderOperationPriorityDialog);
 $('#operation-retry')?.addEventListener('click',()=>renderOperationDashboard(true));
 setInterval(()=>{if(state.mode==='operacao'&&document.visibilityState!=='hidden')renderOperationDashboard();},60000);
}
