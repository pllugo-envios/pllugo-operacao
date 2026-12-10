import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {compileSlaQuery} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';
const admin='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',migration=await readFile('scripts/sql/robot-manual-imports.sql','utf8');
test('manual confirmation verifies saved unit totals, is administrator-only, atomic and cannot be directly forged',async()=>{
 const db=new PGlite();try{
  await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;GRANT USAGE ON SCHEMA auth TO authenticated;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   CREATE FUNCTION public.is_robot_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid()='${admin}'::uuid$$;
   CREATE TABLE public.robot_flows(id text PRIMARY KEY);INSERT INTO public.robot_flows VALUES('imile-ofd-rbp'),('imile-ofd-maua'),('jms-sla-motorista-rbp');
   CREATE TABLE public.sla_days(date date,source text,by_unit jsonb,PRIMARY KEY(date,source));
   INSERT INTO public.sla_days VALUES('2026-12-08','imile','{"rbp":{"total":10,"entregues":8,"pendentes":2,"drivers":[{"total":10,"delivered":8}]},"maua":{"total":20,"entregues":19,"pendentes":1,"drivers":[{"total":20,"delivered":19}]}}');`);
  await db.exec(migration);
  const as=async(id,sql,values=[])=>{await db.exec('BEGIN');try{await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[id]);await db.exec('SET LOCAL ROLE authenticated');const result=await db.query(sql,values);await db.exec('COMMIT');return result.rows;}catch(e){await db.exec('ROLLBACK');throw e;}};
  const target={flow_id:'imile-ofd-rbp',report_date:'2026-12-08',total:10,delivered:8,pending:2},query='SELECT public.robot_confirm_manual_import($1::jsonb,$2::jsonb) value',confirm=(actor,targets)=>as(actor,query,[JSON.stringify(targets),JSON.stringify(['Relatório.xlsx'])]);
  await assert.rejects(()=>confirm(other,[target]),e=>e.code==='42501');await assert.rejects(()=>confirm('',[target]),e=>e.code==='42501');
  await assert.rejects(()=>confirm(admin,[{...target,delivered:9,pending:1}]),e=>e.code==='22023');
  await assert.rejects(()=>confirm(admin,[target,{...target,flow_id:'unknown'}]),e=>e.code==='22023');assert.equal((await db.query('SELECT count(*)::int n FROM robot_manual_imports')).rows[0].n,0);
  const saved=(await confirm(admin,[{...target,imported_by:other,imported_at:'2099-01-01'}]))[0].value.confirmed[0];assert.equal(saved.flow_id,target.flow_id);assert.ok(Math.abs(Date.parse(saved.imported_at)-Date.now())<10000);
  assert.equal((await db.query('SELECT imported_by FROM robot_manual_imports')).rows[0].imported_by,admin);
  assert.equal((await as(other,'SELECT * FROM robot_manual_import_status')).length,0);assert.equal((await as(admin,'SELECT * FROM robot_manual_import_status')).length,1);
  await assert.rejects(()=>as(admin,"UPDATE robot_manual_imports SET imported_at=now()"),e=>e.code==='42501');assert.equal((await db.query("SELECT has_function_privilege('anon','public.robot_confirm_manual_import(jsonb,jsonb)','EXECUTE') allowed")).rows[0].allowed,false);
  await assert.rejects(()=>confirm(admin,[target,target]),e=>e.code==='22023');
 }finally{await db.close();}
});
test('gateway binds JSON once and restricts confirmation/status to robot administrators',()=>{
 const q={schema:'public',rpc:'robot_confirm_manual_import',args:{p_targets:[{flow_id:'imile-ofd-rbp',report_date:'2026-12-08',total:10,delivered:8,pending:2}],p_filenames:['Relatório.xlsx']}};
 const c=compileSlaQuery(q,{isAdmin:true,units:[]});assert.equal(c.requiresRobot,true);assert.match(c.text,/::text::jsonb/);assert.deepEqual(JSON.parse(c.values[0]),q.args.p_targets);assert.throws(()=>compileSlaQuery(q,{isAdmin:false,units:['rbp']}));
 assert.equal(compileSlaQuery({schema:'public',table:'robot_manual_import_status',filters:[],orders:[]}).requiresRobot,true);assert.throws(()=>compileSlaQuery({schema:'public',table:'robot_manual_imports',op:'insert',rows:[{}],filters:[],orders:[]}));
});
