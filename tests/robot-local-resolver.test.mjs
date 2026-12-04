import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
const html=await readFile('modules/sla/source.html','utf8'),code=html.slice(html.indexOf('function robotStartableFlow('),html.indexOf("$('#login-form').addEventListener"));
const tree=ts.createSourceFile('resolver.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const functions=(...names)=>tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(tree)).join('\n');
test('Resolver local aparece somente na Anjun local, acompanha solicitação e permite nova tentativa após expiração',()=>{
 const scope={Date,escapeHTML:s=>String(s)};vm.createContext(scope);vm.runInContext(functions('robotLocalFlow','robotLocalRequestActive','robotLocalResolveButton'),scope);
 const flow={id:'anjun-entrada-rbp',schedule:{execution:'local_chrome'}};
 assert.match(scope.robotLocalResolveButton(flow),/>Resolver</);assert.equal(scope.robotLocalResolveButton({...flow,id:'imile-ofd-maua'}),'');assert.equal(scope.robotLocalResolveButton({...flow,schedule:{execution:'cloud'}}),'');
 const pending={status:'pending',requested_at:new Date().toISOString()};assert.match(scope.robotLocalResolveButton(flow,pending),/disabled/);
 const expired={...pending,requested_at:new Date(Date.now()-21*60000).toISOString()};assert.doesNotMatch(scope.robotLocalResolveButton(flow,expired),/disabled/);
});
test('ação local não abre Browserbase nem nova aba e exige acesso de administrador do robô',async()=>{
 for(const allowed of [false,true]){
  const calls=[],scope={robotHasAccess:allowed,window:{pllugoSlaScope:{isAdmin:allowed}},robotLoginPending:new Set(),robotLoginEpoch:1,refreshRobotPanel:async()=>{},refreshDashboardFromRobot:async()=>calls.push('refresh'),showToast:()=>{},Date,setTimeout:fn=>fn(),sb:{rpc:async(name,args)=>{calls.push({name,args});return{data:{request_id:'request'},error:null}},from:()=>({select:()=>({eq:()=>({single:async()=>({data:{status:'completed',message:'Atualizado'},error:null})})})})}};
  vm.createContext(scope);vm.runInContext(functions('requestRobotLocalUpdate'),scope);await scope.requestRobotLocalUpdate('anjun-entrada-rbp');assert.equal(calls.length,allowed?2:0);if(allowed){assert.equal(calls[0].name,'robot_request_local_update');assert.equal(calls[0].args.target_flow_id,'anjun-entrada-rbp');assert.equal(scope.robotLoginPending.size,0)}
 }
});
test('API permite RPC local protegida e leitura da fila, bloqueando escrita e escopos não administradores',()=>{
 const q={schema:'public',rpc:'robot_request_local_update',args:{target_flow_id:'anjun-entrada-rbp'}};
 assert.equal(compileSlaQuery(q,{isAdmin:true,units:[]}).requiresRobot,true);assert.throws(()=>compileSlaQuery(q,{isAdmin:false,units:['rbp']}));
 assert.equal(compileSlaQuery({schema:'public',table:'robot_local_requests',filters:[],orders:[]}).requiresRobot,true);
 assert.throws(()=>compileSlaQuery({schema:'public',table:'robot_local_requests',op:'insert',rows:[{}],filters:[],orders:[]}));
});
test('fila e RPC reais preservam autorização, deduplicação, execução local e histórico',async()=>{
 const db=new PGlite(),admin='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 try{
  await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   CREATE FUNCTION public.is_robot_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='${admin}'::uuid$$;
   GRANT USAGE ON SCHEMA auth TO authenticated;
   CREATE TABLE public.robot_flows(id text PRIMARY KEY,schedule jsonb);INSERT INTO public.robot_flows VALUES('anjun-entrada-rbp','{"execution":"local_chrome"}');`);
  await db.exec(await readFile('scripts/sql/robot-local-update.sql','utf8'));
  const as=async(id,query,values=[])=>{await db.exec('BEGIN');try{await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[id]);await db.exec('SET LOCAL ROLE authenticated');const result=await db.query(query,values);await db.exec('COMMIT');return result.rows;}catch(error){await db.exec('ROLLBACK');throw error}};
  const request=()=>as(admin,"SELECT public.robot_request_local_update('anjun-entrada-rbp') value");
  await assert.rejects(()=>as(other,"SELECT public.robot_request_local_update('anjun-entrada-rbp')"),e=>e.code==='42501');
  const first=(await request())[0].value,second=(await request())[0].value;assert.equal(first.request_id,second.request_id);
  assert.equal((await db.query('SELECT requested_by FROM public.robot_local_requests')).rows[0].requested_by,admin);
  assert.equal((await as(other,'SELECT * FROM public.robot_local_requests')).length,0);
  await assert.rejects(()=>as(admin,"UPDATE public.robot_local_requests SET status='completed'"),e=>e.code==='42501');
  await assert.rejects(()=>as(admin,"SELECT public.robot_request_local_update('imile-ofd-maua')"),e=>e.code==='22023');
  await db.exec("UPDATE public.robot_local_requests SET requested_at=now()-interval '21 minutes'");const third=(await request())[0].value;assert.notEqual(third.request_id,first.request_id);
  assert.equal((await db.query("SELECT count(*)::int n FROM public.robot_local_requests WHERE status='error'")).rows[0].n,1);
  await db.exec("UPDATE public.robot_local_requests SET status='completed' WHERE status='pending'");const fourth=(await request())[0].value;assert.notEqual(fourth.request_id,third.request_id);
  await db.exec("UPDATE public.robot_flows SET schedule='{}'");await assert.rejects(request,e=>e.code==='55000');
 }finally{await db.close()}
});
