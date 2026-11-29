import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gitInfo } from './git.js';

const execute = promisify(execFile);
const options = { windowsHide: true, timeout: 15_000, maxBuffer: 1024 * 1024 };
const git = (dir, args, env = process.env) =>
  execute('git', ['-C', dir, '-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), ...args], { ...options, env });
const stdout = async (dir, ...args) => (await git(dir, args)).stdout.trim();
const identity = (dir) => process.platform === 'win32' ? dir.toLowerCase() : dir;

export async function version(dir) {
  const [head, changes] = await Promise.all([
    stdout(dir, 'rev-parse', '--verify', 'HEAD'),
    stdout(dir, 'status', '--porcelain=v1', '--untracked-files=normal'),
  ]);
  return { head, dirty: Boolean(changes) };
}

export async function resolvedRooms(office, ids) {
  const rooms = await Promise.all(ids.map(async (id) => {
    const room = office.rooms.get(id);
    const info = room && await gitInfo(room.path);
    if (!info) throw new Error('Uma das salas Git não está disponível.');
    return { id, label: room.label, ...info, ...await version(info.top) };
  }));
  if (rooms.some((room) => identity(room.mainRoot) !== identity(rooms[0].mainRoot))) {
    throw new Error('Escolha salas do mesmo repositório.');
  }
  if (new Set(rooms.map((room) => identity(room.top))).size !== rooms.length) {
    throw new Error('Escolha worktrees diferentes.');
  }
  return rooms;
}

async function merge(root, left, right) {
  try {
    const result = await git(root, ['merge-tree', '--write-tree', '--name-only', '-z', left, right]);
    return { tree: result.stdout.split('\0', 1)[0].trim(), conflicts: [] };
  } catch (error) {
    if (error.code !== 1 || !error.stdout) throw new Error('O Git não conseguiu simular o merge. Confira a versão do Git e o histórico das branches.');
    const [, ...records] = error.stdout.split('\0');
    return { conflicts: records.slice(0, records.indexOf('') < 0 ? records.length : records.indexOf('')) };
  }
}

async function rehearsalCommit(root, tree, parents) {
  if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new Error('O Git devolveu uma árvore inválida.');
  const env = {
    ...process.env, GIT_AUTHOR_NAME: 'Claude Office', GIT_AUTHOR_EMAIL: 'office@localhost',
    GIT_COMMITTER_NAME: 'Claude Office', GIT_COMMITTER_EMAIL: 'office@localhost',
  };
  const result = await git(root, ['-c', 'commit.gpgSign=false', 'commit-tree', tree,
    ...parents.flatMap((parent) => ['-p', parent]), '-m', 'Ensaio local do Claude Office'], env);
  return result.stdout.trim();
}

export async function simulate(office, ids) {
  const rooms = await resolvedRooms(office, ids);
  const { mainRoot } = rooms[0];
  const base = await version(mainRoot);
  let combined = base.head;
  for (const room of rooms) {
    if (room.head === combined) continue;
    const result = await merge(mainRoot, combined, room.head);
    if (!result.tree) return { rooms, base, conflict: { roomId: room.id, paths: result.conflicts } };
    combined = await rehearsalCommit(mainRoot, result.tree, [combined, room.head]);
  }
  return { rooms, base, combined };
}

export async function verifyCommit(root, commit) {
  const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!existsSync(npm) || !npm.endsWith('npm-cli.js')) {
    throw new Error('Não encontrei o npm. Inicie o Claude Office com npm start.');
  }
  const temp = await mkdtemp(path.join(os.tmpdir(), 'office-check-'));
  const checkout = path.join(temp, 'checkout');
  let registered = false;
  try {
    await git(root, ['worktree', 'add', '--detach', checkout, commit]);
    registered = true;
    try {
      const { stdout, stderr } = await execute(process.execPath, [npm, 'test'], {
        ...options, cwd: checkout, timeout: 60_000, env: { ...process.env, CI: 'true' },
      });
      return { command: 'npm test', passed: true, output: (stdout + stderr).slice(-6000), commit };
    } catch (error) {
      return {
        command: 'npm test', passed: false, commit,
        output: (String(error.stdout || '') + String(error.stderr || '')).slice(-6000) ||
          (error.killed ? 'O comando ultrapassou o limite de 60 segundos.' : 'Não foi possível executar npm test.'),
      };
    }
  } finally {
    if (registered) await git(root, ['worktree', 'remove', '--force', checkout]);
    await rm(temp, { force: true, recursive: true });
  }
}
