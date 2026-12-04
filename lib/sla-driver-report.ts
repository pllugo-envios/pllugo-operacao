
export type SlaReportScope={isAdmin?:boolean;units:string[]};
type ReportDriver={name:string;client:string;total:number;delivered:number;pending:number;sla:number};
const units:Record<string,string>={maua:'Mauá - Unidade 1',maua2:'Mauá - Unidade 2',rbp:'Ribeirão Pires'};
const carriers:Record<string,string>={pllugo:'Pllugo',jt:'J&T',jt_real:'J&T',imile:'iMile',anjun:'Anjun'};
const clientNames=['Pllugo','J&T','iMile','Anjun'];
const clean=(v:string)=>v.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[\u2010-\u2015\u2212]/g,'-').replace(/\s+/g,' ').trim();
const count=(n:any)=>{if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>1e9)throw Error('Quantidade inválida no relatório.');return n};
const text=(v:any,max=180)=>{if(typeof v!=='string'||v.length>max)throw Error('Texto inválido no relatório.');return clean(v)};
const isoDate=(v:any)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v+'T12:00:00Z'))||new Date(v+'T12:00:00Z').toISOString().slice(0,10)!==v)throw Error('Período inválido.');return v};
const rate=(total:number,delivered:number)=>total?Math.round(1000*delivered/total)/10:0;

export function parseSlaDriverReport(input:any,scope:SlaReportScope){
 if(input?.kind!==undefined&&!['drivers','offenders'].includes(input.kind))throw Error('Tipo de relatório inválido.');const kind=input?.kind==='offenders'?'offenders':'drivers';
 if(input?.basis!==undefined&&input.basis!=='movements')throw Error('Critério do relatório inválido.');const movement=input?.basis==='movements';
 if(!input||!Object.hasOwn(carriers,input.carrier)||!['all',...Object.keys(units)].includes(input.unit))throw Error('Filtro inválido para o relatório.');
 const allowed=scope?.isAdmin?Object.keys(units):(scope?.units||[]).filter(u=>Object.hasOwn(units,u));
 if(!allowed.length||(input.unit!=='all'&&!allowed.includes(input.unit)))throw Error('Unidade não permitida.');
 const start=isoDate(input.start),end=isoDate(input.end);if(start>end)throw Error('Período inválido.');
 if(!Array.isArray(input.drivers)||!input.drivers.length)throw Error('Nenhum motorista encontrado para os filtros selecionados.');
 if(input.drivers.length>5000)throw Error('Selecione um período menor para gerar até 5.000 motoristas.');
 const drivers:ReportDriver[]=input.drivers.map((d:any)=>{
  const name=text(d.name);if(!name||!clientNames.includes(d.carrier))throw Error('Motorista inválido no relatório.');
  const total=count(d.total),delivered=count(d.delivered),pending=count(d.pendentes);if(movement?pending>total:delivered>total||pending!==total-delivered)throw Error('Totais do motorista não conferem.');
  const clients=Array.isArray(d.carriers)&&d.carriers.length?d.carriers:[d.carrier];if(clients.length>4||clients.some((c:any)=>!clientNames.includes(c)))throw Error('Cliente inválido.');
  return {name,client:[...new Set(clients)].join(' / '),total,delivered,pending,sla:rate(total,delivered)};
 });
 const s=input.summary;if(!s)throw Error('Resumo da operação indisponível.');
 const total=count(s.routeTotal),delivered=count(s.routeDelivered),pending=count(s.routePending),activeDrivers=count(s.activeDrivers);
 const personKey=(driver:ReportDriver)=>{const name=movement&&input.unit==='all'?driver.name.replace(/ · (?:Mauá · Unidade [12]|Ribeirão Pires)$/,''):driver.name;return name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9\s]/g,' ').replace(/\s+/g,' ').trim().toLowerCase()};
 if((movement?pending>total:delivered>total||pending!==total-delivered)||activeDrivers<new Set(drivers.map(personKey)).size)throw Error('Totais da operação não conferem.');
 const selected=kind==='offenders'?drivers.filter(d=>d.sla<90&&d.pending>20):drivers;if(!selected.length)throw Error('Nenhum motorista com SLA abaixo de 90% e mais de 20 pedidos pendentes nos filtros selecionados.');
 return {kind,unit:input.unit as string,unitLabel:input.unit==='all'?(allowed.length===3?'Todas as unidades':allowed.map(u=>units[u]).join(' / ')):units[input.unit],carrier:input.carrier as string,carrierLabel:carriers[input.carrier],basis:movement?'movements':'cohort',start,end,search:kind==='offenders'?'':text(input.search||'',200),drivers:selected,people:new Set(selected.map(personKey)).size,summary:{total,delivered,pending,activeDrivers,received:s.received==null?null:count(s.received),sla:rate(total,delivered)}};
}

export type SlaDriverReport=ReturnType<typeof parseSlaDriverReport>;
