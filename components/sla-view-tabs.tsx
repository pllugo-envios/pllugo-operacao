import {SLA_DASHBOARD_VIEWS,isSlaDashboard} from '../lib/app-modules';

export default function SlaViewTabs({view,onNavigate}:{view:string,onNavigate:(view:string)=>void}){
 if(!isSlaDashboard(view))return null;
 return <div className="slaviewbar"><div className="slaviewtabs" role="tablist" aria-label="Gestão de SLA">{SLA_DASHBOARD_VIEWS.map(([key,label],index)=><button key={key} id={'sla-tab-'+key.slice(4)} type="button" role="tab" aria-selected={view===key} aria-controls="sla-dashboard-panel" tabIndex={view===key?0:-1} onClick={()=>{if(view!==key)onNavigate(key)}} onKeyDown={event=>{
  const next=event.key==='Home'?0:event.key==='End'?SLA_DASHBOARD_VIEWS.length-1:event.key==='ArrowRight'?(index+1)%SLA_DASHBOARD_VIEWS.length:event.key==='ArrowLeft'?(index+SLA_DASHBOARD_VIEWS.length-1)%SLA_DASHBOARD_VIEWS.length:null;
  if(next===null)return;event.preventDefault();event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();if(SLA_DASHBOARD_VIEWS[next][0]!==view)onNavigate(SLA_DASHBOARD_VIEWS[next][0]);
 }}>{label}</button>)}</div></div>;
}
