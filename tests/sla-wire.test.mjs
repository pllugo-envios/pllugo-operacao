import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import postgres from 'postgres';
import {PGlite} from '@electric-sql/pglite';
import {compileSlaQuery} from '../supabase/functions/pllugo-operacao/lib/sla-query.ts';

// Use the production driver's real Parse/Describe/Bind sequence. PGlite's
// query() alone does not apply postgres.js's server-inferred serializers.
async function wireDatabase(run){
 const pg=new PGlite();await pg.waitReady;
 await pg.exec("CREATE TABLE orders(unit text);INSERT INTO orders VALUES('maua'),('maua2'),('rbp'),('unassigned');");
 const sockets=new Set(),server=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));let startup=true,buffer=Buffer.alloc(0),pending=[],chain=Promise.resolve();
  socket.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);while(buffer.length>=(startup?4:5)){
   const size=startup?buffer.readInt32BE(0):buffer.readInt32BE(1)+1;if(buffer.length<size)break;
   const frame=buffer.subarray(0,size);buffer=buffer.subarray(size);
   if(startup){startup=false;socket.write(Buffer.from('5200000008000000005a0000000549','hex'));continue}
   const tag=String.fromCharCode(frame[0]);if(tag==='X'){socket.end();continue}pending.push(frame);
   if(tag==='H'||tag==='S'||tag==='Q'){const bytes=Buffer.concat(pending);pending=[];chain=chain.then(async()=>{const result=await pg.execProtocolRaw(bytes);socket.write(Buffer.from(result))}).catch(error=>socket.destroy(error))}
  }});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const sql=postgres({host:'127.0.0.1',port:server.address().port,database:'test',username:'test',ssl:false,max:1,prepare:false,fetch_types:false,connect_timeout:3,onnotice:()=>{}});
 try{await run(sql)}finally{await sql.end({timeout:1});for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));await pg.close()}
}
const read={schema:'public',table:'orders',op:'select',columns:'unit',filters:[],orders:[{column:'unit'}],limit:1000,offset:0};
test('production driver preserves checked units instead of encoding the JSON text a second time',async()=>wireDatabase(async sql=>{
 const scope={isAdmin:false,allUnits:true,units:['maua','maua2','rbp'],labels:[]};const compiled=compileSlaQuery(read,scope);
 const broken=compiled.text.replace('::text::jsonb','::jsonb');
 assert.equal((await sql.unsafe(broken,compiled.values)).length,0,'reproduces the former empty manager response');
 assert.deepEqual((await sql.unsafe(compiled.text,compiled.values)).map(row=>row.unit),['maua','maua2','rbp']);
 const single=compileSlaQuery(read,{...scope,allUnits:false,units:['rbp']});assert.deepEqual((await sql.unsafe(single.text,single.values)).map(row=>row.unit),['rbp']);
 const foreign=compileSlaQuery({...read,filters:[{column:'unit',op:'eq',value:'maua'}]},{...scope,units:['rbp']});assert.equal((await sql.unsafe(foreign.text,foreign.values)).length,0);
}));

test('manual imports bind expanded rows as JSON once through the production driver, including insert, upsert and update',async()=>wireDatabase(async sql=>{
 await sql.unsafe('CREATE TABLE public.sla_days(date date,source text,total integer,by_unit jsonb,PRIMARY KEY(date,source));CREATE TABLE public.import_batches(id uuid PRIMARY KEY,source text,status text,metadata jsonb,imported_by uuid);');
 const payload={date:'2026-12-08',source:'imile',total:643,by_unit:{rbp:{total:643,entregues:614,drivers:[{name:'Motorista ç',total:20}]},maua:{total:100}}};
 const query=(table,extra)=>({schema:'public',table,op:'upsert',columns:'*',filters:[],orders:[],returning:true,...extra});
 const upsert=compileSlaQuery(query('sla_days',{rows:[payload],conflict:'date,source'}));
 await assert.rejects(sql.unsafe(upsert.text.replace('::text::jsonb','::jsonb'),upsert.values),e=>e.code==='22023');
 const rows=await sql.unsafe(upsert.text,upsert.values);assert.deepEqual(rows[0].by_unit,payload.by_unit);assert.equal(rows[0].total,643);
 const id='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222';
 const insert=compileSlaQuery(query('import_batches',{op:'insert',rows:[{id,source:'imile',status:'processing',metadata:{units:['rbp']}}],actorId:actor,operacaoActor:'app-owner'}));
 const first=(await sql.unsafe(insert.text,insert.values))[0];assert.equal(first.imported_by,actor);assert.deepEqual(first.metadata,{units:['rbp'],operacao_actor:'app-owner'});
 const update=compileSlaQuery(query('import_batches',{op:'update',rows:[{status:'success',metadata:{verified:true}}],filters:[{column:'id',op:'eq',value:id}]}));
 const saved=(await sql.unsafe(update.text,update.values))[0];assert.equal(saved.status,'success');assert.deepEqual(saved.metadata,{verified:true});assert.equal(saved.imported_by,actor);
}));
