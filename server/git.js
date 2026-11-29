// Descobre a qual repositório/worktree uma pasta pertence e lista as worktrees do repo.
import { execFile } from 'node:child_process';
import path from 'node:path';

const run = (cwd, args) =>
  new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 4000, windowsHide: true }, (err, out) =>
      resolve(err ? null : String(out).trim()));
  });

// Igual a `run`, mas devolve o erro do git (para mostrar ao usuário).
const runFull = (cwd, args) =>
  new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 30000, windowsHide: true }, (err, out, errOut) =>
      resolve({ ok: !err, out: String(out).trim(), err: String(errOut || err?.message || '').trim() }));
  });

export async function validBranchName(name) {
  if (!/^[\w./-]{1,100}$/.test(name) || name.startsWith('-')) return false;
  return (await runFull(process.cwd(), ['check-ref-format', '--branch', name])).ok;
}

export async function addWorktree(repoDir, branch, dest, baseRef) {
  const r = await runFull(repoDir, ['worktree', 'add', '-b', branch, dest, baseRef || 'HEAD']);
  if (!r.ok) throw new Error(r.err.replace(/^fatal:\s*/i, '') || 'O git não conseguiu criar a worktree.');
}

// Sem --force: o git recusa se houver alterações não commitadas ou arquivos novos.
export async function removeWorktree(repoDir, dest) {
  const r = await runFull(repoDir, ['worktree', 'remove', dest]);
  if (r.ok) return;
  if (/modified or untracked/i.test(r.err)) {
    throw new Error('A worktree tem alterações não commitadas ou arquivos novos. Faça commit ou descarte antes de remover.');
  }
  throw new Error(r.err.replace(/^fatal:\s*/i, '') || 'O git não conseguiu remover a worktree.');
}

// ---- situação de uma sala (Fase 3) ----

function sumNumstat(out) {
  let add = 0, del = 0;
  for (const line of out.split(/\r?\n/)) {
    const [a, d] = line.split('\t');
    if (/^\d+$/.test(a)) add += Number(a);
    if (/^\d+$/.test(d)) del += Number(d);
  }
  return { add, del };
}

export async function statusBase(dir) {
  const [oid, name] = await Promise.all([
    run(dir, ['rev-parse', '--verify', 'HEAD']),
    currentBranch(dir),
  ]);
  return oid ? { oid, label: name || 'HEAD da pasta principal' } : null;
}

// O diff commitado só muda quando um dos commits da comparação muda.
export async function roomStatus(dir, base, cache) {
  const st = await runFull(dir, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind']);
  if (!st.ok) return null;
  const lines = st.out.split(/\r?\n/);
  const head = lines.find((line) => line.startsWith('# branch.oid '))?.slice(13);
  const changes = lines.filter((line) => /^([12u?]) /.test(line));
  const untracked = changes.filter((line) => line.startsWith('? ')).length;
  const hasUpstream = lines.some((line) => line.startsWith('# branch.upstream '));
  const ref = base || (hasUpstream ? {
    oid: await run(dir, ['rev-parse', '--verify', '@{upstream}']),
    label: 'upstream',
  } : null);
  const work = changes.length > untracked ? sumNumstat(
    (await runFull(dir, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', head === '(initial)' ? '--cached' : 'HEAD', '--'])).out,
  ) : { add: 0, del: 0 };
  let totals = { ahead: null, behind: null, cadd: 0, cdel: 0 };
  if (head && head !== '(initial)' && ref?.oid) {
    const range = `${ref.oid}...${head}`;
    if (cache?.range === range) totals = cache.totals;
    else {
      const lr = await runFull(dir, ['rev-list', '--left-right', '--count', range]);
      if (lr.ok) {
        const [behind, ahead] = lr.out.split(/\s+/).map(Number);
        const patch = ahead ? await runFull(dir, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', range, '--']) : null;
        const committed = patch?.ok ? sumNumstat(patch.out) : { add: 0, del: 0 };
        totals = { ahead, behind, cadd: committed.add, cdel: committed.del };
        if (cache && (!patch || patch.ok)) Object.assign(cache, { range, totals });
      }
    }
  }
  return {
    dirty: changes.length, untracked, add: work.add, del: work.del,
    base: totals.ahead === null ? null : ref.label, ...totals,
  };
}

export async function currentBranch(dir) {
  return (await runFull(dir, ['symbolic-ref', '--short', '-q', 'HEAD'])).out || null;
}

// Os patches são só texto, sem drivers externos ou conversores do repositório.
function readDiff(dir, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['--no-pager', '-C', dir, ...args], {
      timeout: 5000, maxBuffer: 512 * 1024, windowsHide: true,
    }, (error, stdout) => {
      if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        reject(new Error('O diff é grande demais para o mapa. Abra a sala no VS Code.'));
      } else if (error) {
        reject(new Error('O Git não conseguiu ler as alterações da sala.'));
      } else resolve(stdout);
    });
  });
}

const diffFlags = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-relative', '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/'];

export async function deliveryBase(room, head) {
  const ref = room.isWorktree ? await run(room.mainRoot, ['rev-parse', '--verify', 'HEAD']) : '@{upstream}';
  const base = ref && await run(room.path, ['merge-base', ref, head]);
  if (base && base !== head) return { commit: base, label: room.isWorktree ? 'base da branch principal' : 'base do upstream' };
  const parent = await run(room.path, ['rev-parse', '--verify', head + '^']);
  return { commit: parent, label: parent ? 'commit anterior' : 'árvore inicial' };
}

export async function testedDiff(room, evidence) {
  const { commit, base } = evidence;
  const oid = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
  if (!oid.test(commit) || !base || (base.commit !== null && !oid.test(base.commit))) {
    throw new Error('Rode um novo teste para registrar o diff desta entrega.');
  }
  const args = base.commit
    ? ['diff', ...diffFlags, base.commit, commit, '--']
    : ['diff-tree', ...diffFlags, '--root', '--no-commit-id', '-r', '-p', commit, '--'];
  const text = await readDiff(room.path, args);
  const range = base.commit ? base.commit.slice(0, 12) + ' → ' : '';
  return { base: `${base.label} / ${range}${commit.slice(0, 12)}`, patches: [{ label: 'Alterações verificadas', text }] };
}

export async function roomDiff(room, scope) {
  const args = ['diff', ...diffFlags];
  if (scope === 'local') {
    const [staged, unstaged, untracked] = await Promise.all([
      readDiff(room.path, [...args, '--cached', '--']),
      readDiff(room.path, [...args, '--']),
      readDiff(room.path, ['ls-files', '--others', '--exclude-standard', '-z', '--']),
    ]);
    return { patches: [
      { label: 'Preparadas para commit', text: staged },
      { label: 'Fora do próximo commit', text: unstaged },
    ], untracked: untracked.split('\0').filter(Boolean) };
  }

  const ref = room.isWorktree ? await currentBranch(room.mainRoot) : '@{upstream}';
  const base = ref && await run(room.path, ['rev-parse', '--verify', '--end-of-options', room.isWorktree ? `refs/heads/${ref}^{commit}` : '@{upstream}^{commit}']);
  if (!base) return { unavailable: 'A sala não tem uma branch base disponível para comparação.' };
  const common = await run(room.path, ['merge-base', base, 'HEAD']);
  if (!common) return { unavailable: 'O Git não encontrou um commit ancestral em comum.' };
  const patch = await readDiff(room.path, [...args, common, 'HEAD', '--']);
  return { base: room.isWorktree ? ref : 'upstream', patches: [{ label: 'Alterações nos commits da sala', text: patch }] };
}

// ---- juntar uma worktree na branch principal ----

async function changedFiles(dir) {
  const r = await runFull(dir, ['status', '--porcelain']);
  return r.ok ? r.out.split(/\r?\n/).filter(Boolean).map((l) => l.slice(3)) : [];
}

// O que entraria na branch principal se a branch da worktree fosse juntada agora.
export async function mergePreview(mainDir, worktreeDir) {
  const target = (await runFull(mainDir, ['symbolic-ref', '--short', '-q', 'HEAD'])).out;
  const branch = (await runFull(worktreeDir, ['symbolic-ref', '--short', '-q', 'HEAD'])).out;
  if (!target) throw new Error('A pasta principal do repositório não está numa branch (HEAD destacado).');
  if (!branch) throw new Error('A worktree não está numa branch (HEAD destacado).');
  const log = await runFull(mainDir, ['log', '--oneline', '--no-decorate', '-n', '30', `${target}..${branch}`]);
  const total = await runFull(mainDir, ['rev-list', '--count', `${target}..${branch}`]);
  const stat = await runFull(mainDir, ['diff', '--stat=80', '--stat-count=25', `${target}...${branch}`]);
  return {
    target,
    branch,
    commits: log.out ? log.out.split(/\r?\n/) : [],
    total: Number(total.out) || 0,
    stat: stat.out,
    dirtyWorktree: await changedFiles(worktreeDir),
    dirtyMain: await changedFiles(mainDir),
  };
}

// Junta `branch` na branch checada na pasta principal. Em conflito, desfaz o merge
// (a principal volta exatamente como estava) e devolve a lista de arquivos em conflito.
export async function mergeBranch(mainDir, branch) {
  const r = await runFull(mainDir, ['merge', '--no-edit', branch]);
  if (r.ok) return { ok: true, output: r.out };
  const conflicts = (await runFull(mainDir, ['diff', '--name-only', '--diff-filter=U'])).out.split(/\r?\n/).filter(Boolean);
  if (conflicts.length) {
    await runFull(mainDir, ['merge', '--abort']);
    return { ok: false, conflicts };
  }
  throw new Error(r.err.replace(/^(fatal|error):\s*/i, '') || 'O git não conseguiu juntar as branches.');
}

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
