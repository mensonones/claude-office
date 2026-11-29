// Pastas que o Claude Code já conhece, para escolher salas sem digitar o caminho.
// Fontes: os projetos do ~/.claude.json, o `cwd` da conversa mais recente de cada pasta em
// ~/.claude/projects (pega worktrees de sessões antigas) e o `git worktree list` de cada repositório.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gitInfo, listWorktrees } from './git.js';
import { describePath, roomKey } from './office.js';

const HEAD_BYTES = 64 * 1024; // o cwd aparece nas primeiras linhas da conversa
const MAX_FOLDERS = 200;

async function readdir(dir) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

// Primeiro `cwd` registrado numa conversa .jsonl.
async function firstCwd(file) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    for (const line of buf.subarray(0, bytesRead).toString('utf8').split('\n')) {
      if (!line.includes('"cwd"')) continue;
      try {
        const cwd = JSON.parse(line).cwd;
        if (typeof cwd === 'string' && cwd) return cwd;
      } catch { /* linha cortada no fim do bloco */ }
    }
  } catch { /* sem acesso */ } finally {
    await fh?.close();
  }
  return null;
}

// O Claude Code guarda as conversas de cada pasta em ~/.claude/projects/<caminho com tudo que
// não é letra ou número trocado por "-">.
export const projectDirName = (p) => String(p).replace(/[^a-zA-Z0-9]/g, '-');

// Cada pasta de ~/.claude/projects com suas conversas, da mais recente para a mais antiga.
async function transcriptDirs(projectsDir) {
  const out = new Map(); // nome da pasta -> [{ file, mtime }]
  for (const d of await readdir(projectsDir)) {
    if (!d.isDirectory()) continue;
    const dir = path.join(projectsDir, d.name);
    const files = [];
    for (const e of await readdir(dir)) {
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      try { files.push({ file: path.join(dir, e.name), mtime: (await fsp.stat(path.join(dir, e.name))).mtimeMs }); } catch { /* apagado no meio */ }
    }
    if (files.length) out.set(d.name, files.sort((x, y) => y.mtime - x.mtime));
  }
  return out;
}

// Descobre o caminho real de uma pasta de conversas: o primeiro cwd que bate com o nome dela.
async function cwdOf(name, files) {
  let fallback = null;
  for (const f of files.slice(0, 3)) {
    const cwd = await firstCwd(f.file);
    if (!cwd) continue;
    if (projectDirName(cwd) === name) return cwd;
    fallback ??= cwd;
  }
  return fallback;
}

async function fromClaudeJson(file) {
  try {
    const projects = JSON.parse(await fsp.readFile(file, 'utf8')).projects;
    return projects && typeof projects === 'object' ? Object.keys(projects).map((p) => ({ path: p, lastUsed: 0 })) : [];
  } catch {
    return [];
  }
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

export class FolderCatalog {
  // skipRoots: pastas temporárias ficam de fora (testes de CLI, rascunhos).
  constructor({ projectsDir, claudeJson = path.join(os.homedir(), '.claude.json'), ttlMs = 30_000, skipRoots = [os.tmpdir()] }) {
    Object.assign(this, { projectsDir, claudeJson, ttlMs, skipRoots: skipRoots.map((p) => path.resolve(p)) });
    this.cache = null;
    this.pending = null;
  }

  // Lista com cache curto: o painel pede de novo cada vez que a seção Salas abre.
  async list() {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.folders;
    this.pending ??= this.build().finally(() => { this.pending = null; });
    const folders = await this.pending;
    this.cache = { at: Date.now(), folders };
    return folders;
  }

  async build() {
    const found = new Map(); // roomKey -> { path, lastUsed }
    const add = (p, lastUsed) => {
      if (typeof p !== 'string' || !path.isAbsolute(p)) return;
      const abs = path.resolve(p);
      if (this.skipRoots.some((r) => inside(abs, r)) || abs.split(path.sep).includes('scratch-workspaces') || !isDir(abs)) return;
      const key = roomKey(abs);
      const cur = found.get(key);
      if (!cur) found.set(key, { path: abs, lastUsed });
      else cur.lastUsed = Math.max(cur.lastUsed, lastUsed);
    };
    const [dirs, known] = await Promise.all([transcriptDirs(this.projectsDir), fromClaudeJson(this.claudeJson)]);
    const used = new Set();
    for (const f of known) {
      const name = projectDirName(f.path);
      if (dirs.has(name)) used.add(name);
      add(f.path, dirs.get(name)?.[0].mtime || 0);
    }
    // Pastas com conversa que o ~/.claude.json não lista (worktrees, sessões antigas).
    await Promise.all([...dirs].filter(([name]) => !used.has(name)).map(async ([name, files]) =>
      add(await cwdOf(name, files), files[0].mtime)));

    // Resolve o git de cada pasta e acrescenta as worktrees de cada repositório.
    const folders = new Map();
    const repos = new Map(); // mainRoot -> nome do repo
    await Promise.all([...found.values()].map(async (f) => {
      const info = await gitInfo(f.path);
      const key = roomKey(info?.top || f.path);
      const prev = folders.get(key);
      if (prev) { prev.lastUsed = Math.max(prev.lastUsed, f.lastUsed); return; }
      if (!info) {
        const d = describePath(f.path);
        folders.set(key, { path: f.path, repo: d.repo, label: d.label, branch: null, isWorktree: false, lastUsed: f.lastUsed });
        return;
      }
      repos.set(info.mainRoot, info.repo);
      folders.set(key, {
        path: info.top, repo: info.repo, label: info.isWorktree ? path.basename(info.top) : info.repo,
        branch: info.branch, isWorktree: info.isWorktree, lastUsed: f.lastUsed,
      });
    }));
    await Promise.all([...repos].map(async ([mainRoot, repo]) => {
      for (const wt of await listWorktrees(mainRoot)) {
        const key = roomKey(wt.path);
        if (folders.has(key) || !isDir(wt.path)) continue;
        const isMain = key === roomKey(mainRoot);
        folders.set(key, {
          path: wt.path, repo, label: isMain ? repo : path.basename(wt.path),
          branch: wt.branch, isWorktree: !isMain, lastUsed: 0,
        });
      }
    }));

    // Repositórios usados há menos tempo primeiro; dentro de cada um, a pasta principal e depois as worktrees.
    const recent = new Map();
    for (const f of folders.values()) recent.set(f.repo, Math.max(recent.get(f.repo) || 0, f.lastUsed));
    return [...folders.values()]
      .sort((x, y) => recent.get(y.repo) - recent.get(x.repo) || x.repo.localeCompare(y.repo)
        || x.isWorktree - y.isWorktree || y.lastUsed - x.lastUsed || x.label.localeCompare(y.label))
      .slice(0, MAX_FOLDERS);
  }
}
