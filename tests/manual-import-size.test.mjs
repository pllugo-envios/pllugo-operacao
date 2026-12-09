import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';
const html=await readFile('modules/sla/source.html','utf8'),code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0],tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),scope={TextEncoder};vm.createContext(scope);vm.runInContext(tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='chunkImportRows').getText(tree),scope);
test('batches account for UTF-8 bytes, preserve order and every unit, and respect the row cap',()=>{
 const rows=Array.from({length:5},(_,id)=>({id,by_unit:{rbp:{evidence:'ç'.repeat(160000)},maua:{total:7726}}}));
 const chunks=scope.chunkImportRows(rows,3,700000);assert.deepEqual(Array.from(chunks,c=>c.length),[2,2,1]);assert.deepEqual(Array.from(chunks).flat(),rows);
 for(const part of chunks)assert.ok(new TextEncoder().encode(JSON.stringify(part)).length+8192<=700000);
 assert.deepEqual(Array.from(scope.chunkImportRows(rows,1),c=>c.length),[1,1,1,1,1]);
});
test('one large day remains intact below the endpoint cap; unsafe rows fail before any batch is returned',()=>{
 const row={data:'x'.repeat(5*1024*1024)};assert.equal(scope.chunkImportRows([row],200)[0][0],row);
 assert.throws(()=>scope.chunkImportRows([{id:1},{data:'x'.repeat(8*1024*1024)}],200),/limite seguro/);
});
