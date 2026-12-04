import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFile} from 'node:fs/promises';

test('period cache reuses in-flight/month results, is bounded and invalidates after imports',async()=>{
 const source=await readFile('modules/sla/operation.js','utf8'),tree=ts.createSourceFile('operation.js',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const functions=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&['clearOperationCache','operationPeriodCache'].includes(n.name?.text)).map(n=>n.getText(tree)).join('\n');
 const scope=vm.createContext({});vm.runInContext("let OPERATION_CACHE={};const OPERATION_PERIODS=new Map();"+functions,scope);
 const month=vm.runInContext("operationPeriodCache('2026-11-01|2026-11-30')",scope);month.data={rows:[{total:100,delivered:95}]};month.pending=Promise.resolve();month.checked=123;
 vm.runInContext("operationPeriodCache('2026-12-04|2026-12-04')",scope);
 assert.equal(vm.runInContext("operationPeriodCache('2026-11-01|2026-11-30')",scope),month);
 assert.equal(vm.runInContext("OPERATION_PERIODS.size",scope),2);
 for(let i=0;i<10;i++){scope.key='range-'+i;vm.runInContext('operationPeriodCache(key)',scope)}
 assert.equal(vm.runInContext('OPERATION_PERIODS.size',scope),8);
 vm.runInContext('clearOperationCache()',scope);assert.equal(vm.runInContext('OPERATION_PERIODS.size',scope),0);assert.equal(vm.runInContext('OPERATION_CACHE.data',scope),null);
});

test('monthly summary avoids hidden Base scans and Tower hydrates full snapshots before saving',async()=>{
 const source=await readFile('modules/sla/source.html','utf8');
 const tree=ts.createSourceFile('source.js',source.slice(source.indexOf('async function fetchAllRows')),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 const fn=name=>tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name)?.getText(tree)||'';
 const render=fn('renderAllV2');assert.ok(render.includes("if(state.mode==='base')ensureBaseKnowledge()"));assert.ok(!render.includes("state.mode==='geral'||"));
 const capture=fn('captureTowerSnapshot');assert.ok(capture.indexOf("fetchAllRows('sla_days'")<capture.indexOf(".upsert("));assert.ok(capture.includes('src._unitSummary'));
 const ensure=fn('ensureUnitBreakdownForCurrentRange');assert.ok(ensure.includes("q.summary('dashboard')"));assert.ok(ensure.includes("state.mode !== 'torre'"));
 assert.ok(source.includes("if(typeof clearOperationCache==='function')clearOperationCache()"));
});
