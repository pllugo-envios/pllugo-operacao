// Shared adapters for the new receipt inventory and same-day route monitoring.
const CURRENT_OPERATIONS_BASIS='same_day_route_v2';
const CURRENT_RECEIPT_STARTS={jt:'2026-12-23',imile:'2026-12-23',anjun:'2026-12-22'};
const legacyNormalizeBaseOrder=normalizeBaseOrder;
function currentDateOf(value){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));}
baseSourceMatches=row=>generalCarrier(state.carrier)==='all'||row.source===generalCarrier(state.carrier);
bmSourceLabel=source=>generalCarrierLabel(source);
normalizeBaseOrder=function(row){
 const o=legacyNormalizeBaseOrder(row);o.rowKey=[o.source,o.unit,o.order_key].join('|');o.agingDays=Number(row.age_days)||0;o.agingBucket=bmAgingBucket(o.agingDays);o.hours_since_received=o.agingHours=Number(row.hours_since_received)||0;o.hours_without_movement=o.dwellHours=Number(row.hours_without_movement)||0;o.driverCount=o.driver_count=new Set((row.driver_names||[]).map(normalizeDriverName)).size;o.open=row.current_status!=='delivered';o.status=o.current_status=row.current_status;o.deliveredAt=o.last_delivered_at=o.open?null:row.last_delivered_at;o.classification=row.classification;o.risk=bmRiskScore(o);o.nextAction=bmNextAction(o);return o;
};
function buildVerifiedBaseSummary(rows,_events,bounds){
 const orders=rows.filter(r=>baseSourceMatches(r)&&baseUnitMatches(r)).map(normalizeBaseOrder),receivedRows=[],eligibleReceivedRows=[],anticipatedRows=[],routedRows=[],deliveredRows=[],perDayMap=new Map();
 for(const o of orders)for(const d of o.receipt_days||[]){
  if(d.date<bounds.start||d.date>bounds.end)continue;let day=perDayMap.get(d.date);if(!day){day={date:d.date,received:0,eligible:0,anticipated:0,ofd:0,delivered:0,backlog:0,rows:[]};perDayMap.set(d.date,day);}
  const row={...o,receivedDate:d.date,receivedEligible:o.classification==='eligible'};day.received++;receivedRows.push(row);
  if(!row.receivedEligible){day.anticipated++;anticipatedRows.push(row);continue;}day.eligible++;eligibleReceivedRows.push(row);
  if(d.ofd_at){day.ofd++;routedRows.push(row);if(d.delivered_at){day.delivered++;deliveredRows.push(row);}}
 }
 const held=o=>o.open&&o.classification!=='triage'&&(!o.last_ofd_at||o.last_ofd_at<o.last_received_at),retained=orders.filter(held).sort((a,b)=>b.agingDays-a.agingDays||b.risk-a.risk),backlog=retained.filter(o=>currentDateOf(o.last_received_at)>=bounds.start&&currentDateOf(o.last_received_at)<=bounds.end);
 for(const row of backlog){row.backlogDate=currentDateOf(row.last_received_at);const day=perDayMap.get(row.backlogDate);if(day){day.backlog++;day.rows.push(row);}}
 for(let date=bounds.start,guard=0;date<=bounds.end&&guard++<366;date=addDaysYMD(date,1))if(!perDayMap.has(date))perDayMap.set(date,{date,received:0,eligible:0,anticipated:0,ofd:0,delivered:0,backlog:0,rows:[]});
 const aging={'0-1':0,'2-3':0,'4-6':0,'7+':0};for(const o of retained)aging[o.agingBucket]++;
 const perDay=[...perDayMap.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(d=>({...d,routeRate:d.eligible?round1(100*d.ofd/d.eligible):null,retentionRate:d.eligible?round1(100*d.backlog/d.eligible):null}));
 const receivedCount=receivedRows.length,eligibleReceivedCount=eligibleReceivedRows.length,ofdSameDayCount=routedRows.length,deliveredSameDayCount=deliveredRows.length;
 return {orders,events:[],childOrdersIgnored:0,childEventsIgnored:0,rolledUp:0,perDay,receivedRows,eligibleReceivedRows,anticipatedRows,routedRows,deliveredRows,backlog,retained,retidos3:retained.filter(o=>o.agingDays>3),retidos6:retained.filter(o=>o.agingDays>6),aging,receivedCount,eligibleReceivedCount,anticipatedCount:anticipatedRows.length,ofdSameDayCount,deliveredSameDayCount,routeRate:eligibleReceivedCount?round1(100*ofdSameDayCount/eligibleReceivedCount):null,retentionRate:eligibleReceivedCount?round1(100*backlog.length/eligibleReceivedCount):null,noMove24:retained.filter(o=>o.dwellHours>=24).length,attempts2:retained.filter(o=>o.attempts>=2).length,driverSwap:retained.filter(o=>o.driverCount>=2).length,neverRouted:retained.filter(o=>!o.attempts).length,byUnit:bmCountBy(retained,o=>o.unit,o=>o.unitLabel),bySource:bmCountBy(retained,o=>o.sourceLabel),byReason:bmCountBy(retained.filter(o=>o.problemReason),o=>o.problemReason),byDriver:bmCountBy(retained,o=>o.driver||'—'),byCategory:bmCountBy(retained,o=>o.category,(o,k)=>bmCategoryLabel(k)),byAging:bmCountBy(retained,o=>o.agingBucket,(o,k)=>bmAgingLabel(k)),byReceivedDay:bmCountBy(retained,o=>dateOnly(toDate(o.receivedAt))),drivers:[...new Set(retained.map(o=>o.driver).filter(Boolean))].sort()};
}
buildBaseSummary=buildVerifiedBaseSummary;
refreshBaseKnowledge=async function(force=false){
 if(!sb)return;const bounds=selectedDateBounds(),filters={...bounds,unit:state.unit,carrier:generalCarrier(state.carrier)},key=JSON.stringify(filters);
 if(BASE_CACHE.loading&&BASE_CACHE.key===key||!force&&BASE_CACHE.loaded&&BASE_CACHE.key===key&&!BASE_CACHE.error&&Date.now()-BASE_CACHE.fetchedAt<BM_TTL_MS)return;
 const token=++BM.token;BASE_CACHE.loading=true;BASE_CACHE.key=key;BASE_CACHE.summary=null;BASE_CACHE.loaded=false;BASE_CACHE.error=null;BM.selection.clear();BM.page=1;renderBaseManagement();
 try{const first=await sb.inventory({...filters,offset:0,limit:5000});if(token!==BM.token)return;if(first.error)throw Error(first.error.message);const data=first.data;if(data?.basis!=='verified_inventory_v2'||data.start!==bounds.start||data.end!==bounds.end||!Array.isArray(data.rows))throw Error('A base retornou outro período.');
  let rows=[...data.rows];const offsets=[];for(let n=5000;n<Math.min(data.total,BM_ROW_CAP);n+=5000)offsets.push(n);
  const results=await Promise.allSettled(offsets.map(offset=>sb.inventory({...filters,offset,limit:5000})));if(token!==BM.token)return;
  for(const result of results){if(result.status!=='fulfilled')throw Error('Uma parte da base não pôde ser consultada.');const page=result.value;if(page.error)throw Error(page.error.message);if(page.data?.revision!==data.revision||page.data.total!==data.total)throw Error('Uma importação alterou a base durante a leitura. Atualize novamente.');rows.push(...page.data.rows);}
  const expected=Math.min(Number(data.total),BM_ROW_CAP);if(rows.length!==expected||new Set(rows.map(r=>[r.source,r.unit,r.order_key].join('|'))).size!==expected)throw Error('A conferência dos pedidos não fechou. Nenhum resumo parcial foi aplicado.');
  BASE_CACHE.orders=rows;BASE_CACHE.events=[];BASE_CACHE.truncated=data.total>BM_ROW_CAP;BASE_CACHE.summary=buildBaseSummary(rows,[],bounds);BASE_CACHE.loaded=true;BASE_CACHE.fetchedAt=Date.now();BASE_CACHE.basis=data.basis;bmSyncDriverFilter();
 }catch(e){if(token===BM.token){BASE_CACHE.error=e.message||'Falha na consulta da base.';BASE_CACHE.summary=null;BASE_CACHE.orders=[];}}
 finally{if(token===BM.token){BASE_CACHE.loading=false;renderBaseManagement();}}
};

// Exact ID + carrier + unit. No parent-ID guessing or unscoped legacy lookup.
bmLoadOrder=async function(orderKey,scopeRow){
 const matches=scopeRow?._basis===CURRENT_OPERATIONS_BASIS?[scopeRow]:(BASE_CACHE.summary?.orders||[]).filter(o=>o.order_key===orderKey&&(scopeRow?o.source===scopeRow.source&&o.unit===scopeRow.unit:true));
 if(matches.length!==1)throw Error(matches.length?'Selecione a unidade e o cliente para identificar este pedido.':'Pedido sem recebimento comprovado na nova base deste recorte.');
 const order=matches[0],result=await sb.generalTracking({source:order.source,unit:order.unit,orderKey:order.order_key});if(result.error)throw Error(result.error.message);const data=result.data;
 if(data?.source!==order.source||data.unit!==order.unit||data.order_key!==order.order_key||!Array.isArray(data.events))throw Error('Histórico divergente.');
 return {order,events:data.events,volumes:1};
};
let CURRENT_TRACK_TOKEN=0;
openOrderTracking=async function(orderKey,scopeRow){
 const key=String(orderKey||'').trim(),token=++CURRENT_TRACK_TOKEN;if(!key)return;
 openDrawer({eyebrow:'Tracking do pedido',title:key,sub:'Consultando histórico do pedido',body:'<div class="bm-empty">Carregando eventos…</div>'});
 try{const {order,events}=await bmLoadOrder(key,scopeRow);if(token!==CURRENT_TRACK_TOKEN)return;openDrawer({eyebrow:'Tracking do pedido',title:key,sub:unitLabel(order.unit)+' · '+generalCarrierLabel(order.source),body:bmTrackingHtml(key,order,events,1)});}
 catch(e){if(token===CURRENT_TRACK_TOKEN)$('#app-drawer-body').innerHTML='<div class="bm-empty">'+escapeHTML(e.message)+'</div>';}
};
bmTrackInline=async function(orderKey){
 const key=String(orderKey||'').trim(),token=++CURRENT_TRACK_TOKEN,el=$('#bm-track-result');if(!key||!el)return;bmSelectView('tracking');el.innerHTML='<div class="bm-empty">Consultando histórico…</div>';
 try{const {order,events}=await bmLoadOrder(key);if(token!==CURRENT_TRACK_TOKEN)return;BM.lastTrack={key,order,events};el.innerHTML=bmTrackingHtml(key,order,events,1);}
 catch(e){if(token===CURRENT_TRACK_TOKEN)el.innerHTML='<div class="bm-empty">'+escapeHTML(e.message)+'</div>';}
};
bmParseIds=text=>[...new Set(String(text||'').split(/[\s,;]+/).map(v=>v.trim()).filter(Boolean))].slice(0,1000);
bmRunBatch=async function(){
 const ids=bmParseIds($('#bm-batch-input')?.value),el=$('#bm-batch-result');if(!el)return;if(!BASE_CACHE.summary){el.innerHTML='<div class="bm-empty">Aguarde a consulta da nova base antes de consultar os pedidos.</div>';return;}
 const rows=BASE_CACHE.summary.orders.filter(r=>ids.includes(r.order_key));BM.batchRows=rows;const missing=ids.filter(id=>!rows.some(r=>r.order_key===id)).length;
 BASE_DRAWER_ROWS=rows;el.innerHTML=(missing?'<div class="bm-alert" style="display:block">'+missing+' pedido(s) sem recebimento comprovado na nova base deste recorte.</div>':'')+renderBaseOrderRows(rows,1000);
};
bmRenderRecents=function(){const el=$('#bm-recents');if(el)el.innerHTML=(BM.recents||[]).filter(id=>BASE_CACHE.orders.some(r=>r.order_key===id)).map(id=>'<button type="button" class="bm-chip" data-bm-track="'+escapeHTML(id)+'">'+escapeHTML(id)+'</button>').join('');};

loadDriverOrders=async function(d){
 const body=$('#app-drawer-body'),date=towerReferenceDate();
 try{const r=await sb.operationDriverOrders(date,{unit:d.unit,source:d.carrier,names:d.aliases?.length?d.aliases:[d.name]});if(DRAWER_CONTEXT.driver!==d||DRAWER_CONTEXT.tab!=='pedidos')return;if(r.error)throw Error(r.error.message);if(r.data?.start!==date||!Array.isArray(r.data.rows))throw Error('O detalhamento retornou outro período.');
  const rows=r.data.rows;BASE_DRAWER_ROWS=rows.map(o=>({...o,source:({'J&T':'jt',iMile:'imile',Anjun:'anjun'})[o.source],current_status:o.done?'delivered':'in_route',_basis:CURRENT_OPERATIONS_BASIS}));
  body.innerHTML='<div class="drawer-insight">'+fmt(r.data.total)+' pedidos com saída comprovada nesta data. Entrega considerada somente no dia da rota.'+(r.data.total>1000?' Exibindo os primeiros 1.000.':'')+'</div>'+rows.map((o,i)=>'<button type="button" class="base-order-row" data-base-row-index="'+i+'"><div class="main"><strong>'+escapeHTML(o.order_key)+'</strong><small>'+escapeHTML(o.operational_status)+' · '+escapeHTML(unitLabel(o.unit))+'</small></div><div class="base-row-cell"><span>Saída</span><strong>'+formatDateTime(o.ofd_at)+'</strong></div><div class="base-row-cell"><span>Entrega no dia</span><strong>'+formatDateTime(o.delivered_at)+'</strong></div></button>').join('');
 }catch(e){if(DRAWER_CONTEXT.driver===d&&DRAWER_CONTEXT.tab==='pedidos')body.innerHTML='<div class="drawer-empty">'+escapeHTML(e.message||'Não foi possível consultar os pedidos.')+'</div>';}
};

let CURRENT_TOWER={key:'',data:null,error:'',pending:null,checked:0};
towerReferenceDate=()=>selectedDateBounds().end;
const legacyRenderTower=renderTower,legacyTowerStatusLabel=towerStatusLabel;
function currentTowerRows(data,date){
 const rows=(data?.rows||[]).filter(r=>r.date===date&&r.date>=CURRENT_RECEIPT_STARTS[({ 'J&T':'jt',iMile:'imile',Anjun:'anjun'})[r.source]]),map=new Map();
 for(const r of rows){if(!r.driver_name||r.driver_name==='Sem motorista identificado'||isInternalDriver(r.driver_name))continue;const name=displayDriverName(r.driver_name),key=[r.source,r.unit,normalizeDriverName(name)].join('|');let d=map.get(key);if(!d){d={name,unit:r.unit,carrier:r.source,total:0,delivered:0,pendentes:0,orders:[],aliases:[],_basis:CURRENT_OPERATIONS_BASIS,_observedAt:r.observed_at||null};map.set(key,d);}d.total+=Number(r.total)||0;d.delivered+=Number(r.delivered)||0;d.pendentes+=Number(r.pending)||0;if(r.observed_at&&(!d._observedAt||r.observed_at>d._observedAt))d._observedAt=r.observed_at;if(!d.aliases.includes(r.driver_name))d.aliases.push(r.driver_name);}
 return [...map.values()].map(d=>({...d,sla:d.total?round1(100*d.delivered/d.total):0}));
}
function currentTowerTotals(){const date=towerReferenceDate();return operationTotals((CURRENT_TOWER.data?.rows||[]).filter(r=>r.date===date&&r.date>=CURRENT_RECEIPT_STARTS[({'J&T':'jt',iMile:'imile',Anjun:'anjun'})[r.source]]&&(state.unit==='all'||r.unit===state.unit)&&operationCarrierMatches(r.source,state.carrier)));}
towerDriverKey=d=>[d.carrier||'Pllugo',d.unit||'',normalizeDriverName(d.name)].join('|');
towerDriversSignature=drivers=>JSON.stringify((drivers||[]).map(d=>[towerDriverKey(d),d.total,d.delivered,d.pendentes,d._observedAt]).sort((a,b)=>a[0].localeCompare(b[0])));
const legacyRefreshTowerSnapshots=refreshTowerSnapshotsCache;
refreshTowerSnapshotsCache=async function(date=towerReferenceDate()){
 await legacyRefreshTowerSnapshots(date);TOWER_SNAPSHOTS_CACHE=TOWER_SNAPSHOTS_CACHE.filter(s=>s.drivers?.length&&s.drivers.every(d=>d._basis===CURRENT_OPERATIONS_BASIS));
};
async function refreshCurrentTower(force=false){
 const date=towerReferenceDate();if(CURRENT_TOWER.key!==date)CURRENT_TOWER={key:date,data:null,error:'',pending:null,checked:0};const cache=CURRENT_TOWER;
 if(cache.pending||!force&&cache.checked&&Date.now()-cache.checked<60000)return cache.pending;
 cache.pending=(async()=>{try{const start=[addDaysYMD(date,-29),'2026-12-22'].sort().at(-1);if(start>date){cache.data={start,end:date,rows:[]};cache.error='';return;}const r=await sb.towerSummary(start,date);if(CURRENT_TOWER!==cache)return;if(r.error)throw Error(r.error.message);if(r.data?.start!==start||r.data.end!==date||!Array.isArray(r.data.rows))throw Error('A consulta da Torre retornou outro período.');cache.data=r.data;cache.error='';await refreshTowerSnapshotsCache(date);
   const drivers=currentTowerRows(cache.data,date);if(date===saoPauloToday()&&window.pllugoSlaScope?.isAdmin&&drivers.length){const latest=TOWER_SNAPSHOTS_CACHE.at(-1);if(!latest||towerDriversSignature(latest.drivers)!==towerDriversSignature(drivers)){const result=await sb.from('tower_snapshots').upsert([{date,stamp:new Date().toISOString(),drivers}],{onConflict:'date,stamp'});if(result.error)throw Error(result.error.message);await refreshTowerSnapshotsCache(date);}await detectTowerEscalations();}
  }catch(e){cache.error=e.message||'Falha ao consultar a Torre.';cache.data=null;TOWER_SNAPSHOTS_CACHE=[];}
  finally{cache.checked=Date.now();cache.pending=null;if(CURRENT_TOWER===cache&&state.mode==='torre')renderTower();}
 })();return cache.pending;
}
captureTowerSnapshot=()=>refreshCurrentTower(true);
buildTowerAnalysis=function(){
 const date=towerReferenceDate();if(CURRENT_TOWER.key!==date||!CURRENT_TOWER.data||CURRENT_TOWER.error)return[];
 const current=currentTowerRows(CURRENT_TOWER.data,date),snapshots=TOWER_SNAPSHOTS_CACHE.filter(s=>s.date===date&&s.drivers?.every(d=>d._basis===CURRENT_OPERATIONS_BASIS)),remaining=Math.max(0,OPERATION_END_HOUR*60-currentMinutesSP())/60;
 return current.filter(d=>state.unit==='all'||d.unit===state.unit).map(d=>{
  const seen=new Map();for(const s of snapshots){const item=s.drivers.find(x=>towerDriverKey(x)===towerDriverKey(d));if(item?._observedAt)seen.set(item._observedAt,item);}if(d._observedAt)seen.set(d._observedAt,d);const hist=[...seen.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  const row={...d,rate:null,noProgress:null,projected:null,neededRate:null,score:0,status:'monitoring'},stale=!d._observedAt||Date.now()-Date.parse(d._observedAt)>3*3600000;
  if(date!==saoPauloToday())return {...row,status:'closed'};if(stale||hist.length<2||hist.some((x,i)=>i&&(x[1].total<hist[i-1][1].total||x[1].delivered<hist[i-1][1].delivered)))return row;
  const first=hist[0],last=hist.at(-1),hours=(Date.parse(last[0])-Date.parse(first[0]))/3600000;if(hours<=0)return row;
  row.rate=Math.max(0,(last[1].delivered-first[1].delivered)/hours);let progress=first[0];for(let i=1;i<hist.length;i++)if(hist[i][1].delivered>hist[i-1][1].delivered)progress=hist[i][0];row.noProgress=Math.max(0,(Date.parse(last[0])-Date.parse(progress))/60000);row.projected=Math.min(100,100*Math.min(d.total,d.delivered+row.rate*remaining)/Math.max(1,d.total));const needed=operationTarget(d.total,d.delivered);row.neededRate=remaining?needed/remaining:needed?999:0;
  let score=Math.min(35,(d.total?d.pendentes/d.total:0)*50);score+=row.noProgress>=60?35:row.noProgress>=40?25:row.noProgress>=25?12:0;if(row.projected<TARGET_SLA)score+=Math.min(25,(TARGET_SLA-row.projected)*1.5);if(row.neededRate&&row.rate<row.neededRate)score+=15;row.score=Math.min(100,Math.round(score));row.status=row.score>=75?'critical':row.score>=52?'risk':row.score>=30?'attention':'normal';return row;
 }).sort((a,b)=>b.score-a.score||b.pendentes-a.pendentes);
};
towerStatusLabel=s=>s==='closed'?'Encerrado':legacyTowerStatusLabel(s);
renderTower=function(){
 if(state.mode!=='torre')return;void refreshCurrentTower();legacyRenderTower();const cache=CURRENT_TOWER,date=towerReferenceDate();
 $('#tower-freshness').textContent=cache.error?'Falha na consulta: '+cache.error:cache.pending&&!cache.data?'Consultando a base operacional…':date!==saoPauloToday()?'Posição de '+date.split('-').reverse().join('/')+' · sem projeção ao vivo':TOWER_SNAPSHOTS_CACHE.length<2?'Nova base · aguardando outra atualização para medir ritmo':'Nova base · comparando consultas do mesmo dia';
 $('#tower-section .section-sub').textContent='Saída e entrega no mesmo dia da rota. Ritmo e projeção exigem duas observações reais da nova base.';$('#tower-v2-cockpit .tower-v2-live').textContent=date!==saoPauloToday()?'Posição verificada':currentTowerRows(cache.data,date).length?'Acompanhamento do dia':'Aguardando relatórios';$('#tower-v2-sla-card .tower-v2-copy span').textContent=date!==saoPauloToday()?'SLA do dia':'SLA atual';
 if(cache.error||!cache.data||!currentTowerRows(cache.data,date).length)$('#tower-list').innerHTML='<div class="neutral-empty">'+(cache.error?escapeHTML(cache.error):cache.pending?'Consultando rotas comprovadas…':'Nenhuma saída em rota comprovada nesta data. Os dados de dias anteriores não substituem o dia selecionado.')+'</div>';
};
towerDriverHistory=function(driver){
 const rows=(CURRENT_TOWER.data?.rows||[]).filter(r=>r.unit===driver.unit&&r.source===driver.carrier&&r.date>=CURRENT_RECEIPT_STARTS[({ 'J&T':'jt',iMile:'imile',Anjun:'anjun'})[r.source]]);
 return operationDrivers(rows,'pllugo').find(d=>normalizeDriverName(d.name)===normalizeDriverName(driver.name))||null;
};
const legacyBaseManagement=renderBaseManagement,legacyCurrentQuality=renderDataQuality;
renderDataQuality=function(filtered){
 if(!['base','torre'].includes(state.mode))return legacyCurrentQuality(filtered);
 const base=state.mode==='base',cache=base?BASE_CACHE:CURRENT_TOWER,error=cache.error,loading=base?cache.loading:!!cache.pending,ready=base?!!cache.summary:!!cache.data;
 const banner=$('#data-quality-banner');banner.hidden=ready&&!error&&!BASE_CACHE.truncated;banner.className='control-status'+(error?' warn':'');$('#data-quality-title').textContent=error?'Não foi possível conferir a base atual':loading?'Consultando os novos relatórios':'Nova base de recebimentos e rotas';$('#data-quality-text').textContent=error||'Somente registros comprovados da nova configuração. O histórico anterior não alimenta estas filas.';$('#data-quality-pill').textContent=error?'REVISAR':loading?'CONSULTANDO':'NOVA BASE';
};
renderBaseManagement=function(){legacyBaseManagement();if(state.mode!=='base')return;renderDataQuality([]);const range=selectedDateBounds();$('#window-info').textContent=range.start===range.end?range.end.slice(5):range.start.slice(5)+' – '+range.end.slice(5);$('#day-count').textContent=String(Math.round((Date.parse(range.end)-Date.parse(range.start))/86400000)+1);if(BASE_CACHE.summary&&!BASE_CACHE.error){$('#bm-freshness').textContent='Nova base · consultada agora';$('#bm-freshness').title='Recebimentos comprovados: Anjun desde 22/12; J&T e iMile desde 23/12. Histórico preservado separadamente.';}bmRenderRecents();};
const legacyCurrentDriverTab=renderDriverTab;
renderDriverTab=function(tab){legacyCurrentDriverTab(tab);const d=DRAWER_CONTEXT.driver;if(tab==='agora'&&d&&['closed','monitoring'].includes(d.status)){const insight=$('#app-drawer-body .drawer-insight');if(insight)insight.textContent=d.status==='closed'?'Posição do dia selecionado. Sem classificação de risco ou projeção ao vivo para uma operação encerrada.':'Coletando observações reais da nova base. Ritmo e projeção ainda não estão confirmados.';}};
bmCopy=async function(text,message){
 if(!text)return;try{await window.pllugoCopyOrders(text);showToast(message||'Dados copiados.','Gestão de Base');$('#bm-copy-fallback')?.remove();}
 catch{let area=$('#bm-copy-fallback');if(!area){area=document.createElement('textarea');area.id='bm-copy-fallback';area.readOnly=true;area.setAttribute('aria-label','Dados selecionados para copiar');area.style.cssText='display:block;width:100%;min-height:130px;padding:12px;border:1px solid #ddd;border-radius:10px;font:12px monospace;box-sizing:border-box';const host=$('#app-drawer.open #app-drawer-body')||$('#base-section');host.prepend(area);}area.value=text;area.focus();area.select();showToast('A cópia automática não foi concluída. Os dados estão selecionados para copiar.','Gestão de Base');}
};
