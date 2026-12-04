import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('statement-level access check preserves tester isolation for reads and writes',async()=>{
 const db=new PGlite(),tables=['orders','operational_orders','sla_days'];
 const normal='11111111-1111-4111-8111-111111111111',tester='22222222-2222-4222-8222-222222222222';
 try{
  await db.exec(`CREATE ROLE authenticated;CREATE SCHEMA app;CREATE SCHEMA auth;
   CREATE TABLE app.profiles(user_id uuid,role text);
   INSERT INTO app.profiles VALUES('${normal}','admin'),('${tester}','tester');
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claim.sub',true)::uuid$$;
   CREATE FUNCTION app.is_fixed_access_account() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO app,pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM app.profiles WHERE user_id=auth.uid() AND role='tester')$$;
   GRANT USAGE ON SCHEMA app,auth TO authenticated;`);
  for(const table of tables)await db.exec(`CREATE TABLE public.${table}(id int PRIMARY KEY);INSERT INTO public.${table} VALUES(1),(2);
   ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;GRANT SELECT,INSERT,UPDATE,DELETE ON public.${table} TO authenticated;
   CREATE POLICY authenticated_all ON public.${table} FOR ALL TO authenticated USING(true) WITH CHECK(true);
   CREATE POLICY fixed_access_isolation ON public.${table} AS RESTRICTIVE FOR ALL TO authenticated USING(NOT app.is_fixed_access_account()) WITH CHECK(NOT app.is_fixed_access_account());`);
  const asUser=async(id,query)=>{await db.exec('BEGIN');try{await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[id]);await db.exec('SET LOCAL ROLE authenticated');return (await db.query(query)).rows;}finally{await db.exec('ROLLBACK')}};
  const verify=async()=>{for(const table of tables){
   assert.equal((await asUser(normal,`SELECT count(*)::int n FROM public.${table}`))[0].n,2);
   assert.equal((await asUser(tester,`SELECT count(*)::int n FROM public.${table}`))[0].n,0);
   await asUser(normal,`INSERT INTO public.${table} VALUES(3)`);
   await assert.rejects(()=>asUser(tester,`INSERT INTO public.${table} VALUES(3)`),e=>e.code==='42501');
   assert.deepEqual(await asUser(tester,`UPDATE public.${table} SET id=3 WHERE id=1 RETURNING id`),[]);
   assert.deepEqual(await asUser(tester,`DELETE FROM public.${table} RETURNING id`),[]);
  }};
  await verify();await db.exec(await readFile('supabase/migrations/20261204050456_sla_rls_statement_cache.sql','utf8'));await verify();
  for(const table of tables)assert.equal((await db.query(`SELECT count(*)::int n FROM public.${table}`)).rows[0].n,2);
 }finally{await db.close()}
});
