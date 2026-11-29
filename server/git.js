// Descobre a qual repositório/worktree uma pasta pertence e lista as worktrees do repo.
import { execFile } from 'node:child_process';
import path from 'node:path';

const run = (cwd, args) =>
  new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 4000, windowsHide: true }, (err, out) =>
      resolve(err ? null : String(out).trim()));
  });

export async function gitInfo(cwd) {
  const out = await run(cwd, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);
  if (!out) return null;
  const [top, common] = out.split(/\r?\n/);
  if (!top || !common) return null;
  const commonAbs = path.resolve(common);
  const mainRoot = path.basename(commonAbs).toLowerCase() === '.git' ? path.dirname(commonAbs) : commonAbs;
  const branch = (await run(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'])) || null;
  const topAbs = path.resolve(top);
  return {
    top: topAbs,
    mainRoot,
    branch,
    repo: path.basename(mainRoot),
    isWorktree: topAbs.toLowerCase() !== mainRoot.toLowerCase(),
  };
}

export async function listWorktrees(mainRoot) {
  const out = await run(mainRoot, ['worktree', 'list', '--porcelain']);
  if (!out) return [];
  const list = [];
  let cur = null;
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      cur = { path: path.resolve(line.slice(9)), branch: null, bare: false };
      list.push(cur);
    } else if (cur && line.startsWith('branch ')) {
      cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    } else if (cur && line === 'bare') {
      cur.bare = true;
    }
  }
  return list.filter((w) => !w.bare);
}
