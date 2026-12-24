// Module navigation is the shared registry for menus, restored views and access.
export const SLA_DASHBOARD_VIEWS=[['SLA:geral','SLA Geral'],['SLA:operacao','SLA Operação']] as const;
export const SLA_VIEWS=[...SLA_DASHBOARD_VIEWS,['SLA:torre','Torre de Controle'],['SLA:base','Gestão de Base'],['SLA:driver','Operação Driver']] as const;
export const isSlaDashboard=(view:string)=>SLA_DASHBOARD_VIEWS.some(([key])=>key===view);
export const isSlaView=(view:string)=>SLA_VIEWS.some(([key])=>key===view);
export const canSla=(user:any)=>user?.accessLevel ? ['Administrador','Gestão'].includes(user.accessLevel) : ['Administrador','Supervisor','Líder de base'].includes(user?.role);
export const slaLabel=(view:string)=>SLA_VIEWS.find(([key])=>key===view)?.[1]||'Operação';

export const slaViewsFor=(user:any)=>SLA_VIEWS.filter(([key])=>key!=='SLA:driver'||user?.role==='Administrador');
// Keep both dashboard routes valid for restored views and permissions, with one menu entry.
export const slaMenuViewsFor=(user:any,view:string)=>slaViewsFor(user).filter(([key])=>key!=='SLA:operacao').map(([key,label])=>key==='SLA:geral'?[view==='SLA:operacao'?view:key,'Gestão de SLA'] as const:[key,label] as const);
