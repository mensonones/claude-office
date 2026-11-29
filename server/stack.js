// Descobre a stack de cada sala olhando os arquivos de projeto na raiz da pasta
// (package.json, Cargo.toml, go.mod, pyproject.toml…). Os ids são os slugs do Simple Icons,
// que é de onde vêm os logos em public/assets/stack/.
import fsp from 'node:fs/promises';
import path from 'node:path';

const REFRESH_MS = 120_000;
const MAX_SHOWN = 4;

// Ordem de exibição: frameworks e ferramentas que dizem mais sobre o projeto vêm antes da linguagem.
const ORDER = [
  'nextdotjs', 'react', 'vuedotjs', 'svelte', 'angular', 'nestjs', 'express', 'electron', 'tauri',
  'django', 'fastapi', 'flask', 'rubyonrails', 'laravel', 'flutter',
  'rust', 'go', 'typescript', 'python', 'ruby', 'kotlin', 'openjdk', 'php', 'dotnet', 'dart', 'elixir', 'swift', 'cplusplus',
  'javascript', 'nodedotjs', 'bun', 'deno',
  'tailwindcss', 'vite', 'prisma', 'docker',
];

const exists = (p) => fsp.access(p).then(() => true, () => false);
const read = (p) => fsp.readFile(p, 'utf8').catch(() => '');
const readJson = async (p) => { try { return JSON.parse(await read(p)); } catch { return null; } };

export async function detectStack(dir) {
  const found = new Set();
  const has = (f) => exists(path.join(dir, f));
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return []; }
  const lower = new Set(names.map((n) => n.toLowerCase()));

  // JavaScript / TypeScript
  const pkg = await readJson(path.join(dir, 'package.json'));
  if (pkg) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
    const dep = (n) => Object.prototype.hasOwnProperty.call(deps, n);
    if (dep('next')) found.add('nextdotjs');
    if (dep('react')) found.add('react');
    if (dep('vue') || dep('nuxt')) found.add('vuedotjs');
    if (dep('svelte') || dep('@sveltejs/kit')) found.add('svelte');
    if (dep('@angular/core')) found.add('angular');
    if (dep('@nestjs/core')) found.add('nestjs');
    if (dep('express')) found.add('express');
    if (dep('electron')) found.add('electron');
    if (dep('@tauri-apps/api') || dep('@tauri-apps/cli')) found.add('tauri');
    if (dep('tailwindcss')) found.add('tailwindcss');
    if (dep('vite')) found.add('vite');
    if (dep('prisma') || dep('@prisma/client')) found.add('prisma');
    if (dep('typescript') || lower.has('tsconfig.json')) found.add('typescript');
    else found.add('javascript');
    if (lower.has('bun.lockb') || lower.has('bun.lock')) found.add('bun');
    else found.add('nodedotjs');
  }
  if (lower.has('deno.json') || lower.has('deno.jsonc')) found.add('deno');

  // Rust, Go
  if (lower.has('cargo.toml')) found.add('rust');
  if (await has('src-tauri')) found.add('tauri');
  if (lower.has('go.mod')) found.add('go');

  // Python
  const py = ['pyproject.toml', 'requirements.txt', 'setup.py', 'pipfile'].filter((f) => lower.has(f));
  if (py.length) {
    found.add('python');
    const text = (await Promise.all(py.map((f) => read(path.join(dir, names.find((n) => n.toLowerCase() === f)))))).join('\n').toLowerCase();
    if (/\bdjango\b/.test(text)) found.add('django');
    if (/\bfastapi\b/.test(text)) found.add('fastapi');
    if (/\bflask\b/.test(text)) found.add('flask');
  }

  // Ruby, JVM, PHP, .NET, Dart, Elixir, Swift, C++
  if (lower.has('gemfile')) {
    found.add('ruby');
    if (/\brails\b/.test((await read(path.join(dir, names.find((n) => n.toLowerCase() === 'gemfile')))).toLowerCase())) found.add('rubyonrails');
  }
  if (lower.has('build.gradle.kts') || lower.has('settings.gradle.kts')) found.add('kotlin');
  else if (lower.has('pom.xml') || lower.has('build.gradle')) found.add('openjdk');
  if (lower.has('composer.json')) {
    found.add('php');
    const composer = await readJson(path.join(dir, 'composer.json'));
    if (composer?.require?.['laravel/framework']) found.add('laravel');
  }
  if (names.some((n) => /\.(csproj|sln|fsproj)$/i.test(n))) found.add('dotnet');
  if (lower.has('pubspec.yaml')) {
    found.add('dart');
    if (/\bflutter\b/.test(await read(path.join(dir, 'pubspec.yaml')))) found.add('flutter');
  }
  if (lower.has('mix.exs')) found.add('elixir');
  if (lower.has('package.swift')) found.add('swift');
  if (lower.has('cmakelists.txt')) found.add('cplusplus');

  // Docker
  if (lower.has('dockerfile') || lower.has('docker-compose.yml') || lower.has('compose.yaml') || lower.has('docker-compose.yaml')) found.add('docker');

  // TypeScript já diz "JavaScript"; não mostra os dois.
  if (found.has('typescript')) found.delete('javascript');
  return ORDER.filter((id) => found.has(id)).slice(0, MAX_SHOWN);
}

// Mantém room.stack atualizado: ao surgir uma sala e a cada 2 minutos.
export class RoomStacks {
  constructor(office) {
    this.office = office;
    this.pending = new Set();
    office.on('event', (ev) => {
      if (ev.t === 'room' && !ev.room.stack) this.refresh(ev.room.id);
    });
    setInterval(() => { for (const id of this.office.rooms.keys()) this.refresh(id); }, REFRESH_MS).unref();
  }

  async refresh(roomId) {
    if (this.pending.has(roomId)) return;
    const room = this.office.rooms.get(roomId);
    if (!room) return;
    this.pending.add(roomId);
    try {
      const stack = await detectStack(room.path);
      const current = this.office.rooms.get(roomId);
      if (current && JSON.stringify(stack) !== JSON.stringify(current.stack)) this.office.upsertRoom(current.path, { stack });
    } finally {
      this.pending.delete(roomId);
    }
  }
}
