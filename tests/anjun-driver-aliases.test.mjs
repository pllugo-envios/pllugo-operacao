import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';
const html=await readFile('modules/sla/source.html','utf8'),code=html.slice(html.indexOf('const DRIVER_NAME_ALIASES'),html.indexOf('function isInternalDriver'));
const model=ts.createSourceFile('operation.js',await readFile('modules/sla/operation.js','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const context={round1:n=>Math.round(n*10)/10,TARGET_SLA:95,isInternalDriver:()=>false};vm.createContext(context);vm.runInContext(code,context);vm.runInContext(model.statements.filter(n=>ts.isFunctionDeclaration(n)&&['operationTarget','operationDrivers'].includes(n.name?.text)).map(n=>n.getText(model)).join('\n'),context);
test('contas Anjun e variações confirmadas usam o nome canônico sem perder volume',()=>{
 assert.equal(context.normalizeDriverName('ThalyaalmeidaD239'),context.normalizeDriverName('ThalyaAlmeidaRibeiroD239'));
 assert.equal(context.normalizeDriverName('RafaeldenisD239'),context.normalizeDriverName('Rafael Denis Vieira'));
 assert.notEqual(context.normalizeDriverName('EdilaineFernandesD239'),context.normalizeDriverName('Edilaine Silva Dos Santos'));
 const rows=[['ThalyaalmeidaD239',10,2,8],['ThalyaAlmeidaRibeiroD239',20,10,10]].map(([driver_name,total,delivered,pending])=>({driver_name,total,delivered,pending,source:'Anjun',unit:'rbp',date:'2026-12-02'}));
 const before=JSON.stringify(rows),drivers=context.operationDrivers(rows,'anjun');assert.equal(drivers.length,1);assert.equal(drivers[0].total,30);assert.equal(drivers[0].delivered,12);assert.equal(drivers[0].pendentes,18);assert.equal(drivers[0].aliases.length,2);assert.equal(JSON.stringify(rows),before);
 assert.equal(context.driverSourceKeys(drivers[0]).includes('thalyaalmeidad239'),true);assert.equal(context.driverSourceKeys(drivers[0]).includes('thalyaalmeidaribeirod239'),true);
});
