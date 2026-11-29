// Agentes do próprio mapa: o servidor roda o `claude` instalado em modo não interativo
// (`claude -p` com stream-json), numa sala (worktree), e conversa com ele pelo stdin.
//
// O que aparece no mapa (ferramentas, falas) continua vindo do transcript, como em qualquer
// sessão. Daqui saem só o controle (iniciar, mensagem, parar) e o texto ao vivo (tokens).
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODES = ['acceptEdits', 'auto', 'plan', 'default'];
const IDLE_CLOSE_MS = 15 * 60_000;
const TYPING_THROTTLE_MS = 120;
const STOP_GRACE_MS = 4000;
const MCP_SCRIPT = fileURLToPath(new URL('./office-mcp.js', import.meta.url));

const clip = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

// Variáveis que um processo herda quando o servidor é aberto de dentro de uma sessão do
// Claude (app desktop, terminal). Passadas adiante, fariam o agente novo achar que é filho
// daquela sessão. Quem abre o servidor num terminal comum não tem nenhuma delas.
export function cleanEnv() {
  const env = { ...process.env };
  const inherited = env.CLAUDECODE || env.CLAUDE_CODE_CHILD_SESSION;
  for (const k of Object.keys(env)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_.+|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_.+|CLAUDE_PREVIEW_.+)$/.test(k)) delete env[k];
  }
  if (inherited) delete env.ANTHROPIC_BASE_URL;
  return env;
}

export class Runner {
  constructor(office, { bin = 'claude', dataDir, watcher = null, maxLive = 4, mcpUrl = null }) {
    this.maxLive = Math.max(1, maxLive);
    this.office = office;
    this.mcpUrl = mcpUrl;
    // Script de teste com caminho relativo: resolve agora, porque o agente roda na pasta da sala.
    this.bin = bin.endsWith('.js') ? path.resolve(bin) : bin;
    this.watcher = watcher;
    this.file = path.join(dataDir, 'managed.json');
    this.runs = new Map(); // sessionId -> run
    this.all = new Set(); // todos os processos vivos, inclusive os que ainda não informaram a sessão
    this.saved = { sessions: {} };
    try { this.saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* primeira vez */ }
    this.saved.sessions ??= {};
    try { office.usage = JSON.parse(fs.readFileSync(path.join(dataDir, 'usage.json'), 'utf8')); } catch { /* ainda sem dados */ }
    office.controlFor = (id) => this.controlOf(id);
    office.turnOver = (id) => { const run = this.runs.get(id); return !!run && !run.busy; };
    office.nameFor = (id) => this.saved.sessions[id]?.name || null; // sessões -p não têm título
    office.forkOfFor = (id) => this.saved.sessions[id]?.forkOf || null; // cópia de qual sessão
    setInterval(() => this.closeIdle(), 60_000).unref();
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { this.shutdown(); process.exit(0); });
    process.on('exit', () => this.shutdown());
  }

  controlOf(id) {
    if (this.runs.has(id)) return 'live';
    return this.saved.sessions[id] ? 'resumable' : null;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.saved, null, 2));
  }

  // ---- ações vindas do mapa ----

  start({ roomId, prompt, mode = 'acceptEdits', name, review = false }, onTurn) {
    const room = this.office.rooms.get(roomId);
    if (!room) throw new Error('Sala não encontrada.');
    if (!fs.existsSync(room.path)) throw new Error(`A pasta da sala não existe mais: ${room.path}`);
    if (!MODES.includes(mode)) throw new Error('Modo de permissão inválido.');
    const text = String(prompt ?? '').trim();
    if (!text) throw new Error('Escreva o que o agente deve fazer.');
    const run = this.spawnRun({ cwd: room.path, roomId: room.id, mode, name: clip(name || text, 50), review });
    this.send(run, text, onTurn);
    return run.tempId;
  }

  async message(id, text) {
    text = String(text ?? '').trim();
    if (!text) throw new Error('Mensagem vazia.');
    let run = this.runs.get(id);
    if (run?.closing) {
      // O processo está saindo (ocioso ou por limite): espera ele fechar e retoma a sessão.
      const old = run;
      await new Promise((r) => (old.child.exitCode !== null ? r() : old.child.once('exit', r)));
      run = this.runs.get(id);
    }
    if (!run) {
      const saved = this.saved.sessions[id];
      if (!saved) throw new Error('Esta sessão não foi iniciada pelo mapa. Responda a ela no app ou no terminal onde ela está aberta.');
      if (!fs.existsSync(saved.cwd)) throw new Error(`A pasta da sessão não existe mais: ${saved.cwd}`);
      run = this.spawnRun({ cwd: saved.cwd, roomId: saved.roomId, mode: saved.mode, name: saved.name, resume: id, review: Boolean(saved.review) });
    }
    this.send(run, text);
  }

  stop(id) {
    const run = this.runs.get(id);
    if (!run?.activeTurn) return;
    run.activeTurn.interrupted = true;
    // Pede para interromper o turno; se o processo não obedecer, encerra à força.
    this.write(run, { type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } });
    clearTimeout(run.stopTimer);
    run.stopTimer = setTimeout(() => { if (run.activeTurn?.interrupted) this.kill(run); }, STOP_GRACE_MS);
  }

  // ---- processos ----

  // Cada processo do claude usa ~200 MB. Acima do limite, fecha o ocioso mais antigo
  // (a sessão fica retomável); se todos estiverem trabalhando, recusa.
  makeRoom() {
    const live = [...this.all].filter((r) => !r.closing);
    if (live.length < this.maxLive) return;
    const idle = live.filter((r) => !r.busy).sort((a, b) => a.lastActive - b.lastActive)[0];
    if (!idle) {
      throw new Error(`Já há ${this.maxLive} agentes trabalhando ao mesmo tempo. Pare um deles ou aumente CLAUDE_OFFICE_MAX_AGENTS.`);
    }
    idle.closing = true;
    idle.child.stdin.end();
  }

  // A cópia no mapa mais recente de uma sessão do app/terminal (null se não houver).
  latestFork(sourceId) {
    let best = null;
    for (const [id, s] of Object.entries(this.saved.sessions)) {
      if (s.forkOf !== sourceId || !fs.existsSync(s.cwd)) continue;
      if (!best || String(s.created) > String(best.created)) best = { id, created: s.created };
    }
    return best?.id ?? null;
  }

  // "Continuar no mapa": cria uma cópia (--fork-session) de uma sessão aberta no app ou no
  // terminal. A cópia tem o mesmo histórico e um id novo; a original só é lida, nunca escrita.
  fork(sourceId, { text, mode = 'acceptEdits', name } = {}) {
    const src = this.office.agents.get(sourceId);
    if (!src) throw new Error('Sessão não encontrada.');
    if (src.kind === 'sub') throw new Error('Subagentes não podem ser continuados; continue a sessão principal.');
    const room = this.office.rooms.get(src.roomId);
    if (!room || !fs.existsSync(room.path)) throw new Error('A pasta desta sessão não existe mais.');
    if (!MODES.includes(mode)) throw new Error('Modo de permissão inválido.');
    const first = String(text ?? '').trim();
    if (!first) throw new Error('Escreva a primeira mensagem para a cópia.');
    // a segunda cópia em diante ganha um número, para não ficarem com o mesmo nome
    const n = Object.values(this.saved.sessions).filter((s) => s.forkOf === sourceId).length + 1;
    const run = this.spawnRun({
      cwd: room.path, roomId: room.id, mode, name: clip(name || `${src.name} · mapa${n > 1 ? ` ${n}` : ''}`, 50), resume: sourceId, fork: true,
    });
    this.send(run, first);
    return run.tempId;
  }

  spawnRun({ cwd, roomId, mode, name, resume = null, fork = false, review = false }) {
    this.makeRoom();
    // --permission-prompt-tool stdio: o que o modo de permissão não decidir sozinho vira um
    // pedido (control_request "can_use_tool") que o mapa mostra para você aprovar ou negar.
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--include-partial-messages', '--permission-mode', mode, '--permission-prompt-tool', 'stdio'];
    if (resume) args.push('--resume', resume);
    if (fork) args.push('--fork-session');
    const mcpKey = this.mcpUrl && !review ? randomUUID() : null;
    if (mcpKey) args.push('--mcp-config', JSON.stringify({ mcpServers: {
      'claude-office': {
        command: process.execPath, args: [MCP_SCRIPT],
        env: { CLAUDE_OFFICE_MCP_URL: this.mcpUrl, CLAUDE_OFFICE_MCP_KEY: mcpKey },
      },
    } }));
    // Para testes: CLAUDE_OFFICE_CLAUDE_BIN pode apontar para um script .js (roda com o node).
    const [cmd, cmdArgs] = this.bin.endsWith('.js') ? [process.execPath, [this.bin, ...args]] : [this.bin, args];
    const child = spawn(cmd, cmdArgs, { cwd, env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const run = {
      // Numa cópia, o id só chega no init (é novo); numa retomada, já é o da sessão.
      tempId: randomUUID(), child, cwd, roomId, mode, name, review, mcpKey, sessionId: fork ? null : resume, forkOf: fork ? resume : null,
      busy: false, activeTurn: null, turnQueue: [], pending: '', stderr: '', lastActive: Date.now(), typing: null, typingTimer: null,
      permissions: new Map(), // requestId -> pedido de permissão esperando você
    };
    this.all.add(run);
    if (resume && !fork) {
      this.runs.set(resume, run);
      this.office.upsertAgent(resume, { control: 'live' });
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      run.pending += chunk;
      let nl;
      while ((nl = run.pending.indexOf('\n')) >= 0) {
        const line = run.pending.slice(0, nl).trim();
        run.pending = run.pending.slice(nl + 1);
        if (!line) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        try { this.onEvent(run, o); } catch (err) { console.error('[runner]', err.message); }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => { run.stderr = (run.stderr + c).slice(-2000); });
    child.stdin.on('error', () => { /* processo já saiu */ });
    child.on('error', (err) => {
      this.failTurns(run);
      this.all.delete(run);
      if (run.sessionId && this.runs.get(run.sessionId) === run) {
        this.runs.delete(run.sessionId);
        this.office.upsertAgent(run.sessionId, { control: this.controlOf(run.sessionId) });
      }
      const message = err.code === 'ENOENT'
        ? 'Não encontrei o comando "claude". Instale o Claude Code ou defina CLAUDE_OFFICE_CLAUDE_BIN.'
        : err.message;
      this.office.send({ t: 'run-error', tempId: run.tempId, agentId: run.sessionId, message });
    });
    child.on('exit', (code) => {
      clearTimeout(run.stopTimer);
      this.failTurns(run);
      this.all.delete(run);
      const id = run.sessionId;
      if (id && this.runs.get(id) === run) this.runs.delete(id);
      if (id) {
        if (run.permissions.size) { run.permissions.clear(); this.publishPermission(run); }
        this.office.upsertAgent(id, { control: this.controlOf(id) });
        this.office.setStatus(id, 'idle');
      } else if (code !== 0) {
        this.office.send({ t: 'run-error', tempId: run.tempId, message: clip(run.stderr, 400) || `O claude saiu com código ${code}.` });
      }
    });
    return run;
  }

  write(run, obj) {
    if (run.child.stdin.writable) run.child.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  failTurns(run) {
    run.closing = true;
    const turns = [run.activeTurn, ...run.turnQueue];
    run.activeTurn = null;
    run.turnQueue.length = 0;
    run.busy = false;
    if (run.sessionId) this.office.setStatus(run.sessionId, 'idle');
    for (const turn of turns) turn?.onTurn?.({ ok: false });
  }

  send(run, text, onTurn = null) {
    if (run.closing || !run.child.stdin.writable) throw new Error('O processo do agente está encerrando.');
    if (run.turnQueue.length >= 20) throw new Error('Há muitas mensagens na fila deste agente.');
    run.turnQueue.push({ text, onTurn, interrupted: false });
    if (!run.activeTurn) this.startNextTurn(run);
  }

  startNextTurn(run) {
    const turn = run.turnQueue.shift();
    run.activeTurn = turn ?? null;
    run.busy = Boolean(turn);
    run.lastActive = Date.now();
    if (run.sessionId) this.office.setStatus(run.sessionId, turn ? 'working' : 'idle');
    if (turn) this.write(run, { type: 'user', message: { role: 'user', content: turn.text } });
  }

  onEvent(run, o) {
    if (o.type === 'system' && o.subtype === 'init' && o.session_id) {
      const id = o.session_id;
      const first = !run.sessionId;
      run.sessionId = id;
      this.runs.set(id, run);
      if (!this.saved.sessions[id]) {
        this.saved.sessions[id] = {
          cwd: run.cwd, roomId: run.roomId, mode: run.mode, name: run.name, created: new Date().toISOString(),
          ...(run.forkOf ? { forkOf: run.forkOf } : {}),
          ...(run.review ? { review: true } : {}),
        };
        this.save();
      }
      const existing = this.office.agents.get(id);
      this.office.upsertAgent(id, {
        kind: 'main', roomId: existing?.roomId || run.roomId, control: 'live', status: 'working', forkOf: run.forkOf || undefined,
        name: existing?.published ? undefined : run.name, lastTs: Date.now(),
      });
      if (first) this.office.send({ t: 'run-started', tempId: run.tempId, agentId: id });
      this.watcher?.scanSoon();
      return;
    }
    if (!run.sessionId) return;
    const id = run.sessionId;

    if (o.type === 'control_request' && o.request?.subtype === 'can_use_tool') {
      this.askPermission(run, o.request_id, o.request);
      return;
    }
    if (o.type === 'control_cancel_request') {
      run.permissions.delete(o.request_id);
      this.publishPermission(run);
      return;
    }

    if (o.type === 'stream_event' && !o.parent_tool_use_id) {
      const ev = o.event || {};
      if (ev.type === 'content_block_start') {
        const kind = ev.content_block?.type === 'thinking' ? 'think' : ev.content_block?.type === 'text' ? 'say' : null;
        run.typing = kind ? { kind, text: '' } : null;
      } else if (ev.type === 'content_block_delta' && run.typing) {
        const d = ev.delta || {};
        if (d.type === 'text_delta') run.typing.text += d.text || '';
        else if (d.type === 'thinking_delta') run.typing.text += d.thinking || '';
        else return;
        this.emitTyping(run, false);
      } else if (ev.type === 'content_block_stop' && run.typing) {
        this.emitTyping(run, true);
        run.typing = null;
      }
      return;
    }

    if (o.type === 'rate_limit_event' && o.rate_limit_info) {
      this.updateUsage(o.rate_limit_info);
      return;
    }

    if (o.type === 'result' && run.activeTurn) {
      const finished = run.activeTurn;
      clearTimeout(run.stopTimer);
      if (run.permissions.size) { run.permissions.clear(); this.publishPermission(run); }
      if (o.is_error && typeof o.result === 'string' && o.result) {
        this.office.act(id, { kind: 'error', text: clip(o.result, 300) });
      }
      if (run.child.stdin.writable && !run.closing) this.startNextTurn(run);
      else {
        run.activeTurn = null;
        this.failTurns(run);
      }
      finished.onTurn?.({ ok: o.subtype === 'success' && !o.is_error && !finished.interrupted, result: o.result });
    }
  }

  // ---- uso do plano (janelas de 5 h e semanal), informado pelo CLI ----

  updateUsage(info) {
    const w = info.unifiedWindows || {};
    const pick = (x) => (x && typeof x.utilization === 'number'
      ? { used: x.utilization, resetsAt: x.resetsAt ? x.resetsAt * 1000 : null, status: x.status || null }
      : null);
    const usage = {
      fiveHour: pick(w.five_hour), week: pick(w.seven_day),
      status: info.status || null, updatedAt: Date.now(),
    };
    if (!usage.fiveHour && !usage.week) return;
    this.office.usage = usage;
    this.office.send({ t: 'usage', usage });
    try { fs.writeFileSync(path.join(path.dirname(this.file), 'usage.json'), JSON.stringify(usage)); } catch { /* sem pasta ainda */ }
  }

  // ---- permissões ----

  askPermission(run, requestId, r) {
    const input = r.input && typeof r.input === 'object' ? r.input : {};
    const target = input.command || input.file_path || input.notebook_path || input.url || input.pattern || input.path
      || JSON.stringify(input);
    run.permissions.set(requestId, {
      requestId,
      tool: String(r.display_name || r.tool_name || 'ferramenta'),
      text: clip(target, 300),
      description: clip(r.description || r.decision_reason || r.title || '', 300),
      input,
      // "Permitir nesta sessão" reaproveita as regras que o próprio CLI sugere, só na memória da sessão.
      rules: (Array.isArray(r.permission_suggestions) ? r.permission_suggestions : [])
        .filter((s) => s?.type === 'addRules' && s.behavior === 'allow'),
    });
    this.publishPermission(run);
  }

  publishPermission(run) {
    const id = run.sessionId;
    if (!id) return;
    const first = run.permissions.values().next().value;
    this.office.upsertAgent(id, {
      permission: first
        ? { requestId: first.requestId, tool: first.tool, text: first.text, description: first.description,
          canRemember: first.rules.length > 0, queued: run.permissions.size - 1 }
        : null,
    });
    if (first) this.office.setStatus(id, 'waiting', { text: `${first.tool}: ${clip(first.text, 80)}` });
    else if (run.busy) this.office.setStatus(id, 'working');
  }

  answer(id, requestId, decision, remember = false) {
    const run = this.runs.get(id);
    const p = run?.permissions.get(requestId);
    if (!p) throw new Error('Esse pedido não está mais pendente.');
    let response;
    if (decision === 'allow') {
      response = { behavior: 'allow', updatedInput: p.input };
      if (remember && p.rules.length) response.updatedPermissions = p.rules.map((s) => ({ ...s, destination: 'session' }));
    } else {
      response = { behavior: 'deny', message: 'O usuário negou este pedido pelo Claude Office.' };
    }
    this.write(run, { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    run.permissions.delete(requestId);
    this.office.act(id, { kind: decision === 'allow' ? 'allowed' : 'denied', tool: p.tool, text: p.text });
    this.publishPermission(run);
  }

  emitTyping(run, done) {
    const send = () => {
      run.typingTimer = null;
      if (!run.typing) return;
      this.office.send({ t: 'typing', agentId: run.sessionId, kind: run.typing.kind, text: run.typing.text.slice(-600), done });
    };
    if (done) { clearTimeout(run.typingTimer); send(); return; }
    if (!run.typingTimer) run.typingTimer = setTimeout(send, TYPING_THROTTLE_MS);
  }

  // Processos parados há muito tempo são fechados; a sessão continua retomável.
  closeIdle() {
    const now = Date.now();
    for (const run of this.runs.values()) {
      if (!run.busy && now - run.lastActive > IDLE_CLOSE_MS) { run.closing = true; run.child.stdin.end(); }
    }
  }

  kill(run) {
    const pid = run.child.pid;
    if (!pid || run.child.exitCode !== null) return;
    if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    else run.child.kill('SIGTERM');
  }

  shutdown() {
    for (const run of this.all) this.kill(run);
  }
}
