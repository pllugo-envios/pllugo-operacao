import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFile} from 'node:fs/promises';
const html=await readFile('modules/sla/source.html','utf8'),code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0];
const tree=ts.createSourceFile('sla.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),scope={};vm.createContext(scope);
vm.runInContext(tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&['normalizeSearchText','inferUnitFromRow'].includes(n.name?.text)).map(n=>n.getText(tree)).join('\n'),scope);
test('J&T belongs to dispatch base even when signed at another station',()=>{
 assert.equal(scope.inferUnitFromRow({'Base de entrega':'F RBP-SP','Base de assinatura':'F MAUA-SP'}),'rbp');
 assert.equal(scope.inferUnitFromRow({'Base de entrega':'F MAUA-SP','Base de assinatura':'F RBP-SP'}),'maua');
 assert.equal(scope.inferUnitFromRow({'派件网点':'F RBP-SP','签收网点':'F MAUA-SP'}),'rbp');
 assert.equal(scope.inferUnitFromRow({'PDD de entrega':'Ribeirão Pires','Endereço':'Mauá'}),'rbp');
 assert.equal(scope.inferUnitFromRow({'Base de entrega':'OUTRA BASE','Base de assinatura':'F MAUA-SP'}),null);
 assert.equal(scope.inferUnitFromRow({'Base de entrega':'MAUA / RBP'}),null);
 assert.equal(scope.inferUnitFromRow({Station:'DS PMU'}),'maua2');
});
