const STATIONS={'DS MAU':'maua','DS PMU':'maua2','DS RBI':'rbp'};
const text=v=>String(v??'').trim();
export function imileScanTime(value){
 const s=text(value);if(!s||s==='-')return null;
 const m=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(s);
 if(!m||new Date(m[1]+'T12:00:00Z').toISOString().slice(0,10)!==m[1]||+m[2]>23||+m[3]>59||+m[4]>59)throw Error('Horário iMile inválido.');
 return m[1]+'T'+m[2]+':'+m[3]+':'+m[4]+'-03:00';
}
export function imileScanKind(rows){const h=Object.keys(rows[0]||{});if(['Scan Time','Waybill Number','Scan Station'].every(k=>h.includes(k)))return 'received';if(['Scan time','Waybill No.','Scan station','Delivered time'].every(k=>h.includes(k)))return 'routes';return null;}
export function planImileScans(filename,rows,{fingerprint,unit,date,expected,observedAt}={}){
 const kind=imileScanKind(rows);if(!kind||!rows.length)throw Error('Relatório detalhado iMile não reconhecido.');
 if(!Object.values(STATIONS).includes(unit)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isSafeInteger(expected)||expected!==rows.length)throw Error('Escopo ou total da consulta iMile divergente.');
 if(!/^[a-f0-9]{64}$/.test(fingerprint||'')||!Number.isFinite(Date.parse(observedAt)))throw Error('Proveniência iMile inválida.');
 const events=new Map(),shipments=new Map(),unique=new Set();
 for(const row of rows){
  const station=text(row[kind==='received'?'Scan Station':'Scan station']),mapped=STATIONS[station];if(mapped!==unit)throw Error('Estação iMile diferente da consulta.');
  const key=text(row[kind==='received'?'Waybill Number':'Waybill No.']);if(!key||key.length>180)throw Error('Remessa iMile ausente ou inválida.');
  const at=imileScanTime(row[kind==='received'?'Scan Time':'Scan time']);if(!at||at.slice(0,10)!==date)throw Error('Leitura iMile fora da data consultada.');
  const delivered=kind==='routes'?imileScanTime(row['Delivered time']):null;
  const driverKey=kind==='routes'?text(row['DA Code'])||null:null,driverName=kind==='routes'?text(row['DA Name'])||null:null;
  const add=(type,time)=>{const eventKey=['imile',unit,key,type,time,driverKey||''].join('|');events.set(eventKey,{event_key:eventKey,unit,order_key:key,event_type:type,event_at:time,driver_key:driverKey,driver_name:driverName,station,station_code:text(row[kind==='received'?'Scan Station Code':'Scan station Code'])||null,source_filename:filename,metadata:{report_kind:kind}});};
  add(kind==='received'?'received':'ofd',at);if(delivered)add('delivered',delivered);unique.add(key);
  const detail={version:1,order_number:text(row['Order No.'])||null,customer_code:text(row['Client Code'])||null,customer_name:text(row['Client Name'])||null,recipient_area:text(row['Consignee Area'])||null,recipient_city:text(row['Destination City']||row['Consignee City'])||null,recipient_state:text(row['Consignee Province'])||null,recipient_postal_code:text(row['Consignee ZipCode'])||null,destination_station:text(row['Delivery Station'])||null,route_code:text(row['Route Code']||row['ConsigneeRouteCode'])||null,scan_type:text(row['Scan Type'])||null,next_step:text(row['Next Step'])||null,warning_reason:text(row['Warning Reason'])||null};
  shipments.set(key,{unit,order_key:key,details:Object.fromEntries(Object.entries({...shipments.get(key)?.details,...detail}).filter(([,v])=>v!==null)),observed_at:observedAt,source_filename:filename});
 }
 return {import_batches:{source:'imile',filename,file_fingerprint:fingerprint,report_date:date,row_count:rows.length,recognized_rows:unique.size,order_rows:unique.size,aggregate_rows:0,metadata:{parser_version:1,report_kind:'imile_scan_'+kind,import_method:'chrome_local',unit,date,raw_rows:rows.length,unique_orders:unique.size,duplicate_scan_rows:rows.length-unique.size,observed_at:observedAt}},events:[...events.values()],details:[...shipments.values()],coverage:{unit,date,kind,raw_rows:rows.length,unique_orders:unique.size,observed_at:observedAt,source_filename:filename},warnings:[]};
}
