export {isJtReceiptRows,planJtReceiptRows} from './jt-receipt-import.js';
const ANJUN_POINTS={'SP-R-D239':'rbp'};
const anjunText=v=>String(v??'').trim();
const anjunNameKey=v=>anjunText(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').toLowerCase();
export function isAnjunRows(rows){const h=Object.keys(rows[0]||{});return ['Número do Waybill','Ponto Responsável','Tempo de entrada  no ponto','Status do Pacote'].every(k=>h.includes(k));}
export function anjunDate(value){
 const s=anjunText(value);if(!s)return null;
 const m=/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
 if(!m)throw Error('Data Anjun não reconhecida.');
 const [,y,mo,d,h='00',mi='00',se='00']=m;
 const day=`${y}-${mo}-${d}`;
 if(new Date(day+'T12:00:00Z').toISOString().slice(0,10)!==day||+h>23||+mi>59||+se>59)throw Error('Data Anjun inválida.');
 return `${day}T${h}:${mi}:${se}-03:00`;
}
const anjunDay=v=>v?new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(v)):null;
const anjunLatest=(a,b)=>!a?b:!b?a:new Date(a)>new Date(b)?a:b;
export function anjunShipmentDetails(row){
 const text=key=>anjunText(row[key])||null;
 const number=key=>{const raw=row[key];if(raw==null||anjunText(raw)==='')return null;const value=typeof raw==='number'?raw:Number(anjunText(raw).replace(/\s/g,'').replace(',','.'));if(!Number.isFinite(value)||value<0)throw Error('Valor numérico Anjun inválido: '+key);return value;};
 const integer=key=>{const value=number(key);if(value!=null&&!Number.isSafeInteger(value))throw Error('Contagem Anjun inválida: '+key);return value;};
 const date=key=>anjunDate(row[key]);
 return {
  version:1,scan_number:text('Número de ordem de escaneamento'),customer:text('Nome do Cliente'),merchant:text('Nome do Cliente Merchant'),
  declared_value:number('Valor Declarado'),declared_currency:'BRL',estimated_weight:text('Peso estimado'),tag:text('Tag'),
  created_at:date('Tempo de Criação'),promised_at:date('Horário em que deve ser entregue'),requested_delivery_at:date('Horário de entrega solicitado'),vehicle_released_at:date('Tempo de Liberação do Veículo'),
  last_tracking_at:date('Último data de rastreio'),last_tracking_description:text('Conteúdo da Última Rota'),indemnity_status:text('Status da Indenização'),
  point:text('Ponto Responsável'),point_state:text('Estado do Ponto'),hub:text('HUB de trânsito'),
  recipient_address:text('Endereço do Destinatário'),recipient_number:text('Número do Destinatário'),recipient_area:text('Área de recebimento'),recipient_city:text('Cidade do destinatário'),recipient_postal_code:text('CEP do destinatário'),
  delivery_attempts:integer('Total de Tentativas de Entrega'),remaining_attempts:integer('Tentativas Restantes'),occurrence_actor:text('Registrante da Ocorrência'),settlement_type:text('Tipo de liquidação')
 };
}
export function summarizeAnjunOperations(operations){
 const buckets=new Map();
 for(const op of operations){const key=op.operational_date;if(!buckets.has(key))buckets.set(key,{});const units=buckets.get(key);if(!units[op.unit])units[op.unit]=[];units[op.unit].push(op);}
 const pack=allRows=>{
  const rows=allRows.filter(op=>!!anjunText(op.driver_name)&&!!op.ofd_at);
  const drivers=new Map();let delivered=0,problems=0;
  for(const op of rows){const ok=!!op.delivered_at&&anjunDay(op.delivered_at)===op.operational_date,problem=op.operational_status==='problem';if(ok)delivered++;if(problem)problems++;
   const name=op.driver_name||'Sem entregador atribuído',key=anjunNameKey(name);if(!drivers.has(key))drivers.set(key,{name,total:0,delivered:0,problems:0,orders:[],occurrences:{},unassigned:!op.driver_name});const d=drivers.get(key);d.total++;if(ok)d.delivered++;if(problem)d.problems++;
   if(op.occurrence_type)d.occurrences[op.occurrence_type]=(d.occurrences[op.occurrence_type]||0)+1;
   d.orders.push({pedido:op.tracking_number,status:ok?'Entregue':op.operational_status==='delivered'?'Entregue após o dia':'Pendente',problem:op.occurrence_type||'',ofd_at:op.ofd_at,delivered_at:op.delivered_at,source:'Anjun'});
  }
  return {total:rows.length,entregues:delivered,pendentes:rows.length-delivered,problematicos:problems,sla:rows.length?Math.round(1000*delivered/rows.length)/10:0,recebidos:allRows.length,rota_total:rows.length,sem_entregador:allRows.filter(x=>!anjunText(x.driver_name)).length,drivers:[...drivers.values()].map(d=>({...d,pendentes:d.total-d.delivered,sla:Math.round(1000*d.delivered/d.total)/10})).sort((a,b)=>b.total-a.total)};
 };
 return [...buckets].sort(([a],[b])=>a.localeCompare(b)).map(([date,units])=>({date,source:'anjun',...pack(Object.values(units).flat()),by_unit:Object.fromEntries(Object.entries(units).map(([unit,rows])=>[unit,pack(rows)]))}));
}
export function anjunDriverRows(days){return days.flatMap(day=>day.drivers.map(d=>({date:day.date,source:'anjun',driver_name:d.name,total:d.total,delivered:d.delivered,pendentes:d.pendentes,problems:d.problems,sla:d.sla,occurrences:d.occurrences})));}
export function planAnjunRows(filename,rows,fingerprint='',fileSize=0){
 if(!isAnjunRows(rows))throw Error('Cabeçalhos do relatório Anjun não reconhecidos.');
 const byTracking=new Map();
 for(const row of rows){const tracking=anjunText(row['Número do Waybill']),point=anjunText(row['Ponto Responsável']),unit=ANJUN_POINTS[point];
  if(!tracking||!unit)throw Error('Importação Anjun bloqueada: remessa ou ponto não configurado.');
  const received=anjunDate(row['Tempo de entrada  no ponto']);if(!received)throw Error('Importação Anjun exige data de entrada no ponto.');
  const ofd=anjunDate(row['Tempo de Entrega no Ponto']),signed=anjunDate(row['Tempo de Assinatura']),problemAt=anjunDate(row['Tempo de Registro de Ocorrência']),retained=anjunDate(row['Tempo de Retenção']),returned=anjunDate(row['Tempo de Devolução no Ponto']);
  const status=anjunText(row['Status do Pacote']);const statuses={'Pedido entregue':'delivered','Em rota de entrega':'in_route','Pacote com problemas':'problem','Aguardando entrega':'received','Pocote armazenado':'retained','Pacote armazenado':'retained','Devolvido':'return','Devolvido pelo Ponto':'return','Retorna às peças':'return'};
  if(!statuses[status])throw Error('Status Anjun não mapeado; importação bloqueada.');
  if(statuses[status]==='delivered'&&!signed)throw Error('Pedido entregue sem assinatura: importação Anjun bloqueada.');
  const driver=anjunText(row.Entregador)||null,reason=anjunText(row['Motivo da Ocorrência'])||null;
  const last=[received,ofd,signed,problemAt,retained,returned].filter(Boolean).sort((a,b)=>new Date(a)-new Date(b)).at(-1);
  const normalized={tracking,point,unit,received,ofd,signed,problemAt,retained,returned,driver,reason,last,status:statuses[status],promised:anjunDate(row['Horário em que deve ser entregue']),attempts:anjunText(row['Total de Tentativas de Entrega']),shipment:anjunShipmentDetails(row)};
  const old=byTracking.get(tracking);if(old&&old.received!==received)throw Error('Remessa Anjun duplicada com data de entrada divergente.');
  if(old&&JSON.stringify(old)!==JSON.stringify(normalized))throw Error('Remessa Anjun duplicada com dados conflitantes.');
  byTracking.set(tracking,normalized);
 }
 const values=[...byTracking.values()],orders=[],events=[],operations=[],details=[];
 const stamp=/Pacotes-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})-/.exec(filename);
 const observed=stamp?anjunDate(`${stamp[1]}-${stamp[2]}-${stamp[3]} ${stamp[4]}:${stamp[5]}:${stamp[6]}`):null;
 for(const r of values){const key=r.tracking,driverKey=r.driver?anjunNameKey(r.driver):null;
  orders.push({source:'anjun',order_key:key,tracking_number:r.tracking,unit:r.unit,first_received_at:r.received,last_ofd_at:r.ofd,last_driver_key:driverKey,last_driver_name:r.driver,last_delivered_at:r.signed,last_problem_at:r.problemAt,last_problem_reason:r.reason,last_event_at:r.last,current_status:r.status,last_import_kind:'anjun_received_cohort',last_import_file:filename});
  for(const [type,at] of [['received',r.received],['ofd',r.ofd],['delivered',r.signed],['problem',r.problemAt],['retained',r.retained],['return',r.returned]])if(at)events.push({source:'anjun',order_key:key,tracking_number:r.tracking,event_key:['anjun',key,type,at,driverKey||'',r.point,type==='problem'?r.reason||'':''].join('|'),event_type:type,event_at:at,unit:r.unit,driver_key:driverKey,driver_name:r.driver,location:r.point,problem_reason:type==='problem'?r.reason:null,source_report:'anjun_received_cohort',metadata:{filename,point:r.point,promised_at:r.promised,attempts:r.attempts,status:r.status}});
  details.push({source:'anjun',unit:r.unit,order_key:key,details:r.shipment,observed_at:observed||r.last,source_filename:filename});
  operations.push({source:'Anjun',operational_date:anjunDay(r.received),order_key:key,tracking_number:r.tracking,order_number:r.tracking,data_granularity:'shipment',unit:r.unit,driver_name:r.driver,driver_key:driverKey,ofd_at:r.ofd,delivered_at:r.signed,last_event_at:r.last,operational_status:r.status,occurrence_type:r.reason,same_day_success:!!r.signed&&anjunDay(r.signed)===anjunDay(r.received)});
 }
 const days=summarizeAnjunOperations(operations);
 return {import_batches:{source:'anjun',filename,file_fingerprint:fingerprint,row_count:rows.length,recognized_rows:values.length,order_rows:orders.length,aggregate_rows:days.length,report_date:days.length===1?days[0].date:null,metadata:{parser_version:3,report_kind:'anjun_received_cohort',report_date_basis:'Tempo de entrada no ponto',sla_basis:'Somente pedidos com entregador e saída em rota; assinatura no mesmo dia da entrada no ponto',duplicate_rows:rows.length-values.length,file_size:fileSize},warnings:[]},orders,order_events:events,operational_orders:operations,shipment_details:details,sla_days:days,sla_drivers:anjunDriverRows(days),sla_drivers_sync:true,warnings:[]};
}
export function reconcileAnjunPlan(plan,existing,unit,day){
 const original=new Map(existing.filter(x=>x.source==='Anjun'&&x.unit===unit&&x.operational_date===day).map(x=>[x.order_key,x]));
 const merged=new Map(original);
 for(const row of plan.operational_orders){if(row.source!=='Anjun'||row.unit!==unit||row.operational_date!==day)throw Error('Conciliação Anjun contém outra unidade/data.');const old=original.get(row.order_key);const next={...old,...row};if(old){next.delivered_at=anjunLatest(old.delivered_at,row.delivered_at);next.ofd_at=anjunLatest(old.ofd_at,row.ofd_at);next.last_event_at=anjunLatest(old.last_event_at,row.last_event_at);if(next.delivered_at)next.operational_status='delivered';}next.same_day_success=!!next.delivered_at&&anjunDay(next.delivered_at)===day;merged.set(row.order_key,next);}
 const operations=[...merged.values()],days=summarizeAnjunOperations(operations),audit={baselineOrders:original.size,observedOrders:plan.operational_orders.length,retainedOrders:operations.length-plan.operational_orders.length};
 return {plan:{...plan,operational_orders:operations,sla_days:days,sla_drivers:anjunDriverRows(days),import_batches:{...plan.import_batches,metadata:{...plan.import_batches.metadata,historical_reconciliation:audit}}},reconciliation:audit,missingKeys:[]};
}




export function matchesAnjunReport(rows){return Object.keys(rows?.[0]||{}).some(key=>['Número do Waybill','Ponto Responsável','Tempo de entrada  no ponto'].includes(key));}
export function buildAnjunKnowledge(filename,rows){
 const plan=planAnjunRows(filename,rows);
 if(plan.sla_days.length!==1)throw Error('Importação Anjun exige um relatório por data de entrada no ponto.');
 return {reportKind:'anjun_received_cohort',filename,rowCount:rows.length,reportDate:plan.sla_days[0].date,metadata:plan.import_batches.metadata,orders:plan.orders,events:plan.order_events,operationalOrders:plan.operational_orders,shipmentDetails:plan.shipment_details};
}
export function anjunDashboardResults(knowledgeList){return knowledgeList.filter(k=>k.reportKind==='anjun_received_cohort').flatMap(k=>summarizeAnjunOperations(k.operationalOrders).map(day=>({source:'anjun',date:day.date,data:day,fileSize:0})));}
export function mergeAnjunHistory(previous,incoming){
 if(!incoming.length)return [];
 const {unit,operational_date:day}=incoming[0];
 if(unit!=='rbp'||[...previous,...incoming].some(o=>o.source!=='Anjun'||o.unit!==unit||o.operational_date!==day||!o.order_key))throw Error('Histórico Anjun contém outra unidade ou data. Nenhum dado foi gravado.');
 return reconcileAnjunPlan({operational_orders:incoming,import_batches:{metadata:{}}},previous,unit,day).plan.operational_orders;
}

export function mergeAnjunCurrentOrders(previous,incoming){
 if([...previous,...incoming].some(o=>o.source!=='anjun'||o.unit!=='rbp'||!o.order_key))throw Error('Pedidos Anjun contêm outra unidade ou fonte.');
 const existing=new Map(previous.map(o=>[o.order_key,o]));
 return incoming.map(row=>{
  const old=existing.get(row.order_key);if(!old)return row;
  const recent=!!row.last_event_at&&(!old.last_event_at||Date.parse(row.last_event_at)>=Date.parse(old.last_event_at)),value={...old,...row};
  value.first_received_at=!old.first_received_at?row.first_received_at:!row.first_received_at?old.first_received_at:Date.parse(old.first_received_at)<Date.parse(row.first_received_at)?old.first_received_at:row.first_received_at;
  for(const field of ['last_ofd_at','last_delivered_at','last_problem_at','last_event_at'])value[field]=anjunLatest(old[field],row[field]);
  for(const field of ['last_driver_key','last_driver_name','last_problem_reason','last_import_kind','last_import_file'])value[field]=recent?row[field]??old[field]:old[field]??row[field];
  value.current_status=value.last_delivered_at?'delivered':recent?row.current_status:old.current_status;
  return value;
 });
}

export function applyAnjunReceipts(history,payload){
 if(payload?.basis!=='same_day_received'||!Array.isArray(payload.rows))throw Error('Base de recebidos indisponível.');
 const days=new Map(history.map(day=>[day.date,{...day}]));
 const groups=new Map();
 for(const row of payload.rows){
  if(!(row.source==='anjun'&&row.unit==='rbp'||row.source==='imile'&&['maua','maua2','rbp'].includes(row.unit)||row.source==='jt'&&['maua','rbp'].includes(row.unit))||!/^\d{4}-\d{2}-\d{2}$/.test(row.date))throw Error('Recebidos fora do escopo.');
  const [total,routed,delivered,pending]=[row.total,row.routed,row.delivered,row.pending].map(Number);
  if(![total,routed,delivered,pending].every(n=>Number.isSafeInteger(n)&&n>=0)||routed>total||delivered>total||pending!==total-delivered)throw Error('Totais de recebidos Anjun inconsistentes.');
  const rawTotal=Number(row.raw_total??total),triage=Number(row.triage??0),unknown=Number(row.unknown??0);
  if(![rawTotal,triage,unknown].every(n=>Number.isSafeInteger(n)&&n>=0)||rawTotal!==total+triage+unknown)throw Error('Abrangência dos recebidos inconsistente.');
  const data={total,entregues:delivered,pendentes:pending,recebidos:total,rota_total:routed,rota_entregues:delivered,rota_pendentes:Math.max(0,routed-delivered),problematicos:0,desconsiderados:triage,sla:total?Math.round(1000*delivered/total)/10:0,drivers:[],delivery_basis:'same_day_received',receipt_audit:{raw_total:rawTotal,triage,unknown,cities:Array.isArray(row.triage_cities)?row.triage_cities:[],territory_applied:payload.territoryApplied===true}};
  const key=row.date+'|'+row.source;if(!groups.has(key))groups.set(key,{date:row.date,source:row.source,units:{}});
  if(groups.get(key).units[row.unit])throw Error('Recebidos duplicados para unidade/data.');groups.get(key).units[row.unit]=data;
 }
 for(const group of groups.values()){
  const day=days.get(group.date)||{date:group.date},parts=Object.values(group.units),total=parts.reduce((s,u)=>s+u.total,0),delivered=parts.reduce((s,u)=>s+u.entregues,0),routed=parts.reduce((s,u)=>s+u.rota_total,0);
  day[group.source+'_received']={...parts[0],total,recebidos:total,entregues:delivered,pendentes:total-delivered,rota_total:routed,rota_entregues:delivered,rota_pendentes:Math.max(0,routed-delivered),desconsiderados:parts.reduce((s,u)=>s+u.desconsiderados,0),sla:total?Math.round(1000*delivered/total)/10:0,by_unit:group.units};days.set(group.date,day);
 }
 return [...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
}

