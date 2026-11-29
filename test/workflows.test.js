import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Dependencies } from '../server/dependencies.js';
import { simulate, verifyCommit, version } from '../server/integration.js';

const git = (dir, ...args) => execFileSync('git', ['-C', dir,
  '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', ...args],
{ encoding: 'utf8', stdio: 'pipe' }).trim();

test('ensaia duas salas, testa a combinação e preserva as worktrees', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-rehearsal-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'repo');
  const first = path.join(temp, 'first');
  const second = path.join(temp, 'second');
  await mkdir(root);
  git(root, 'init', '-b', 'main');
  await writeFile(path.join(root, 'common.txt'), 'base\n');
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node check.cjs' } }));
  await writeFile(path.join(root, 'check.cjs'), "const fs = require('fs'); if (fs.existsSync('first.txt') && fs.existsSync('second.txt')) { console.error('Falha na integração'); process.exitCode = 1; }");
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'base');
  git(root, 'worktree', 'add', '-b', 'first', first);
  git(root, 'worktree', 'add', '-b', 'second', second);
  await writeFile(path.join(first, 'first.txt'), 'A\n');
  await writeFile(path.join(second, 'second.txt'), 'B\n');
  for (const room of [first, second]) { git(room, 'add', '.'); git(room, 'commit', '-m', 'mudança'); }
  await writeFile(path.join(first, 'local.txt'), 'fora do ensaio\n');
  const office = { rooms: new Map([['A', { path: first, label: 'A' }], ['B', { path: second, label: 'B' }]]) };
  const refs = git(root, 'show-ref');
  const worktrees = git(root, 'worktree', 'list', '--porcelain');
  const result = await simulate(office, ['A', 'B']);
  assert.ok(result.combined);
  assert.equal(result.rooms[0].dirty, true);
  assert.throws(() => git(root, 'show', result.combined + ':local.txt'));
  const single = await verifyCommit(root, result.rooms[0].head);
  assert.equal(single.passed, true);
  const combined = await verifyCommit(root, result.combined);
  assert.equal(combined.passed, false);
  assert.match(combined.output, /Falha na integração/);
  assert.equal(git(root, 'show-ref'), refs);
  assert.equal(git(root, 'worktree', 'list', '--porcelain'), worktrees);
  assert.equal((await readFile(path.join(first, 'local.txt'), 'utf8')).trim(), 'fora do ensaio');
  assert.equal((await version(root)).head, result.base.head);
  for (const [room, content] of [[first, 'A'], [second, 'B']]) {
    await writeFile(path.join(room, 'common.txt'), content);
    git(room, 'add', 'common.txt');
    git(room, 'commit', '-m', 'conflito');
  }
  const conflict = await simulate(office, ['A', 'B']);
  assert.deepEqual(conflict.conflict, { roomId: 'B', paths: ['common.txt'] });
  assert.equal(conflict.combined, undefined);
  assert.notEqual(conflict.rooms[0].head, result.rooms[0].head);
});

test('dependência bloqueia até liberação e rejeita ciclos', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-dependencies-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const office = { rooms: new Map([['A', {}], ['B', {}], ['C', {}]]), send() {} };
  const deps = new Dependencies(office, temp);
  const item = deps.create({ consumer: 'A', provider: 'B', text: 'Entregar contrato' });
  deps.create({ consumer: 'B', provider: 'C', text: 'Entregar schema' });
  assert.throws(() => deps.create({ consumer: 'C', provider: 'A', text: 'Ciclo' }), /ciclo/);
  assert.equal(deps.blocked('A'), true);
  assert.equal(deps.blocked('C'), false);
  deps.update({ id: item.id, action: 'ready', context: 'Schema publicado' });
  assert.equal(deps.blocked('A'), true);
  deps.update({ id: item.id, action: 'release' });
  assert.equal(deps.blocked('A'), false);
  assert.equal(new Dependencies(office, temp).items[0].context, 'Schema publicado');
});
