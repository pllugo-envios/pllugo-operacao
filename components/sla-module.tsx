import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Settings2} from 'lucide-react';
import {asset,api,mobileControlApi} from '../lib/client-api';
import {forwardMobileControl} from '../lib/mobile-control';
import {loadCurrentMobileViewer} from '../lib/mobile-viewer-loader';
import {isSlaView,isSlaDashboard} from '../lib/app-modules';
import SlaViewTabs from './sla-view-tabs';
import SlaReportViewer from './sla-report-viewer';
import type {ReportImage} from '../lib/sla-driver-report-image';
import {copySlaOrderIds} from '../lib/sla-copy-orders';
export default function SlaModule({view,onExpired,onNavigate}:{view:string,onExpired:()=>void,onNavigate:(view:string)=>void}){
 const bootDeadline=useRef<ReturnType<typeof setTimeout>|null>(null),frame=useRef<HTMLIFrameElement>(null),current=useRef(view),expired=useRef(onExpired),navigate=useRef(onNavigate),channel=useRef(crypto.randomUUID());
 const [reportImages,setReportImages]=useState<ReportImage[]|null>(null);
 const [headerStatus,setHeaderStatus]=useState({text:'Carregando…',motor:false,attention:false,warning:false,title:'Motor de dados'});
 const [identity,setIdentity]=useState<any>(null),[html,setHtml]=useState(''),[ready,setReady]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 current.current=view;expired.current=onExpired;navigate.current=onNavigate;
 useEffect(()=>{
  const abort=new AbortController();setError('');setIdentity(null);setHtml('');setReady(false);
  window.fetch(asset('/modules/sla/index.html')+'?v=20261107-import-history',{signal:abort.signal,cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Não foi possível carregar o módulo SLA.');return r.text()}).then(text=>setHtml(text.replace('<head>','<head><base href="'+new URL(asset('/modules/sla/'),document.baseURI).href+'"><meta name="pllugo-channel" content="'+channel.current+'">'))).catch(e=>{if(e.name!=='AbortError')setError(e.message)});
  api('/api/sla',{signal:abort.signal}).then(async r=>{if(r.status===401)expired.current();if(!r.ok)throw Error(await r.text());return r.json()}).then(setIdentity).catch(e=>{if(e.name!=='AbortError')setError(e.message)});
  bootDeadline.current=setTimeout(()=>setError('O módulo demorou a abrir. Tente novamente.'),30000);
  return()=>{abort.abort();if(bootDeadline.current)clearTimeout(bootDeadline.current)};
 },[revision]);
 useEffect(()=>{if(ready){setError('');if(bootDeadline.current)clearTimeout(bootDeadline.current)}},[ready]);
 useEffect(()=>{
  if(!identity)return;const abort=new AbortController();let active=0,exporting=false;
  const receive=async(event:MessageEvent)=>{
   const m=event.data;if(event.source!==frame.current?.contentWindow||event.origin!=='null'||m?.channel!==channel.current)return;
   const target=frame.current!.contentWindow!;
   if(m.type==='pllugo-sla-header'){setHeaderStatus({text:typeof m.text==='string'?m.text.slice(0,100):'Atualizado',motor:m.motor===true,attention:m.attention===true,warning:m.warning===true,title:typeof m.title==='string'?m.title.slice(0,150):'Motor de dados'});return}
   if(m.type==='pllugo-sla-view'){if(isSlaView(m.view)&&m.view!==current.current)navigate.current(m.view);return}
   if(m.type==='pllugo-sla-ready'){target.postMessage({type:'pllugo-sla-init',channel:channel.current,user:identity.user,scope:identity.scope,view:current.current},'*');setReady(true);return}
   if(m.type!=='pllugo-sla-request'||!Number.isSafeInteger(m.id)||active>=8)return;active++;
   try{
    if(m.payload?.copyOrders!==undefined){
     const data=await copySlaOrderIds(m.payload.copyOrders,navigator.clipboard);
     if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result:{data,error:null}},'*');return;
    }
    if(m.payload?.driverReport){
      if(exporting){target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result:{data:null,error:{message:'Um relatório já está sendo gerado.'}}},'*');return}
      exporting=true;
      try{
       const {createSlaDriverReportImages}=await import('../lib/sla-driver-report-image');
       const images=await createSlaDriverReportImages(m.payload.driverReport,{scope:identity.scope,signal:abort.signal});
       if(abort.signal.aborted)return;setReportImages(images);
       const data={images:images.length,rows:images.reduce((n,image)=>n+image.rows,0)};
       if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result:{data,error:null}},'*');
      }catch(e:any){if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result:{data:null,error:{message:e.message||'Não foi possível gerar as imagens. Tente novamente.'}}},'*')}
      finally{exporting=false}
      return;
    }
    if(m.payload?.mobileOpen){
      const flow=m.payload.mobileOpen.flow;
      if(!['jms-sla-motorista','jms-sla-motorista-rbp','anjun-entrada-rbp','imile-ofd-maua','imile-ofd-maua2','imile-ofd-rbp'].includes(flow))throw Error('Unidade inválida.');
      const started=Date.now(),device=crypto.randomUUID();
      await loadCurrentMobileViewer();if(abort.signal.aborted)return;
      await (window as any).PllugoMobileLogin.open({flow,isAllowed:()=>!abort.signal.aborted,onClose:()=>{if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-mobile-closed',channel:channel.current},'*')},
        transport:(path:string,body:any)=>mobileControlApi(path,body,abort.signal,device),getRunStatus:async(runId?:string)=>{
          const r=await api('/api/sla',{method:'POST',signal:abort.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({schema:'public',table:'robot_flow_status',op:'select',columns:'run_id,status,message,started_at,finished_at',filters:[{column:'id',op:'eq',value:flow}],orders:[],limit:1,offset:0,single:'required'})});
          if(!r.ok)return null;const value=await r.json();
          const run=value.data;
          if(!run||runId&&run.run_id!==runId||!runId&&Math.max(Date.parse(run.finished_at)||0,Date.parse(run.started_at)||0)<started-2000)return null;
          return {status:run.status,accessValidated:run.status==='completed'||run.status==='running'&&run.message==='Acesso validado. Atualizando relatório automaticamente.'};
        }});
      if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result:{data:true,error:null}},'*');
      return;
    }
    if(m.payload?.mobileControl){
      const result=await forwardMobileControl(m.payload.mobileControl,(path,body)=>mobileControlApi(path,body,abort.signal));
      if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result},'*');
      return;
    }
    const r=await api('/api/sla',{method:'POST',signal:abort.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(m.payload)});
    if(r.status===401){expired.current();return}
    const result=r.ok?await r.json():{data:null,error:{message:await r.text()}};
    if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result},'*');
   }catch{if(!abort.signal.aborted)target.postMessage({type:'pllugo-sla-result',channel:channel.current,id:m.id,result:{data:null,error:{message:'Falha de conexão. Atualize o módulo.'}}},'*')}finally{active--}
  };
  addEventListener('message',receive);return()=>{(window as any).PllugoMobileLogin?.close();abort.abort();removeEventListener('message',receive)};
 },[identity]);
 useEffect(()=>{if(ready)frame.current?.contentWindow?.postMessage({type:'pllugo-sla-navigate',channel:channel.current,view},'*')},[view,ready]);
 const headerSlot=document.getElementById('sla-header-tools');
 return <section className="slamodule">
 <SlaViewTabs view={view} onNavigate={onNavigate}/>
 {headerSlot&&createPortal(<div className="slaheadertools"><span className="slaupdated"><i aria-hidden="true"/>{headerStatus.text}</span>{headerStatus.motor&&<button type="button" className="slamotor" aria-label="Motor de dados" title={headerStatus.title} onClick={()=>frame.current?.contentWindow?.postMessage({type:'pllugo-sla-motor',channel:channel.current},'*')}><Settings2 size={16}/>{headerStatus.attention&&<i className={headerStatus.warning?'warning':''}/>}</button>}</div>,headerSlot)}
 <div id="sla-dashboard-panel" className="slaframepanel" role={isSlaDashboard(view)?'tabpanel':undefined} aria-labelledby={isSlaDashboard(view)?'sla-tab-'+view.slice(4):undefined}>
 {error?<div role="alert" className="error">{error}<button onClick={()=>setRevision(n=>n+1)}>Tentar novamente</button></div>:<>{!ready&&<p role="status">Carregando Operação…</p>}{identity&&html&&<iframe ref={frame} key={revision} title="Operação SLA" srcDoc={html} sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox" allow="clipboard-write" referrerPolicy="strict-origin"/>}</>}
 </div>
 {reportImages&&<SlaReportViewer images={reportImages} onClose={()=>setReportImages(null)}/>}
 </section>
}
