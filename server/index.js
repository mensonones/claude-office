// Servidor local do Claude Office.
//   GET  /         interface 2D (public/)
//   GET  /events   fluxo SSE com snapshot + eventos ao vivo
//   POST /hook     recebe eventos dos hooks do Claude Code (opcional)
//   POST /api/agents                inicia um agente numa sala
//   POST /api/agents/:id/message    manda mensagem (retoma a sessão se o processo fechou)
//   POST /api/agents/:id/stop       interrompe o turno atual
//   POST /api/agents/:id/permission responde a um pedido de permissão (allow/deny)
//   POST /api/agents/:id/fork       continua uma sessão do app/terminal como cópia (--fork-session);
//                                   reaproveita a cópia que já existe, a menos que venha {fresh:true}
//   POST /api/commands              comandos e subagentes que o claude oferece na pasta da sala
//   POST /api/folders             pastas e worktrees que o Claude Code conhece (para escolher salas)
//   POST /api/rooms/open           abre a sala no VS Code ({app:'code'}) ou no gerenciador de arquivos
//   POST /api/worktrees             cria worktree (sala nova) e, se vier tarefa, um agente nela
//   POST /api/worktrees/remove      remove uma worktree limpa
//   POST /api/worktrees/merge-preview  o que entraria na branch principal
//   POST /api/worktrees/merge       junta a branch da worktree na principal (desfaz se der conflito)
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Office } from './office.js';
import { TranscriptWatcher } from './transcripts.js';
import { handleHook } from './hooks.js';
import { startDemo } from './demo.js';
import { Runner, MODES, cleanEnv } from './runner.js';
import { CommandCatalog } from './commands.js';
import { GitStatus } from './gitstatus.js';
import { RoomStacks } from './stack.js';
import { Collaboration } from './collaboration.js';
import { Tasks } from './tasks.js';
import { Dependencies } from './dependencies.js';
import { resolvedRooms, simulate, verifyCommit, version } from './integration.js';
import { openFolder } from './open.js';
import { FolderCatalog } from './catalog.js';
import { deliveryBase, roomDiff, testedDiff } from './git.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '..', 'public');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const PORT = Number(opt('port', process.env.CLAUDE_OFFICE_PORT || 4317));
const HOURS = Number(opt('hours', process.env.CLAUDE_OFFICE_HOURS || 3));
const PROJECTS = opt('projects', process.env.CLAUDE_OFFICE_PROJECTS || path.join(os.homedir(), '.claude', 'projects'));
const DEMO = flag('demo');

const office = new Office();
const clients = new Set();
office.on('event', (ev) => {
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of clients) res.write(data);
});

const DATA = opt('data', process.env.CLAUDE_OFFICE_DATA || path.resolve(__dirname, '..', 'data'));
const CLAUDE_BIN = process.env.CLAUDE_OFFICE_CLAUDE_BIN || 'claude';

let watcher = null;
let runner = null;
let tasks = null;
let collaboration = null;
let dependencies = null;
let catalog = null;
let commands = null;
let checkRunning = false;

async function runOfficeCheck(fn) {
  if (checkRunning) throw new Error('Já existe uma verificação em andamento.');
  checkRunning = true;
  try { return await fn(); } finally { checkRunning = false; }
}
if (DEMO) startDemo(office);
else {
  // O runner vem antes do watcher para que agentes criados pelo mapa já nasçam controláveis.
  runner = new Runner(office, {
    bin: CLAUDE_BIN, dataDir: DATA, maxLive: Number(process.env.CLAUDE_OFFICE_MAX_AGENTS || 4),
    mcpUrl: `http://127.0.0.1:${PORT}/api/office-mcp`,
  });
  collaboration = new Collaboration(office, runner);
  watcher = new TranscriptWatcher(office, {
    projectsDir: PROJECTS, windowMs: HOURS * 3600_000, pinnedFile: path.join(DATA, 'rooms.json'),
  });
  dependencies = new Dependencies(office, DATA);
  tasks = new Tasks(office, runner, DATA, dependencies);
  runner.watcher = watcher;
  watcher.start();
  catalog = new FolderCatalog({ projectsDir: PROJECTS });
  commands = new CommandCatalog({ bin: CLAUDE_BIN, env: cleanEnv });
  new GitStatus(office);
  new RoomStacks(office);
}

setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
}, 15_000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Só aceita acessos pelo próprio computador (protege contra DNS rebinding).
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);

function end(res, code, body = '') {
  res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(body);
}

async function serveStatic(res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return end(res, 400); }
  if (rel === '/') rel = '/index.html';
  const file = path.resolve(PUBLIC, `.${rel}`);
  if (!file.startsWith(PUBLIC + path.sep)) return end(res, 403);
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  } catch {
    end(res, 404, 'não encontrado');
  }
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// POSTs que mexem em agentes: só JSON (força preflight em pedidos de outros sites) e,
// se o navegador mandar Origin, só a nossa própria página.
function postGuard(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) return 415;
  const origin = req.headers.origin;
  if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))) return 403;
  return 0;
}

async function api(req, res, url) {
  if (!runner) return json(res, 409, { error: 'O modo demonstração não inicia agentes nem fixa salas.' });
  const bad = postGuard(req);
  if (bad) return end(res, bad);
  let body;
  try { body = JSON.parse(await readBody(req, 200_000) || '{}'); } catch { return json(res, 400, { error: 'JSON inválido.' }); }
  try {
    if (url.pathname === '/api/office-mcp') {
      const authorization = req.headers.authorization;
      const run = [...runner.runs.values()].find((item) =>
        item.mcpKey && !item.closing && authorization === `Bearer ${item.mcpKey}`);
      if (req.headers.origin || !run) return json(res, 403, { error: 'Processo não autorizado.' });
      return json(res, 200, collaboration.call(run, body.name, body.arguments));
    }
    if (url.pathname === '/api/collaboration/inbox') return json(res, 200, { inbox: collaboration.inbox() });
    if (url.pathname === '/api/collaboration/resolve') {
      await collaboration.resolve(body.id, body.decision);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/dependencies/create') {
      return json(res, 201, { dependency: dependencies.create(body) });
    }
    if (url.pathname === '/api/dependencies/update') {
      return json(res, 200, { dependency: dependencies.update(body) });
    }
    if (url.pathname === '/api/dependencies/send') {
      const item = dependencies.items.find((entry) => entry.id === body.id && entry.status === 'ready');
      const agent = office.agents.get(body.agentId);
      const live = agent && runner.runs.get(agent.id);
      if (!item || agent?.roomId !== item.consumer || agent.kind === 'sub' ||
          !runner.controlOf(agent.id) || live?.busy || live?.closing ||
          ['working', 'thinking', 'waiting'].includes(agent.status)) {
        throw new Error('Escolha um agente disponível na sala que esperava a entrega.');
      }
      const provider = office.rooms.get(item.provider)?.label || 'outra sala';
      await runner.message(agent.id, `Entrega de ${provider}\nDependência: ${item.text}\n\n${item.context}`);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/integration') {
      const ids = body.roomIds;
      if (!Array.isArray(ids) || ids.length !== 2 || ids.some((id) => typeof id !== 'string')) {
        throw new Error('Escolha duas salas Git.');
      }
      if (body.inspect === true) {
        const rooms = await resolvedRooms(office, ids);
        return json(res, 200, { rooms, base: await version(rooms[0].mainRoot) });
      }
      const rehearsal = await runOfficeCheck(async () => {
        const result = await simulate(office, ids);
        if (result.combined && body.test === true) {
          result.check = await verifyCommit(result.rooms[0].mainRoot, result.combined);
        }
        return result;
      });
      return json(res, 200, { rehearsal });
    }
    if (url.pathname === '/api/tasks/delivery') {
      const task = tasks.items.find((item) => item.id === body.id);
      const room = task && office.rooms.get(task.roomId);
      if (!task || !room?.mainRoot) throw new Error('A tarefa não tem uma sala Git disponível.');
      if (body.diff === true) {
        if (!task.verification) throw new Error('Ainda não há teste registrado.');
        return json(res, 200, await testedDiff(room, task.verification));
      }
      if (body.test === true) {
        await runOfficeCheck(async () => {
          if (task.status !== 'done' || task.review?.status === 'running') throw new Error('Aguarde a conclusão da tarefa e da revisão.');
          const before = await version(room.path);
          if (before.dirty) throw new Error('Faça commit das alterações locais para testar uma versão identificável.');
          const base = await deliveryBase(room, before.head);
          const check = await verifyCommit(room.mainRoot, before.head);
          if (tasks.items.includes(task)) {
            task.verification = { ...check, base, at: Date.now() };
            tasks.save();
          }
        });
      }
      return json(res, 200, { task, version: await version(room.path) });
    }
    if (url.pathname === '/api/tasks/list') return json(res, 200, { tasks: tasks.items });
    if (url.pathname === '/api/tasks') return json(res, 201, { task: tasks.create(body) });
    if (url.pathname === '/api/tasks/update') {
      tasks.update(body.id, body.action);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/folders') return json(res, 200, { folders: await catalog.list() });
    if (url.pathname === '/api/commands') {
      const room = office.rooms.get(String(body.roomId || ''));
      if (!room) return json(res, 404, { error: 'Sala não encontrada.' });
      return json(res, 200, await commands.list(room.path));
    }
    if (url.pathname === '/api/rooms') {
      return json(res, 200, { roomId: watcher.pin(body.path) });
    }
    if (url.pathname === '/api/rooms/diff') {
      const room = office.rooms.get(String(body.roomId || ''));
      if (!room?.mainRoot) return json(res, 404, { error: 'Sala Git não encontrada.' });
      if (!['local', 'commits'].includes(body.scope)) return json(res, 400, { error: 'Tipo de comparação inválido.' });
      return json(res, 200, await roomDiff(room, body.scope));
    }
    if (url.pathname === '/api/rooms/open') {
      const room = office.rooms.get(String(body.roomId || ''));
      if (!room) return json(res, 404, { error: 'Sala não encontrada.' });
      await openFolder(room.path, body.app === 'code' ? 'code' : 'folder');
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/rooms/unpin') {
      watcher.unpin(String(body.roomId || ''));
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/worktrees') {
      const roomId = await watcher.createWorktree(String(body.roomId || ''), body.branch);
      let tempId = null;
      if (String(body.prompt || '').trim()) {
        tempId = runner.start({ roomId, prompt: body.prompt, mode: body.mode, name: body.name });
      }
      return json(res, 200, { roomId, tempId });
    }
    if (url.pathname === '/api/worktrees/merge-preview') {
      return json(res, 200, await watcher.previewMerge(String(body.roomId || '')));
    }
    if (url.pathname === '/api/worktrees/merge') {
      return json(res, 200, await watcher.mergeWorktree(String(body.roomId || '')));
    }
    if (url.pathname === '/api/worktrees/remove') {
      await watcher.deleteWorktree(String(body.roomId || ''));
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/agents') {
      const tempId = runner.start({ roomId: body.roomId, prompt: body.prompt, mode: body.mode, name: body.name });
      return json(res, 202, { tempId });
    }
    const m = url.pathname.match(/^\/api\/agents\/([\w-]+)\/(message|stop|permission|fork)$/);
    if (!m) return json(res, 404, { error: 'Rota desconhecida.' });
    if (m[2] === 'fork') {
      // Se a sessão já tem uma cópia no mapa, a mensagem vai para ela; só cria outra se pedirem.
      const copy = body.fresh ? null : runner.latestFork(m[1]);
      if (copy) {
        await runner.message(copy, body.text);
        return json(res, 202, { agentId: copy, reused: true });
      }
      return json(res, 202, { tempId: runner.fork(m[1], { text: body.text, mode: body.mode, name: body.name }) });
    }
    if (m[2] === 'message') await runner.message(m[1], body.text);
    else if (m[2] === 'permission') {
      if (body.decision !== 'allow' && body.decision !== 'deny') return json(res, 400, { error: 'Decisão inválida.' });
      runner.answer(m[1], String(body.requestId || ''), body.decision, !!body.remember);
    } else runner.stop(m[1]);
    return json(res, 202, { ok: true });
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
}

const server = http.createServer(async (req, res) => {
  if (!ALLOWED_HOSTS.has(req.headers.host)) return end(res, 403, 'host não permitido');
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname.startsWith('/api/')) return api(req, res, url);

  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    const config = { hours: HOURS, demo: DEMO, canRun: !!runner, modes: MODES };
    res.write(`data: ${JSON.stringify({ t: 'snapshot', config, usage: office.usage || null, dependencies: dependencies?.items || [], ...office.snapshot() })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(office.snapshot(), null, 2));
  }

  if (req.method === 'POST' && url.pathname === '/hook') {
    // Exigir JSON impede que páginas de outros sites postem aqui sem preflight.
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return end(res, 415);
    try {
      const payload = JSON.parse(await readBody(req));
      if (payload && typeof payload === 'object') handleHook(office, payload, watcher);
      return end(res, 204);
    } catch {
      return end(res, 400);
    }
  }

  if (req.method === 'GET') return serveStatic(res, url.pathname);
  end(res, 405);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`A porta ${PORT} já está em uso. Use --port <n>.`);
  else console.error(err);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Claude Office em http://localhost:${PORT}`);
  console.log(DEMO ? 'Modo demonstração (agentes falsos).' : `Lendo ${PROJECTS} (sessões das últimas ${HOURS}h).`);
});
