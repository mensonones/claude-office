// Acompanha os transcripts do Claude Code (~/.claude/projects/**.jsonl) e transforma
// cada linha nova em atividade de um agente no escritório.
//
// Estrutura em disco:
//   <projects>/<pasta-codificada>/<sessionId>.jsonl                          sessão principal
//   <projects>/<pasta-codificada>/<sessionId>/subagents/agent-<id>.jsonl     subagente
//   <projects>/<pasta-codificada>/<sessionId>/subagents/agent-<id>.meta.json descrição/tipo
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { roomKey } from './office.js';
import { gitInfo, listWorktrees, validBranchName, addWorktree, removeWorktree, mergePreview, mergeBranch } from './git.js';

const SUB_WINDOW_MS = 10 * 60_000;
const MAX_WORKTREE_ROOMS = 12;

const readdir = (p) => fsp.readdir(p, { withFileTypes: true }).catch(() => []);
const stat = (p) => fsp.stat(p).catch(() => null);
const clip = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

function shortPath(p) {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  return parts.slice(-2).join('/');
}

function summarize(input = {}) {
  const p = input.file_path || input.notebook_path || input.path;
  if (p && typeof p === 'string') return shortPath(p);
  for (const k of ['command', 'pattern', 'url', 'query', 'description', 'title', 'message', 'prompt', 'content']) {
    if (typeof input[k] === 'string' && input[k].trim()) return clip(input[k], 140);
  }
  const first = Object.values(input).find((v) => typeof v === 'string' && v.trim());
  return first ? clip(first, 140) : '';
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((b) => b?.type === 'text').map((b) => b.text).join(' ');
  return '';
}

export class TranscriptWatcher {
  constructor(office, { projectsDir, windowMs, pinnedFile = null, pollMs = 500, scanMs = 4000, tailBytes = 768 * 1024 }) {
    Object.assign(this, { office, projectsDir, windowMs, pinnedFile, pollMs, scanMs, tailBytes });
    this.pinned = new Set(); // caminhos fixados como sala pelo mapa
    this.files = new Map(); // caminho -> tracker
    this.skipped = new Map(); // caminho -> mtime (subagentes já encerrados)
    this.cwdMap = new Map(); // chave da pasta -> id da sala
    this.repos = new Set(); // repositórios cujas worktrees já foram listadas
  }

  start() {
    if (this.pinnedFile) {
      try {
        for (const p of JSON.parse(fs.readFileSync(this.pinnedFile, 'utf8'))) if (fs.existsSync(p)) this.pin(p, false);
      } catch { /* nenhuma sala fixada ainda */ }
    }
    this.scan();
    setInterval(() => this.scan(), this.scanMs);
    setInterval(() => this.poll(), this.pollMs);
    setInterval(() => this.prune(), 30_000);
  }

  scanSoon() {
    clearTimeout(this.scanTimer);
    this.scanTimer = setTimeout(() => this.scan(), 200);
  }

  async scan() {
    if (this.scanning) return;
    this.scanning = true;
    try {
      for (const d of await readdir(this.projectsDir)) {
        if (!d.isDirectory()) continue;
        const dir = path.join(this.projectsDir, d.name);
        for (const e of await readdir(dir)) {
          if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
          const sessionId = e.name.slice(0, -6);
          await this.consider(path.join(dir, e.name), { kind: 'main', sessionId });
          if (!this.files.has(path.join(dir, e.name))) continue;
          const subDir = path.join(dir, sessionId, 'subagents');
          for (const s of await readdir(subDir)) {
            if (s.isFile() && /^agent-.+\.jsonl$/.test(s.name)) {
              await this.consider(path.join(subDir, s.name), { kind: 'sub', sessionId, agentId: s.name.slice(6, -6) });
            }
          }
        }
      }
    } catch (err) {
      console.error('[scan]', err.message);
    } finally {
      this.scanning = false;
    }
  }

  async consider(file, info) {
    if (this.files.has(file)) return;
    const st = await stat(file);
    if (!st) return;
    if (this.skipped.get(file) === st.mtimeMs) return;
    const age = Date.now() - st.mtimeMs;
    if (age > (info.kind === 'sub' ? SUB_WINDOW_MS : this.windowMs)) return;

    const t = {
      file, ...info,
      id: info.kind === 'main' ? info.sessionId : `${info.sessionId}:${info.agentId}`,
      offset: Math.max(0, st.size - this.tailBytes),
      dropFirst: st.size > this.tailBytes,
      pending: Buffer.alloc(0),
      mtime: st.mtimeMs,
      name: null, hasTitle: false, meta: null, ignoreCwd: null, busy: false,
    };
    if (t.kind === 'sub') {
      try { t.meta = JSON.parse(await fsp.readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { /* sem meta */ }
      if (t.meta?.finished && age > 60_000) { this.skipped.set(file, st.mtimeMs); return; }
      t.name = clip(t.meta?.description || t.meta?.agentType || `subagente ${info.agentId.slice(0, 5)}`, 60);
    }
    this.files.set(file, t);

    await this.read(t, true);
    const a = this.office.agents.get(t.id);
    if (!a) return;
    if (t.kind === 'sub' && t.meta?.finished) a.status = 'done';
    else if (a.control === 'resumable') a.status = 'idle'; // criado pelo mapa, sem processo rodando
    else if (a.status !== 'waiting' && Date.now() - a.lastTs > 120_000) a.status = 'idle';
    this.office.publish(a);
    if (a.status === 'done' && a.kind === 'sub') this.office.scheduleRemoval(a.id);
  }

  async poll() {
    const now = Date.now();
    for (const t of this.files.values()) {
      await this.read(t, false);
      const limit = t.kind === 'sub' ? SUB_WINDOW_MS : this.windowMs;
      if (now - t.mtime > limit) this.drop(t);
    }
  }

  drop(t) {
    this.files.delete(t.file);
    this.office.removeAgent(t.id);
  }

  async read(t, replay) {
    if (t.busy) return;
    t.busy = true;
    try {
      const st = await stat(t.file);
      if (!st) { this.drop(t); return; }
      if (st.size < t.offset) { t.offset = 0; t.pending = Buffer.alloc(0); }
      if (st.size === t.offset) return;
      t.mtime = st.mtimeMs;
      if (st.size - t.offset > 8 * 1024 * 1024) { t.offset = st.size - this.tailBytes; t.dropFirst = true; t.pending = Buffer.alloc(0); }
      const len = st.size - t.offset;
      const buf = Buffer.alloc(len);
      const fh = await fsp.open(t.file, 'r');
      try { await fh.read(buf, 0, len, t.offset); } finally { await fh.close(); }
      t.offset = st.size;
      t.pending = t.pending.length ? Buffer.concat([t.pending, buf]) : buf;
      let nl;
      while ((nl = t.pending.indexOf(10)) >= 0) {
        const line = t.pending.subarray(0, nl).toString('utf8');
        t.pending = t.pending.subarray(nl + 1);
        if (t.dropFirst) { t.dropFirst = false; continue; }
        if (!line.trim()) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        try { this.entry(t, o, replay); } catch (err) { console.error('[entry]', err.message); }
      }
    } catch (err) {
      console.error('[read]', path.basename(t.file), err.message);
    } finally {
      t.busy = false;
    }
  }

  // ---- interpretação de cada linha ----

  entry(t, o, silent) {
    const ts = o.timestamp ? Date.parse(o.timestamp) || Date.now() : Date.now();
    switch (o.type) {
      case 'custom-title':
        if (t.kind === 'main' && o.customTitle) { t.hasTitle = true; this.setName(t, clip(o.customTitle, 60), silent); }
        return;
      case 'agent-name':
        if (t.kind === 'main' && o.agentName && !t.hasTitle) this.setName(t, clip(o.agentName, 60), silent);
        return;
      case 'relocated':
        if (o.relocatedCwd) {
          const cur = this.office.agents.get(t.id)?.roomId;
          const target = this.cwdMap.get(roomKey(o.relocatedCwd)) ?? roomKey(o.relocatedCwd);
          if (cur && cur !== target) t.ignoreCwd = cur;
          this.place(t, o.relocatedCwd, silent);
        }
        return;
      case 'user':
      case 'assistant':
      case 'system':
        break;
      default:
        return;
    }
    if (t.kind === 'main' && o.isSidechain) return;
    if (o.cwd) this.place(t, o.cwd, silent);
    if (!this.office.agents.has(t.id)) return;

    const act = (a) => this.office.act(t.id, { ts, ...a }, { silent });

    if (o.type === 'system') {
      if (o.subtype === 'stop_hook_summary' && t.kind === 'main') this.office.setStatus(t.id, 'idle', { silent });
      return;
    }

    const m = o.message;
    if (!m || typeof m !== 'object') return;

    if (o.type === 'assistant') {
      if (m.model === '<synthetic>') return;
      if (m.model) this.office.upsertAgent(t.id, { model: m.model }, { silent });
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b.type === 'thinking' || b.type === 'redacted_thinking') {
          act({ kind: 'think', text: clip(b.thinking, 600), ms: o.thinkingDurationMs ?? null });
        } else if (b.type === 'text' && b.text?.trim()) {
          act({ kind: 'say', text: clip(b.text, 600) });
        } else if (b.type === 'tool_use') {
          this.toolUse(b, act);
        }
      }
      if (m.stop_reason === 'end_turn' && t.kind === 'main') this.office.setStatus(t.id, 'idle', { silent });
      return;
    }

    // user
    if (o.isMeta) return;
    const userText = (text) => {
      const s = String(text || '').trimStart();
      if (!s || s.startsWith('<')) return;
      if (s.startsWith('[Request interrupted')) act({ kind: 'interrupt' });
      else act({ kind: 'prompt', text: clip(s, 600) });
    };
    if (typeof m.content === 'string') { userText(m.content); return; }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type === 'tool_result' && b.is_error) act({ kind: 'error', text: clip(textOf(b.content), 200) });
      else if (b.type === 'text') userText(b.text);
    }
  }

  toolUse(b, act) {
    const input = b.input && typeof b.input === 'object' ? b.input : {};
    if (b.name === 'Agent' || b.name === 'Task') {
      act({ kind: 'spawn', tool: b.name, text: clip(input.description || input.prompt, 140), sub: input.subagent_type || null, toolUseId: b.id });
    } else if (b.name === 'SubagentHandback') {
      act({ kind: 'handback', text: clip(input.message, 300) });
    } else {
      act({ kind: 'tool', tool: b.name, text: summarize(input), target: typeof input.to === 'string' ? input.to : undefined });
    }
  }

  setName(t, name, silent) {
    t.name = name;
    if (this.office.agents.has(t.id)) this.office.upsertAgent(t.id, { name }, { silent });
  }

  place(t, cwd, silent) {
    const key = roomKey(cwd);
    if (t.ignoreCwd && (key === t.ignoreCwd || this.cwdMap.get(key) === t.ignoreCwd)) return;
    let roomId = this.cwdMap.get(key);
    if (!roomId) {
      roomId = this.office.upsertRoom(cwd).id;
      this.cwdMap.set(key, roomId);
      this.resolveGit(cwd, key);
    }
    const base = t.kind === 'sub'
      ? { kind: 'sub', parentId: t.sessionId, agentType: t.meta?.agentType ?? null, parentToolUseId: t.meta?.toolUseId ?? null }
      : { kind: 'main' };
    this.office.upsertAgent(t.id, { ...base, name: t.name ?? undefined, roomId }, { silent });
  }

  // ---- salas fixadas pelo mapa (existem mesmo sem sessão nenhuma) ----

  pin(p, persist = true) {
    if (typeof p !== 'string' || !path.isAbsolute(p.trim())) throw new Error('Informe o caminho completo da pasta (ex.: C:\\Users\\voce\\projetos\\app).');
    const abs = path.resolve(p.trim());
    let st = null;
    try { st = fs.statSync(abs); } catch { /* não existe */ }
    if (!st?.isDirectory()) throw new Error(`Pasta não encontrada: ${abs}`);
    const key = roomKey(abs);
    this.pinned.add(abs);
    const room = this.office.upsertRoom(abs, { pinned: true });
    this.cwdMap.set(key, room.id);
    if (persist) this.savePinned();
    this.resolveGit(abs, key);
    return room.id;
  }

  unpin(roomId) {
    const room = this.office.rooms.get(roomId);
    if (!room) return;
    for (const p of [...this.pinned]) {
      if (roomKey(p) === roomId || this.cwdMap.get(roomKey(p)) === roomId) this.pinned.delete(p);
    }
    this.office.upsertRoom(room.path, { pinned: false });
    this.savePinned();
    this.prune();
  }

  // ---- worktrees criadas e removidas pelo mapa ----

  // Cria `<pasta-pai>/<repo>-worktrees/<branch>` a partir da branch atual da sala base,
  // e fixa a pasta nova como sala. Ao lado do repositório, e não dentro, para não sujar o status dele.
  async createWorktree(baseRoomId, branch) {
    const base = this.office.rooms.get(baseRoomId);
    if (!base) throw new Error('Sala não encontrada.');
    const info = await gitInfo(base.path);
    if (!info) throw new Error('Esta sala não é um repositório git.');
    branch = String(branch || '').trim();
    if (!(await validBranchName(branch))) throw new Error(`Nome de branch inválido: "${branch}". Use algo como feat/minha-tarefa.`);
    const slug = branch.replace(/[\\/]+/g, '-').replace(/[^\w.-]/g, '');
    const dest = path.join(path.dirname(info.mainRoot), `${info.repo}-worktrees`, slug);
    if (fs.existsSync(dest)) throw new Error(`Já existe uma pasta em ${dest}.`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await addWorktree(base.path, branch, dest, info.branch || 'HEAD');
    return this.pin(dest);
  }

  async deleteWorktree(roomId) {
    const room = this.office.rooms.get(roomId);
    if (!room) throw new Error('Sala não encontrada.');
    if (!room.isWorktree) throw new Error('Só dá para remover salas que são worktrees, não o repositório principal.');
    if ([...this.office.agents.values()].some((a) => a.roomId === roomId && a.control === 'live')) {
      throw new Error('Há um agente conectado nesta sala. Pare-o ou espere ele fechar antes de remover.');
    }
    const info = await gitInfo(room.path);
    if (!info) throw new Error('Esta pasta não parece mais ser uma worktree do git.');
    await removeWorktree(info.mainRoot, room.path);
    for (const p of [...this.pinned]) if (roomKey(p) === roomId) this.pinned.delete(p);
    this.savePinned();
    for (const [k, v] of this.cwdMap) if (v === roomId) this.cwdMap.delete(k);
    this.office.removeRoom(roomId);
  }

  async worktreeContext(roomId) {
    const room = this.office.rooms.get(roomId);
    if (!room) throw new Error('Sala não encontrada.');
    if (!room.isWorktree) throw new Error('Esta sala é o repositório principal; só worktrees podem ser juntadas nele.');
    const info = await gitInfo(room.path);
    if (!info) throw new Error('Esta pasta não parece mais ser uma worktree do git.');
    return { room, info };
  }

  async previewMerge(roomId) {
    const { room, info } = await this.worktreeContext(roomId);
    const busy = [...this.office.agents.values()].some((a) => a.roomId === roomId && a.control === 'live'
      && ['working', 'thinking', 'waiting'].includes(a.status));
    return { ...(await mergePreview(info.mainRoot, room.path)), mainPath: info.mainRoot, busy };
  }

  // Revalida tudo na hora de juntar: a prévia pode ter ficado velha.
  async mergeWorktree(roomId) {
    const p = await this.previewMerge(roomId);
    if (p.busy) throw new Error('Um agente ainda está trabalhando nesta sala. Espere ele terminar ou pare-o.');
    if (p.dirtyWorktree.length) throw new Error(`A worktree tem ${p.dirtyWorktree.length} alteração(ões) não commitada(s). Faça commit (ou peça ao agente) antes de juntar.`);
    if (p.dirtyMain.length) throw new Error(`A pasta principal (${p.target}) tem ${p.dirtyMain.length} alteração(ões) não commitada(s). Resolva lá antes de juntar.`);
    if (!p.total) throw new Error(`Não há nada para juntar: ${p.branch} não tem commits novos em relação a ${p.target}.`);
    const res = await mergeBranch(p.mainPath, p.branch);
    return { merged: res.ok, conflicts: res.conflicts || null, output: res.output || '', target: p.target, branch: p.branch, total: p.total };
  }

  savePinned() {
    if (!this.pinnedFile) return;
    fs.mkdirSync(path.dirname(this.pinnedFile), { recursive: true });
    fs.writeFileSync(this.pinnedFile, JSON.stringify([...this.pinned], null, 2));
  }

  async resolveGit(cwd, key) {
    const info = await gitInfo(cwd);
    if (!info) return;
    const pinned = this.office.rooms.get(key)?.pinned || undefined;
    const room = this.office.upsertRoom(info.top, {
      repo: info.repo,
      label: info.isWorktree ? path.basename(info.top) : info.repo,
      branch: info.branch,
      isWorktree: info.isWorktree,
      mainRoot: roomKey(info.mainRoot),
      pinned,
    });
    if (room.id !== key) {
      this.cwdMap.set(key, room.id);
      for (const t of this.files.values()) if (t.ignoreCwd === key) t.ignoreCwd = room.id;
      this.office.moveAgents(key, room.id);
      this.office.removeRoom(key);
    }
    await this.discoverWorktrees(info);
  }

  async discoverWorktrees(info) {
    const mainKey = roomKey(info.mainRoot);
    if (this.repos.has(mainKey)) return;
    this.repos.add(mainKey);
    const list = await listWorktrees(info.mainRoot);
    for (const wt of list.slice(0, MAX_WORKTREE_ROOMS)) {
      if (!fs.existsSync(wt.path)) continue;
      const isMain = roomKey(wt.path) === mainKey;
      const isNew = !this.office.rooms.has(roomKey(wt.path));
      this.office.upsertRoom(wt.path, {
        repo: info.repo,
        label: isMain ? info.repo : path.basename(wt.path),
        branch: wt.branch,
        isWorktree: !isMain,
        mainRoot: mainKey,
        source: isNew ? 'git' : undefined,
      });
    }
  }

  // Remove salas vazias de repositórios sem nenhum agente ativo.
  prune() {
    const busy = new Set([...this.office.agents.values()].map((a) => a.roomId));
    for (const r of this.office.rooms.values()) if (r.pinned) busy.add(r.id);
    const activeRepos = new Set();
    for (const r of this.office.rooms.values()) if (busy.has(r.id) && r.mainRoot) activeRepos.add(r.mainRoot);
    for (const r of [...this.office.rooms.values()]) {
      if (busy.has(r.id) || (r.mainRoot && activeRepos.has(r.mainRoot))) continue;
      this.office.removeRoom(r.id);
      if (r.mainRoot) this.repos.delete(r.mainRoot);
      for (const [k, v] of this.cwdMap) if (v === r.id) this.cwdMap.delete(k);
    }
  }
}
