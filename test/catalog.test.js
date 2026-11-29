import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FolderCatalog, projectDirName } from '../server/catalog.js';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' });

test('lista pastas do ~/.claude.json, das conversas e as worktrees de cada repositório', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'office-catalog-')));
  const repo = path.join(root, 'loja');
  await fs.mkdir(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'inicio');
  const wt = path.join(root, 'loja-worktrees', 'pix');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/pix', wt);

  // pasta sem git que só aparece numa conversa antiga
  const notes = path.join(root, 'notas');
  await fs.mkdir(notes);
  const projects = path.join(root, 'projects');
  await fs.mkdir(path.join(projects, projectDirName(notes)), { recursive: true });
  await fs.writeFile(path.join(projects, projectDirName(notes), 's1.jsonl'),
    `${JSON.stringify({ type: 'summary' })}\n${JSON.stringify({ type: 'user', cwd: notes })}\n`);

  const claudeJson = path.join(root, 'claude.json');
  await fs.writeFile(claudeJson, JSON.stringify({ projects: { [repo]: {}, [path.join(root, 'apagada')]: {} } }));

  const folders = await new FolderCatalog({ projectsDir: projects, claudeJson, skipRoots: [] }).list();
  const byLabel = Object.fromEntries(folders.map((f) => [f.label, f]));
  assert.deepEqual(Object.keys(byLabel).sort(), ['loja', 'notas', 'pix']);
  assert.equal(byLabel.pix.isWorktree, true);
  assert.equal(byLabel.pix.repo, 'loja');
  assert.equal(byLabel.pix.branch, 'feat/pix');
  assert.equal(byLabel.loja.isWorktree, false);
  assert.ok(byLabel.notas.lastUsed > 0);
  // o repositório da conversa mais recente vem primeiro
  assert.equal(folders[0].label, 'notas');
});

test('pastas temporárias e conversas sem cwd ficam de fora', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'office-catalog-')));
  const projects = path.join(root, 'projects');
  await fs.mkdir(path.join(projects, 'x'), { recursive: true });
  await fs.writeFile(path.join(projects, 'x', 's.jsonl'), '{"type":"summary"}\n');
  const claudeJson = path.join(root, 'claude.json');
  await fs.writeFile(claudeJson, JSON.stringify({ projects: { [root]: {} } }));
  assert.deepEqual(await new FolderCatalog({ projectsDir: projects, claudeJson }).list(), []);
});
