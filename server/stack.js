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

// Tecnologias de uma pasta só, pelos manifestos dela (sem descer em subpastas).
async function detectDir(dir) {
  const found = new Set();
  const has = (f) => exists(path.join(dir, f));
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return found; }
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
  return found;
}

// ---- monorepos ----

// Pastas que não são projetos: dependências, saídas de build, testes, exemplos, documentação.
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', 'tmp', 'temp',
  '.venv', 'venv', 'env', '__pycache__', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.gradle', '.idea', '.vscode',
  'test', 'tests', '__tests__', 'e2e', 'fixtures', '__fixtures__', 'testdata', 'example', 'examples', 'docs', 'doc',
]);
const MAX_DIRS_SCANNED = 60;
const MAX_PARTS = 12;
const MAX_STACK = 8;

// Linguagens e frameworks dizem mais que o runtime, que diz mais que ferramentas.
const RUNTIMES = new Set(['nodedotjs', 'bun', 'deno']);
const TOOLS = new Set(['tailwindcss', 'vite', 'prisma', 'docker']);
const tierOf = (id) => (TOOLS.has(id) ? 2 : RUNTIMES.has(id) ? 1 : 0);

async function subdirs(dir) {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase()))
      .map((e) => e.name);
  } catch { return []; }
}

// "apps/*", "packages/**", "./crates/core": só o que os monorepos costumam usar.
async function expand(root, pattern) {
  let p = String(pattern).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!p || p.startsWith('!') || p.includes('..')) return [];
  const star = p.indexOf('*');
  if (star < 0) return [p];
  const base = p.slice(0, star).replace(/\/+$/, '');
  const deep = p.slice(star).startsWith('**');
  const out = [];
  for (const a of await subdirs(path.join(root, base))) {
    const rel = base ? `${base}/${a}` : a;
    out.push(rel);
    if (deep) for (const b of await subdirs(path.join(root, rel))) out.push(`${rel}/${b}`);
  }
  return out;
}

// Pastas que o próprio repositório declara como pacotes/membros do workspace.
async function declaredWorkspaces(root) {
  const patterns = [];
  const pkg = await readJson(path.join(root, 'package.json'));
  const ws = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages;
  if (Array.isArray(ws)) patterns.push(...ws);
  const lerna = await readJson(path.join(root, 'lerna.json'));
  if (Array.isArray(lerna?.packages)) patterns.push(...lerna.packages);
  const pnpm = await read(path.join(root, 'pnpm-workspace.yaml'));
  const pnpmBlock = pnpm.split(/^packages:\s*$/m)[1];
  if (pnpmBlock) {
    for (const line of pnpmBlock.split(/\r?\n/)) {
      if (/^\S/.test(line)) break; // fim da lista
      const m = line.match(/^\s*-\s*['"]?([^'"#\s]+)/);
      if (m) patterns.push(m[1]);
    }
  }
  const cargo = await read(path.join(root, 'Cargo.toml'));
  const members = cargo.match(/\[workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]/);
  if (members) patterns.push(...[...members[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]));
  const gowork = await read(path.join(root, 'go.work'));
  for (const m of gowork.matchAll(/use\s*\(([\s\S]*?)\)|use\s+(\S+)/g)) {
    if (m[1]) patterns.push(...m[1].split(/\s+/).filter((s) => s && !s.startsWith('//')));
    else if (m[2]) patterns.push(m[2]);
  }
  const dirs = new Set();
  for (const p of patterns) for (const d of await expand(root, p)) dirs.add(d);
  return [...dirs];
}

// Sem workspaces declarados: procura projetos até dois níveis abaixo da raiz (src/, web/admin/, sdks/rust/…).
async function scanForProjects(root) {
  const found = [];
  let scanned = 0;
  for (const a of await subdirs(root)) {
    if (scanned++ >= MAX_DIRS_SCANNED) break;
    found.push(a);
    for (const b of await subdirs(path.join(root, a))) {
      if (scanned++ >= MAX_DIRS_SCANNED) break;
      found.push(`${a}/${b}`);
    }
  }
  return found;
}

// Stack completa de uma sala: a raiz e, num monorepo, cada subprojeto.
// stack: tecnologias juntas e ordenadas; parts: qual pasta tem o quê; monorepo: mais de um projeto.
export async function detectStackDetailed(root) {
  const parts = [];
  const rootFound = await detectDir(root);
  if (rootFound.size) parts.push({ path: '.', found: rootFound, depth: 0 });
  const declared = await declaredWorkspaces(root);
  const candidates = declared.length ? declared : await scanForProjects(root);
  for (const rel of candidates) {
    if (parts.length >= MAX_PARTS + 1) break;
    const found = await detectDir(path.join(root, rel));
    // monorepo TypeScript costuma declarar o typescript só na raiz: os pacotes herdam
    if (rootFound.has('typescript') && found.delete('javascript')) found.add('typescript');
    if (found.size) parts.push({ path: rel, found, depth: rel.split('/').length });
  }
  // peso: raiz 3, um nível abaixo 2, dois níveis 1 (workspaces declarados contam como um nível)
  const weight = new Map();
  for (const p of parts) {
    const w = p.depth === 0 ? 3 : declared.length ? 2 : Math.max(1, 3 - p.depth);
    for (const id of p.found) weight.set(id, (weight.get(id) || 0) + w);
  }
  const stack = [...weight.keys()]
    .sort((a, b) => tierOf(a) - tierOf(b) || weight.get(b) - weight.get(a) || ORDER.indexOf(a) - ORDER.indexOf(b))
    .slice(0, MAX_STACK);
  return {
    stack,
    monorepo: parts.length > 1,
    parts: parts.slice(0, MAX_PARTS).map((p) => ({ path: p.path, stack: ORDER.filter((id) => p.found.has(id)).slice(0, MAX_SHOWN) })),
  };
}

// As tecnologias principais (até quatro), como antes.
export async function detectStack(dir) {
  return (await detectStackDetailed(dir)).stack.slice(0, MAX_SHOWN);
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
      const { stack, parts, monorepo } = await detectStackDetailed(room.path);
      const current = this.office.rooms.get(roomId);
      const next = { stack, stackParts: parts, monorepo };
      const prev = { stack: current?.stack, stackParts: current?.stackParts, monorepo: current?.monorepo };
      if (current && JSON.stringify(next) !== JSON.stringify(prev)) this.office.upsertRoom(current.path, next);
    } finally {
      this.pending.delete(roomId);
    }
  }
}
