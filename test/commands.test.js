import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { CommandCatalog } from '../server/commands.js';
import { filterCommands } from '../public/js/commands.js';

// O `claude` falso fica fora de test/: o node --test rodaria qualquer .js de lá como teste.
const FAKE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'office-fake-claude-')), 'claude.js');
fs.writeFileSync(FAKE, "// Finge ser o `claude`: responde ao \"initialize\" com dois comandos e um subagente.\n// FAKE_CLAUDE_MODE=error responde com erro; =silent não responde (para testar o tempo limite).\nconst mode = process.env.FAKE_CLAUDE_MODE || 'ok';\nlet buf = '';\nprocess.stdin.on('data', (d) => {\n  buf += d;\n  const i = buf.indexOf('\\n');\n  if (i < 0) return;\n  const req = JSON.parse(buf.slice(0, i));\n  if (mode === 'silent') return;\n  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\\n`);\n  out({ type: 'system', subtype: 'noise' });\n  if (mode === 'error') {\n    out({ type: 'control_response', response: { subtype: 'error', request_id: req.request_id, error: 'sem login' } });\n    return;\n  }\n  out({ type: 'control_response', response: { subtype: 'success', request_id: req.request_id, response: {\n    commands: [\n      { name: 'argus:review', description: '(argus) Revisão de código', argumentHint: '[--base <ref>]', aliases: [] },\n      { name: '__interno', description: 'escondido' },\n      { name: 'hallmark', description: 'Design skill (user)', argumentHint: '<prompt>' },\n    ],\n    agents: [{ name: 'argus:argus-security', description: 'Revisor de segurança' }],\n    pid: process.pid,\n  } } });\n});\n");
const env = (mode) => () => ({ ...process.env, FAKE_CLAUDE_MODE: mode });

test('pede o initialize ao claude e devolve comandos e subagentes, sem os internos', async () => {
  const cat = new CommandCatalog({ bin: FAKE, env: env('ok') });
  const r = await cat.list(os.tmpdir());
  assert.deepEqual(r.commands.map((c) => c.name), ['argus:review', 'hallmark']);
  assert.equal(r.commands[0].hint, '[--base <ref>]');
  assert.deepEqual(r.agents, [{ name: 'argus:argus-security', description: 'Revisor de segurança' }]);
  // a segunda chamada vem do cache, sem abrir outro processo
  cat.bin = path.join(os.tmpdir(), 'nao-existe-claude.js');
  assert.equal(await cat.list(os.tmpdir()), r);
});

test('erro do claude e tempo esgotado viram mensagens', async () => {
  await assert.rejects(new CommandCatalog({ bin: FAKE, env: env('error') }).list(os.tmpdir()), /sem login/);
  await assert.rejects(new CommandCatalog({ bin: FAKE, env: env('silent'), timeoutMs: 300 }).list(os.tmpdir()), /demorou/);
});

test('busca do menu: começo do nome, depois o nome sem o plugin, depois a descrição', () => {
  const cmds = [
    { name: 'argus:review', description: 'revisão de código', aliases: [] },
    { name: 'review', description: 'revisa um PR', aliases: [] },
    { name: 'hallmark', description: 'design de páginas', aliases: [] },
    { name: 'batch', description: 'processa arquivos grandes em lote (large)', aliases: [] },
    { name: 'argus:full-review', description: 'orquestra uma revisão', aliases: ['full-review'] },
  ];
  assert.deepEqual(filterCommands(cmds, 'rev').map((c) => c.name), ['review', 'argus:review', 'argus:full-review']);
  assert.deepEqual(filterCommands(cmds, 'argus').map((c) => c.name), ['argus:full-review', 'argus:review']);
  assert.deepEqual(filterCommands(cmds, 'full').map((c) => c.name), ['argus:full-review']);
  assert.deepEqual(filterCommands(cmds, 'design').map((c) => c.name), ['hallmark']);
  assert.deepEqual(filterCommands(cmds, 'arg').map((c) => c.name), ['argus:full-review', 'argus:review']);
  assert.equal(filterCommands(cmds, '').length, 5);
});

test('reconhece agentes de segurança pelo tipo ou pelo nome', async () => {
  const { isSecurityAgent } = await import('../public/js/roles.js');
  assert.equal(isSecurityAgent({ agentType: 'argus:argus-security' }), true);
  assert.equal(isSecurityAgent({ name: 'Revisar a segurança do login' }), true);
  assert.equal(isSecurityAgent({ name: 'appsec scan' }), true);
  assert.equal(isSecurityAgent({ agentType: 'Explore', name: 'Mapear testes' }), false);
  assert.equal(isSecurityAgent({ name: 'insecurity' }), false);
  assert.equal(isSecurityAgent(null), false);
});

test('a busca também filtra subagentes, que não têm aliases', () => {
  const agents = [{ name: 'argus:argus-security', description: 'Revisor de segurança' }, { name: 'Explore', description: 'busca no código' }];
  assert.deepEqual(filterCommands(agents, 'sec').map((a) => a.name), ['argus:argus-security']);
  assert.deepEqual(filterCommands(agents, 'argus-sec').map((a) => a.name), ['argus:argus-security']);
  assert.deepEqual(filterCommands(agents, 'segur').map((a) => a.name), ['argus:argus-security']);
});
