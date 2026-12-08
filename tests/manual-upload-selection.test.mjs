import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
const source=await readFile('modules/sla/source.html','utf8'),start=source.indexOf("$('#upload-input').addEventListener('change', (e) => {"),end=source.indexOf('\n});',start),handler=source.slice(start,end+4);
test('upload conserva arquivos durante carregamento assíncrono e permite selecionar o mesmo arquivo novamente',async()=>{
 let listener,finished;const picked=[{name:'relatorio.xlsx'}],live=picked.slice(),scope={$:()=>({addEventListener:(_,fn)=>listener=fn}),handleFilesSelected:async files=>{await Promise.resolve();finished=Array.from(files);}};
 vm.createContext(scope);vm.runInContext(handler,scope);
 const target={files:live,set value(value){assert.equal(value,'');live.length=0;}};listener({target});await new Promise(r=>setImmediate(r));
 assert.equal(live.length,0);assert.deepEqual(finished,picked);
});
