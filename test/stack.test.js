import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectStack, detectStackDetailed } from '../server/stack.js';

async function project(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-stack-'));
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

test('detecta frameworks e linguagem de um projeto Node com TypeScript', async () => {
  const dir = await project({
    'package.json': JSON.stringify({ dependencies: { next: '15', react: '19' }, devDependencies: { typescript: '5', tailwindcss: '4' } }),
  });
  assert.deepEqual(await detectStack(dir), ['nextdotjs', 'react', 'typescript', 'nodedotjs']);
});

test('JavaScript sem TypeScript, Bun no lugar do Node', async () => {
  const dir = await project({ 'package.json': JSON.stringify({ dependencies: { vite: '6' } }), 'bun.lock': '' });
  assert.deepEqual(await detectStack(dir), ['javascript', 'bun', 'vite']);
});

test('Rust com Tauri e Docker, Python com FastAPI', async () => {
  const rust = await project({ 'Cargo.toml': '[package]', 'src-tauri/tauri.conf.json': '{}', Dockerfile: 'FROM rust' });
  assert.deepEqual(await detectStack(rust), ['tauri', 'rust', 'docker']);
  const py = await project({ 'requirements.txt': 'fastapi==0.110\nuvicorn' });
  assert.deepEqual(await detectStack(py), ['fastapi', 'python']);
});

test('pasta sem arquivos de projeto, ou inexistente, não tem stack', async () => {
  assert.deepEqual(await detectStack(await project({ 'notas.txt': 'oi' })), []);
  assert.deepEqual(await detectStack(path.join(os.tmpdir(), 'nao-existe-office-stack')), []);
});

test('monorepo com workspaces declarados no package.json e no pnpm', async () => {
  const npm = await project({
    'package.json': JSON.stringify({ private: true, workspaces: ['apps/*', 'packages/*'], devDependencies: { typescript: '5' } }),
    'apps/web/package.json': JSON.stringify({ dependencies: { next: '15', react: '19' } }),
    'packages/api/package.json': JSON.stringify({ dependencies: { express: '5' } }),
  });
  const a = await detectStackDetailed(npm);
  assert.equal(a.monorepo, true);
  assert.deepEqual(a.parts.map((p) => p.path).sort(), ['.', 'apps/web', 'packages/api']);
  assert.deepEqual(a.stack.slice(0, 4), ['typescript', 'nextdotjs', 'react', 'express']);

  const pnpm = await project({
    'package.json': JSON.stringify({ private: true }),
    'pnpm-workspace.yaml': "packages:\n  - 'services/*'\n",
    'services/worker/package.json': JSON.stringify({ dependencies: { '@nestjs/core': '10' } }),
  });
  assert.deepEqual((await detectStackDetailed(pnpm)).parts.map((p) => p.path), ['.', 'services/worker']);
});

test('workspace do Cargo e go.work', async () => {
  const cargo = await project({
    'Cargo.toml': '[workspace]\nmembers = [\n  "crates/*",\n]\n',
    'crates/core/Cargo.toml': '[package]',
    'crates/cli/Cargo.toml': '[package]',
  });
  const c = await detectStackDetailed(cargo);
  assert.equal(c.monorepo, true);
  assert.deepEqual(c.stack, ['rust']);
  const gowork = await project({ 'go.work': 'go 1.23\n\nuse (\n\t./api\n\t./tools\n)\n', 'api/go.mod': 'module api', 'tools/go.mod': 'module tools' });
  assert.deepEqual((await detectStackDetailed(gowork)).parts.map((p) => p.path), ['api', 'tools']);
});

test('sem workspaces: acha projetos até dois níveis abaixo e ignora dependências e exemplos', async () => {
  const dir = await project({
    'src/go.mod': 'module x',
    'sdks/rust/Cargo.toml': '[package]',
    'sdks/node/package.json': JSON.stringify({ dependencies: {} }),
    'node_modules/react/package.json': JSON.stringify({ dependencies: {} }),
    'examples/django-app/requirements.txt': 'django',
    'a/b/c/Gemfile': "gem 'rails'",
  });
  const r = await detectStackDetailed(dir);
  assert.deepEqual(r.parts.map((p) => p.path).sort(), ['sdks/node', 'sdks/rust', 'src']);
  assert.equal(r.stack[0], 'go'); // um nível abaixo pesa mais que dois
  assert.ok(!r.stack.includes('django') && !r.stack.includes('ruby'));
});

test('projeto único continua igual e não é monorepo', async () => {
  const dir = await project({ 'go.mod': 'module x', 'cmd/server/main.go': 'package main', Dockerfile: 'FROM golang' });
  const r = await detectStackDetailed(dir);
  assert.equal(r.monorepo, false);
  assert.deepEqual(await detectStack(dir), ['go', 'docker']);
});
