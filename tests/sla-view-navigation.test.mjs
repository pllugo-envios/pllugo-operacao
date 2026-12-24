import test from 'node:test';
import assert from 'node:assert/strict';
import {slaMenuViewsFor,slaViewsFor,isSlaView,isSlaDashboard,canSla} from '../lib/app-modules.ts';

test('Gestão de SLA reúne as duas visões no menu e mantém a aba selecionada',()=>{
 const admin={role:'Administrador',accessLevel:'Administrador'};
 for(const view of ['SLA:geral','SLA:operacao']){
  const menu=slaMenuViewsFor(admin,view),entry=menu.filter(([,label])=>label==='Gestão de SLA');
  assert.equal(entry.length,1);assert.equal(entry[0][0],view);assert.ok(!menu.some(([,label])=>['SLA Geral','SLA Operação'].includes(label)));
  assert.equal(menu.length,4);assert.ok(isSlaView(view));assert.ok(isSlaDashboard(view));
 }
 assert.equal(slaMenuViewsFor(admin,'SLA:torre')[0][0],'SLA:geral');assert.ok(!isSlaDashboard('SLA:torre'));
});
test('menu agrupado preserva Torre, Base e acesso exclusivo do administrador ao Driver',()=>{
 const manager={role:'Supervisor',accessLevel:'Gestão'},worker={role:'Assistente',accessLevel:'Operacional'};
 assert.ok(canSla(manager));assert.ok(!canSla(worker));assert.ok(slaViewsFor(manager).some(([key])=>key==='SLA:operacao'));
 assert.deepEqual(slaMenuViewsFor(manager,'SLA:geral').map(([,label])=>label),['Gestão de SLA','Torre de Controle','Gestão de Base']);
});
