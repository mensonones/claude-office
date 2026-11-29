// Estado do escritório: salas (worktrees/pastas) e agentes (sessões e subagentes).
// Tudo que muda vira um evento 'event' que o servidor repassa aos navegadores via SSE.
import { EventEmitter } from 'node:events';
import path from 'node:path';

const LOG_SIZE = 80;
const DONE_LINGER_MS = 25_000;

export const roomKey = (p) =>
  path.resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

// Nome da sala a partir do caminho, antes de o git responder.
export function describePath(p) {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  const lower = parts.map((s) => s.toLowerCase());
  const wi = lower.lastIndexOf('worktrees');
  if (wi > 0 && wi < parts.length - 1) {
    let ri = wi - 1;
    if (parts[ri].startsWith('.') && ri > 0) ri--;
    return { repo: parts[ri], label: parts[wi + 1], isWorktree: true };
  }
  if (lower.includes('scratch-workspaces')) return { repo: 'sem pasta', label: 'rascunho', isWorktree: false };
  const name = parts.at(-1) || String(p);
  return { repo: name, label: name, isWorktree: false };
}

function statusFor(act) {
  if (act.kind === 'tool' && act.tool === 'AskUserQuestion') return 'waiting';
  return { think: 'thinking', say: 'working', tool: 'working', spawn: 'working', prompt: 'working', error: 'working', handback: 'done' }[act.kind] ?? null;
}

const pub = ({ log, published, ...rest }) => rest;
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export class Office extends EventEmitter {
  constructor() {
    super();
    this.rooms = new Map();
    this.agents = new Map();
    this.timers = new Map();
  }

  send(ev) {
    this.emit('event', ev);
  }

  upsertRoom(p, info = {}) {
    const id = roomKey(p);
    let room = this.rooms.get(id);
    if (!room) {
      room = { id, path: path.resolve(p), ...describePath(p), branch: null, source: 'session', mainRoot: null, ...defined(info) };
      this.rooms.set(id, room);
      this.send({ t: 'room', room });
      return room;
    }
    let changed = false;
    for (const [k, v] of Object.entries(defined(info))) {
      if (room[k] !== v) { room[k] = v; changed = true; }
    }
    if (changed) this.send({ t: 'room', room });
    return room;
  }

  removeRoom(id) {
    if (this.rooms.delete(id)) this.send({ t: 'room-remove', id });
  }

  upsertAgent(id, patch, { silent = false } = {}) {
    let a = this.agents.get(id);
    if (!a) {
      a = {
        id, name: this.nameFor?.(id) || `sessão ${id.slice(0, 5)}`, kind: 'main', parentId: null, roomId: null,
        status: 'idle', statusText: null, model: null, agentType: null, lastTs: 0, log: [], published: false,
        // 'live' = processo do mapa rodando; 'resumable' = criado pelo mapa, retomável; null = sessão de fora
        control: this.controlFor?.(id) ?? null,
        forkOf: this.forkOfFor?.(id) ?? null, // sessão de origem, quando é uma cópia feita pelo mapa
      };
      this.agents.set(id, a);
    }
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined && a[k] !== v) { a[k] = v; changed = true; }
    }
    if (!silent && a.roomId) {
      if (!a.published) this.publish(a);
      else if (changed) this.send({ t: 'agent', agent: pub(a) });
    }
    return a;
  }

  publish(a) {
    if (!a?.roomId) return;
    a.published = true;
    this.send({ t: 'agent', agent: pub(a), log: a.log });
  }

  act(id, act, { silent = false } = {}) {
    const a = this.agents.get(id);
    if (!a) return;
    act.ts ??= Date.now();
    a.log.push(act);
    if (a.log.length > LOG_SIZE) a.log.splice(0, a.log.length - LOG_SIZE);
    a.lastTs = Math.max(a.lastTs, act.ts);
    const status = statusFor(act);
    // Agentes do mapa: o processo diz quando o turno acabou; linhas atrasadas do transcript
    // daquele turno não devem reacender o status.
    const locked = status !== 'done' && (this.turnOver?.(id) || !!a.permission);
    if (status && !locked) { a.status = status; a.statusText = null; }
    if (!silent && a.published) this.send({ t: 'act', agentId: id, act, status: a.status });
    if (a.status === 'done' && a.kind === 'sub' && !silent) this.scheduleRemoval(id);
  }

  setStatus(id, status, { text = null, silent = false } = {}) {
    const a = this.agents.get(id);
    if (!a) return;
    if (a.status === status && a.statusText === text) return;
    a.status = status;
    a.statusText = text;
    if (status === 'waiting') a.log.push({ kind: 'wait', text: text || 'esperando você', ts: Date.now() });
    if (!silent && a.published) this.send({ t: 'status', agentId: id, status, text });
    if (status === 'done' && a.kind === 'sub' && !silent) this.scheduleRemoval(id);
  }

  scheduleRemoval(id) {
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id);
      if (this.agents.get(id)?.status === 'done') this.removeAgent(id);
    }, DONE_LINGER_MS));
  }

  removeAgent(id) {
    const a = this.agents.get(id);
    if (!a) return;
    this.agents.delete(id);
    clearTimeout(this.timers.get(id));
    if (a.published) this.send({ t: 'agent-remove', id });
  }

  moveAgents(fromRoomId, toRoomId) {
    for (const a of this.agents.values()) {
      if (a.roomId === fromRoomId) this.upsertAgent(a.id, { roomId: toRoomId }, { silent: !a.published });
    }
  }

  snapshot() {
    return {
      rooms: [...this.rooms.values()],
      agents: [...this.agents.values()].filter((a) => a.published).map((a) => ({ ...pub(a), log: a.log })),
    };
  }
}
