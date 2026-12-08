import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
test('Anjun preserva abertura externa original; host aceita somente fluxos conhecidos, incluindo iMile local',async()=>{
 const source=await readFile('modules/sla/source.html','utf8'),viewer=await readFile('public/modules/sla/assets/mobile-jms.js','utf8'),host=await readFile('components/sla-module.tsx','utf8');
 assert.ok(source.includes("robotMobileAvailable() && robotJmsFlow(flowId)"));
 assert.ok(!source.includes("flowId==='anjun-entrada-rbp' ||"));
 assert.ok(host.includes("'jms-sla-motorista-rbp','anjun-entrada-rbp','imile-ofd-maua','imile-ofd-maua2','imile-ofd-rbp'].includes(flow)"));
 assert.ok(viewer.includes("anjun?/^[A-Za-z0-9]{4,10}$/:/^\\d{4,10}$/"));
 assert.ok(viewer.includes("Digite o código que aparece na imagem"));
 assert.ok(viewer.includes("Código inserido. Confirme o login na imagem acima."));
});
