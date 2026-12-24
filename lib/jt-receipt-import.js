const txt=v=>String(v??'').trim();
const key=v=>txt(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases={order:['Número de pedido JMS','Remessa','运单号','运单编号'],time:['Tempo de digitalização','扫描时间'],station:['Base de escaneamento','扫描网点'],type:['Tipo de bipagem','扫描类型'],city:['Município de Destino','目的城市','目的地城市'],zip:['CEP destino','目的地邮编'],destination:['Unidade de destino','目的网点']};
function columns(rows){const headers=Object.keys(rows[0]||{});return Object.fromEntries(Object.entries(aliases).map(([k,names])=>[k,headers.find(h=>names.some(n=>h===n||key(h)&&key(h)===key(n)))]));}
export function isJtReceiptRows(rows){const c=columns(rows);return ['order','time','station','type','city'].every(k=>!!c[k]);}
function scanTime(v){const s=txt(v),a=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(s),b=/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);const m=a||b&&[b[0],b[3],b[2],b[1],b[4],b[5],b[6]];if(!m||+m[4]>23||+m[5]>59||+m[6]>59)throw Error('Horário de recebimento J&T inválido.');const day=m[1]+'-'+m[2]+'-'+m[3];if(new Date(day+'T12:00:00Z').toISOString().slice(0,10)!==day)throw Error('Data J&T inválida.');return day+'T'+m[4]+':'+m[5]+':'+m[6]+'-03:00';}
export function planJtReceiptRows(filename,rows,fingerprint='',fileSize=0,{unit,date,expected}={}){
 if(!isJtReceiptRows(rows)||!rows.length)throw Error('Cabeçalhos de recebimento J&T não reconhecidos.');
 const c=columns(rows),orders=new Map(),events=new Map(),units=new Set(),dates=new Set();
 if(expected!==undefined&&rows.length!==expected)throw Error('Total bruto do recebimento J&T difere da consulta.');
 for(const r of rows){
  const station=txt(r[c.station]),u=/^F MAUA(?: 0?2)?-SP$/i.test(station)?'maua':/^F RBP-SP$/i.test(station)?'rbp':null;
  const at=scanTime(r[c.time]),day=at.slice(0,10),id=txt(r[c.order]);
  if(!u||unit&&u!==unit||date&&day!==date||!id||id.length>180)throw Error('Recebimento J&T fora da unidade/data consultada.');
  if(!['bipederecebimento','到件扫描'].includes(key(r[c.type]))&&txt(r[c.type])!=='到件扫描')throw Error('Tipo de bipagem J&T diferente de recebimento.');
  units.add(u);dates.add(day);
  const city=txt(r[c.city])||null,eventKey=['jt',u,id,'received',at,station].join('|');
  events.set(eventKey,{source:'jt',unit:u,order_key:id,tracking_number:id,event_key:eventKey,event_type:'received',event_at:at,location:station,source_report:'jt_received_scans',metadata:{filename,recipient_city:city,recipient_postal_code:c.zip?txt(r[c.zip]):null,destination_station:c.destination?txt(r[c.destination]):null}});
  const old=orders.get(id);if(old&&old.unit!==u)throw Error('Pedido J&T presente em unidades diferentes no arquivo.');
  orders.set(id,{source:'jt',unit:u,order_key:id,tracking_number:id,first_received_at:old?.first_received_at<at?old.first_received_at:at,last_event_at:old?.last_event_at>at?old.last_event_at:at,current_status:'received',last_import_kind:'jt_received_scans',last_import_file:filename});
 }
 if(units.size!==1||dates.size!==1)throw Error('Use um recebimento J&T por unidade e dia.');
 return {import_batches:{source:'jt',filename,file_fingerprint:fingerprint,row_count:rows.length,recognized_rows:orders.size,order_rows:orders.size,aggregate_rows:0,report_date:[...dates][0],metadata:{parser_version:1,report_kind:'jt_received_scans',unit:[...units][0],raw_rows:rows.length,unique_orders:orders.size,file_size:fileSize},warnings:[]},orders:[...orders.values()],order_events:[...events.values()],operational_orders:[],shipment_details:[],sla_days:[],sla_drivers:[],sla_drivers_sync:false,warnings:[]};
}
