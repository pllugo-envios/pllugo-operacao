import test from 'node:test';import assert from 'node:assert/strict';import {copySlaOrderIds} from '../lib/sla-copy-orders.ts';
test('cópia exige lista válida e só confirma depois da autorização real do navegador',async()=>{
 let written='';assert.deepEqual(await copySlaOrderIds(' A\nB\nA ',{writeText:async text=>{written=text}}),{copied:2});assert.equal(written,'A\nB');
 for(const input of [null,{},'', '\0', 'x'.repeat(181),'x'.repeat(2000001)])await assert.rejects(copySlaOrderIds(input,{writeText:async()=>{throw Error('não deve chegar ao clipboard')}}));
 await assert.rejects(copySlaOrderIds('A',undefined));await assert.rejects(copySlaOrderIds('A',{writeText:async()=>{throw Error('Permissão negada')}}),/Permissão negada/);
});
