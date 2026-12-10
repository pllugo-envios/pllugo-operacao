import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const source=await readFile('modules/sla/source.html','utf8');
const code=[...source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0];
const tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const names=['applyRobotManualImports','robotLocalFlow','robotLocalRequestActive','robotLocalResolveButton','robotImportOverdue','robotImportInfo','refreshRobotPanel','robotTimeAgo'];
const functions=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n');
const now=Date.parse('2026-12-02T14:00:00-03:00');
function harness(rows=[],receipts=[]){
 const body={innerHTML:''},badge={style:{},title:''};let queries=0;
 class Clock extends Date {static now(){return now}}
 const scope={Date:Clock,Intl,Number,NaN,robotHasAccess:true,robotPanelBusy:false,robotAccessEpoch:1,robotLoginPending:new Set(),robotDailyLoginDue:()=>false,robotStartableFlow:()=>false,robotLiveUrl:()=>null,escapeHTML:v=>String(v),$:s=>s==='#robot-panel-body'?body:badge,sb:{from(table){queries++;if(table==='robot_manual_import_status')return{select:async()=>({data:receipts,error:null})};if(table==='robot_local_requests')return{select(){return this},in(){return this},order(){return this},limit:async()=>({data:[],error:null})};assert.equal(table,'robot_flow_status');return {select(){return this},order(column){return column==='name'?Promise.resolve({data:rows,error:null}):this}}}}};
 vm.createContext(scope);vm.runInContext(functions,scope);return {scope,body,badge,queries:()=>queries};
}
test('alerta somente após uma hora desde a última importação confirmada',()=>{
 const {scope}=harness();
 for(const age of [0,3599999,3600000,3600001,7200000])assert.equal(scope.robotImportOverdue({last_import_at:new Date(now-age).toISOString()},now),age>3600000);
 for(const timestamp of [null,undefined,'','invalid',new Date(now+60000).toISOString()])assert.equal(scope.robotImportOverdue({last_import_at:timestamp},now),false);
});
test('tentativa recente, login e atualização em andamento não escondem dados antigos',()=>{
 const {scope}=harness();for(const status of ['completed','error','running','needs_attention'])assert.equal(scope.robotImportOverdue({status,last_import_at:new Date(now-7200000).toISOString(),started_at:new Date(now-60000).toISOString(),finished_at:new Date(now-30000).toISOString(),message:'Acesso validado;'}),true);
});
test('sinal amarelo identifica relatórios antigos, inclusive importação manual pausada, sem solicitar execução',async()=>{
 const flow={name:'iMile — Mauá',id:'imile-ofd-maua',status:'completed',enabled:false,message:'Importação manual. Dados importados no dashboard.',last_import_at:new Date(now-3600001).toISOString(),last_report_date:'2026-12-02',finished_at:new Date(now-60000).toISOString()};
 const h=harness([flow,{...flow,name:'Anjun — Ribeirão Pires',id:'anjun-entrada-rbp',enabled:true,last_import_at:new Date(now-300000).toISOString()}]);await h.scope.refreshRobotPanel();
 assert.equal(h.badge.style.display,'');assert.equal(h.badge.style.backgroundColor,'#d98309');assert.equal(h.queries(),2);
 assert.equal((h.body.innerHTML.match(/class="robot-import-warning"/g)||[]).length,1);assert.match(h.body.innerHTML,/Mais de 1h sem atualização/);assert.match(h.body.innerHTML,/Atualização automática pausada/);
});
test('erro continua vermelho; atualização bem-sucedida remove o aviso de tempo',async()=>{
 const flow={name:'Anjun — Ribeirão Pires',id:'anjun-entrada-rbp',enabled:true,status:'error',last_import_at:new Date(now-7200000).toISOString()};
 const h=harness([flow]);await h.scope.refreshRobotPanel();assert.equal(h.badge.style.backgroundColor,'#e5484d');assert.match(h.body.innerHTML,/robot-import-warning/);
 flow.status='completed';flow.last_import_at=new Date(now).toISOString();await h.scope.refreshRobotPanel();assert.equal(h.badge.style.display,'none');assert.doesNotMatch(h.body.innerHTML,/robot-import-warning/);
});

test('Anjun manual mantém o horário real da importação e remove ações e falhas de login antigas',async()=>{
 for(const status of ['needs_attention','error','running']){
  const flow={id:'anjun-entrada-rbp',name:'Anjun — Ribeirão Pires',enabled:false,status,message:'Aguardando verificação de login.',last_import_at:new Date(now-300000).toISOString(),last_report_date:'2026-12-02',started_at:new Date(now-60000).toISOString(),live_view_url:'https://www.browserbase.com/sessions/test'};
  const h=harness([flow]);h.scope.robotStartableFlow=()=>true;h.scope.robotLiveUrl=value=>value;await h.scope.refreshRobotPanel();
  assert.match(h.body.innerHTML,/Manual · 02\/12\/2026, 13:55/);assert.match(h.body.innerHTML,/Última importação manual/);assert.match(h.body.innerHTML,/Atualização automática pausada/);
  assert.doesNotMatch(h.body.innerHTML,/data-robot-login|data-robot-mobile|Resolver acesso|Resolver login|Falha na última tentativa|Atualizando automaticamente/);assert.equal(h.badge.style.display,'none');
  flow.last_import_at=new Date(now-7200000).toISOString();await h.scope.refreshRobotPanel();assert.equal(h.badge.style.backgroundColor,'#d98309');assert.match(h.body.innerHTML,/Mais de 1h sem atualização/);
 }
});

test('Chrome local mantém as quatro fontes visíveis com nuvem desligada, sem rotular como manual nem abrir acesso remoto',async()=>{
 const rows=['imile-ofd-maua','imile-ofd-rbp','imile-ofd-maua2','anjun-entrada-rbp'].map(id=>({id,name:id,enabled:false,schedule:{execution:'local_chrome'},status:'completed',message:'Dados importados no dashboard.',last_import_at:new Date(now-60000).toISOString(),last_report_date:'2026-12-02'}));
 const h=harness(rows);h.scope.robotStartableFlow=()=>true;await h.scope.refreshRobotPanel();
 assert.equal((h.body.innerHTML.match(/Chrome local ·/g)||[]).length,4);assert.doesNotMatch(h.body.innerHTML,/Manual ·|Atualização automática pausada|data-robot-login|data-robot-mobile/);
 rows[3].status='needs_attention';await h.scope.refreshRobotPanel();assert.equal(h.badge.style.backgroundColor,'#e5484d');assert.match(h.body.innerHTML,/data-robot-local="anjun-entrada-rbp"/);assert.match(h.body.innerHTML,/valide no Chrome para continuar/);
 rows[3].status='running';rows[3].started_at=new Date(now-30000).toISOString();await h.scope.refreshRobotPanel();assert.match(h.body.innerHTML,/Atualizando no Chrome local/);
});

test('manual confirmado remove aviso antigo sem encerrar login pendente; automático mais recente tem prioridade',async()=>{
 const flow={id:'imile-ofd-rbp',name:'iMile Ribeirão',schedule:{execution:'local_chrome'},enabled:false,status:'needs_attention',run_id:'active-login',last_import_at:new Date(now-7200000).toISOString(),last_report_date:'2026-12-01'};
 const receipt={flow_id:flow.id,report_date:'2026-12-02',imported_at:new Date(now-300000).toISOString()},h=harness([flow],[receipt]);
 await h.scope.refreshRobotPanel();assert.doesNotMatch(h.body.innerHTML,/Mais de 1h sem atualização/);assert.match(h.body.innerHTML,/Última importação manual: 02\/12\/2026, 13:55/);assert.match(h.body.innerHTML,/data-robot-local="imile-ofd-rbp"/);assert.equal(h.badge.style.backgroundColor,'#e5484d');
 const merged=h.scope.applyRobotManualImports([flow],[receipt])[0];assert.equal(merged.run_id,'active-login');assert.equal(merged.status,'needs_attention');assert.equal(merged.last_import_method,'manual');
 flow.last_import_at=new Date(now).toISOString();const automatic=h.scope.applyRobotManualImports([flow],[receipt])[0];assert.equal(automatic,flow);assert.equal(automatic.last_import_method,undefined);
});
