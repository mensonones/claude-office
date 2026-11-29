import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectStack } from '../server/stack.js';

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
