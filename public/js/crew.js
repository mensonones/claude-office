// Comportamento dos personagens: cada atividade vinda do servidor vira um destino
// (estação na sala), um balão e, às vezes, uma interação com outro agente.
import { SIT } from './world.js';
import { lookFor } from './art.js';

const SPEED = 5; // tiles por segundo
const IDLE_AFTER_MS = 15_000;

const TOOL_STATION = [
  [/^(Read|Grep|Glob|LS|NotebookRead|ToolSearch|Skill)$/, 'shelf'],
  [/^(Edit|Write|MultiEdit|NotebookEdit)$/, 'desk'],
  [/^(Bash|PowerShell|BashOutput|KillShell|KillBash|Monitor|TaskStop)$/, 'terminal'],
  [/^(WebSearch|WebFetch)$|browser|chrome|navigate|fetch/i, 'web'],
  [/^(Agent|Task|SendMessage)$|start_session|send_message/, 'meet'],
  [/^(TodoWrite|TaskCreate|TaskUpdate|EnterPlanMode|ExitPlanMode)$|update_plan|wrap_up|mark_chapter/, 'board'],
];

export function shortTool(name = '') {
  if (!name.startsWith('mcp__')) return name;
  const parts = name.split('__');
  return parts.at(-1);
}

export function stationForTool(name = '') {
  for (const [re, st] of TOOL_STATION) if (re.test(name)) return st;
  return 'desk';
}

export const TOOL_ICON = { shelf: '📖', desk: '✏️', terminal: '⌨️', web: '🌐', meet: '🤝', board: '📋' };

function stationFor(act, current) {
  const working = current && !['couch', 'coffee', 'stand'].includes(current);
  switch (act.kind) {
    case 'tool': return stationForTool(act.tool);
    case 'spawn': return 'meet';
    case 'prompt': return working ? null : 'desk';
    case 'think':
    case 'say':
    case 'error': return working ? null : 'desk';
    default: return null;
  }
}

function bubbleFor(act) {
  const now = performance.now();
  switch (act.kind) {
    case 'think': {
      const secs = act.ms ? ` ${Math.max(1, Math.round(act.ms / 1000))}s` : '';
      return { kind: 'think', text: act.text || `pensando…${secs}`, until: now + 3500 };
    }
    case 'say': return { kind: 'say', text: act.text, until: now + Math.min(9000, 2500 + act.text.length * 35) };
    case 'tool': {
      const icon = TOOL_ICON[stationForTool(act.tool)] || '🔧';
      return { kind: 'tool', text: `${icon} ${shortTool(act.tool)}${act.text ? ` · ${act.text}` : ''}`, until: now + 2600 };
    }
    case 'spawn': return { kind: 'tool', text: `🤝 chamando ${act.sub || 'subagente'}${act.text ? `: ${act.text}` : ''}`, until: now + 4000 };
    case 'prompt': return { kind: 'prompt', text: `📩 ${act.text}`, until: now + 5000 };
    case 'handback': return { kind: 'say', text: '📨 entregando o resultado', until: now + 2500 };
    case 'error': return { kind: 'error', text: `⚠️ ${act.text || 'erro na ferramenta'}`, until: now + 2600 };
    case 'interrupt': return { kind: 'error', text: '⏹ interrompido', until: now + 2600 };
    default: return null;
  }
}

class Sprite {
  constructor(data) {
    this.id = data.id;
    this.data = data;
    this.kind = data.kind;
    this.look = lookFor(data.kind === 'sub' && data.parentId ? `${data.id}` : data.id);
    this.x = 0; this.y = 0;
    this.path = [];
    this.dir = 'down';
    this.pose = 'stand';
    this.slot = null;
    this.stationType = null;
    this.queue = [];
    this.dwell = 0;
    this.bubble = null;
    this.alpha = 1;
    this.leaving = false;
    this.busy = false;
    this.lastActive = data.lastTs || Date.now();
    this.log = [];
  }

  arrive() {
    const type = this.slot?.type;
    this.pose = SIT.has(type) ? 'sit' : 'stand';
    if (this.slot) this.dir = this.slot.dir;
  }
}

export class Crew {
  constructor(world, view, { onLayout, onChange }) {
    this.world = world;
    this.view = view;
    this.rooms = new Map();
    this.sprites = new Map();
    this.particles = [];
    this.onLayout = onLayout;
    this.onChange = onChange;
    this.layoutSig = null;
  }

  sortedRooms() {
    return [...this.rooms.values()].sort((a, b) =>
      String(a.repo).localeCompare(String(b.repo)) ||
      (a.isWorktree ? 1 : 0) - (b.isWorktree ? 1 : 0) ||
      String(a.label).localeCompare(String(b.label)));
  }

  occupied() {
    return new Set([...this.sprites.values()].map((s) => s.data.roomId));
  }

  visibleRooms() {
    const occ = this.occupied();
    return this.sortedRooms().filter((r) => this.view.visible(r, occ.has(r.id)));
  }

  reset(snap) {
    this.rooms = new Map(snap.rooms.map((r) => [r.id, r]));
    for (const s of this.sprites.values()) this.world.release(s.id);
    this.sprites.clear();
    this.particles = [];
    const agents = [...snap.agents].sort((a, b) => (a.kind === 'sub') - (b.kind === 'sub'));
    for (const a of agents) this.addAgent(a, a.log, true, true);
    this.relayout(true);
    this.onChange();
  }

  // Recalcula a planta se o conjunto de salas visíveis mudou. Devolve true se mudou.
  relayout(force = false) {
    const rooms = this.visibleRooms();
    const sig = rooms.map((r) => r.id).join('|');
    if (!force && sig === this.layoutSig) {
      for (const r of rooms) this.world.updateRoom(r);
      return false;
    }
    this.layoutSig = sig;
    this.world.setRooms(rooms);
    this.particles = [];
    for (const s of [...this.sprites.values()]) {
      if (s.leaving) { this.sprites.delete(s.id); continue; }
      this.place(s);
    }
    this.onLayout?.();
    return true;
  }

  // Põe o personagem no mapa: chegando (se é novo) ou direto no lugar dele.
  place(s) {
    if (!this.world.byId.has(s.data.roomId)) {
      s.offstage = true;
      s.path = [];
      this.world.release(s.id);
      return;
    }
    if (s.spawning) {
      s.spawning = false;
      const a = s.data;
      const parent = a.parentId && this.sprites.get(a.parentId);
      const start = parent && !parent.offstage && parent.data.roomId === a.roomId
        ? { x: parent.x, y: parent.y }
        : a.kind === 'sub' ? this.world.door(a.roomId) : this.world.lobby;
      s.offstage = false;
      s.x = Math.round(start.x);
      s.y = Math.round(start.y);
      s.alpha = 0;
      this.goStation(s, a.kind === 'sub' ? 'meet' : 'desk');
      return;
    }
    this.goStation(s, s.stationType || 'desk', true);
  }

  room(room) {
    this.rooms.set(room.id, room);
    this.relayout();
    this.onChange();
  }

  roomRemove(id) {
    this.rooms.delete(id);
    this.relayout();
    this.onChange();
  }

  addAgent(a, log, teleport, defer = false) {
    const s = new Sprite(a);
    s.log = [...(log || [])];
    const parent = a.parentId && this.sprites.get(a.parentId);
    if (parent) s.parentColor = parent.look.shirt;
    this.sprites.set(a.id, s);
    if (teleport) {
      const last = [...s.log].reverse().find((x) => x.kind !== 'wait');
      const idle = a.status === 'idle' && Date.now() - (a.lastTs || 0) > 60_000;
      s.stationType = idle ? 'couch' : (last && stationFor(last, null)) || 'desk';
      if (a.status === 'waiting') s.bubble = { kind: 'wait', text: `✋ ${a.statusText || 'esperando você'}`, until: 0 };
    } else {
      s.spawning = true;
    }
    if (!defer && !this.relayout()) this.place(s);
    if (a.status === 'done' && a.kind === 'sub') this.leave(s);
  }

  agent(a, log) {
    const s = this.sprites.get(a.id);
    if (!s) {
      this.addAgent(a, log, false);
    } else {
      const moved = s.data.roomId !== a.roomId;
      s.data = { ...s.data, ...a };
      if (log) s.log = [...log];
      if (moved && !s.leaving && !this.relayout()) {
        if (s.offstage && this.world.byId.has(a.roomId)) {
          const door = this.world.door(a.roomId);
          s.x = door.x; s.y = door.y; s.offstage = false;
        }
        if (this.world.byId.has(a.roomId)) this.goStation(s, s.stationType || 'desk');
        else this.place(s);
      }
    }
    this.onChange();
  }

  act(id, act, status) {
    const s = this.sprites.get(id);
    if (!s) return;
    s.log.push(act);
    if (s.log.length > 80) s.log.splice(0, s.log.length - 80);
    if (status) { s.data.status = status; s.data.statusText = null; }
    s.data.lastTs = act.ts;
    s.queue.push(act);
    if (s.queue.length > 14) s.queue.splice(0, s.queue.length - 14);
    this.onChange(id);
  }

  status(id, status, text) {
    const s = this.sprites.get(id);
    if (!s) return;
    s.data.status = status;
    s.data.statusText = text || null;
    if (status === 'waiting') {
      s.log.push({ kind: 'wait', text: text || 'esperando você', ts: Date.now() });
      s.bubble = { kind: 'wait', text: `✋ ${text || 'esperando você'}`, until: 0 };
    } else if (s.bubble?.kind === 'wait') {
      s.bubble = null;
    }
    if (status === 'done' && s.kind === 'sub') this.finishSub(s);
    this.onChange(id);
  }

  // Texto chegando token a token (agentes iniciados pelo mapa).
  typing(id, kind, text, done) {
    const s = this.sprites.get(id);
    if (!s || s.leaving) return;
    const tail = text.length > 240 ? `…${text.slice(-240)}` : text;
    const now = performance.now();
    const empty = kind === 'think' ? 'pensando…' : '…'; // raciocínio oculto chega sem texto
    s.bubble = { kind: kind === 'think' ? 'think' : 'say', text: tail || empty, until: now + (done ? 6000 : 9000) };
    s.liveUntil = now + 5000;
    s.busy = true;
    s.lastActive = Date.now();
    s.data.status = kind === 'think' ? 'thinking' : 'working';
    if (['couch', 'coffee', 'stand'].includes(s.stationType) && !s.path.length) this.goStation(s, 'desk');
  }

  remove(id) {
    const s = this.sprites.get(id);
    if (s) this.leave(s);
    this.onChange();
  }

  leave(s) {
    if (s.leaving) return;
    s.leaving = true;
    s.queue = [];
    this.world.release(s.id);
    s.slot = null;
    if (s.offstage) { this.drop(s); return; }
    const door = this.world.door(s.data.roomId);
    s.path = this.world.path(s.x, s.y, door.x, door.y) || [];
  }

  drop(s) {
    this.sprites.delete(s.id);
    this.relayout();
    this.onChange();
  }

  finishSub(s) {
    if (s.leaving) return;
    const parent = this.sprites.get(s.data.parentId);
    if (parent && !parent.offstage && !s.offstage) this.envelope(s, parent);
    s.bubble = { kind: 'say', text: '📨 entregando o resultado', until: performance.now() + 2500 };
    setTimeout(() => this.leave(s), 1400);
  }

  envelope(from, to) {
    this.particles.push({ fx: from.x, fy: from.y, tx: to.x, ty: to.y, t: 0, dur: 1.1, to });
  }

  goStation(s, type, teleport = false) {
    s.stationType = type;
    if (!this.world.byId.has(s.data.roomId)) { this.place(s); return; }
    const slot = this.world.claim(s.data.roomId, type, s.id);
    s.slot = slot;
    s.offstage = false;
    if (teleport) {
      s.x = slot.x; s.y = slot.y; s.path = [];
      s.arrive();
      return;
    }
    const p = this.world.path(s.x, s.y, slot.x, slot.y);
    if (p === null) { s.x = slot.x; s.y = slot.y; s.path = []; s.arrive(); }
    else { s.path = p; if (!p.length) s.arrive(); }
  }

  process(s, act) {
    s.lastActive = Date.now();
    const type = stationFor(act, s.stationType);
    if (type && type !== s.stationType) this.goStation(s, type);
    const b = bubbleFor(act);
    // Se o texto acabou de chegar ao vivo, não troca o balão pela versão resumida do transcript.
    const live = s.liveUntil && performance.now() < s.liveUntil && (act.kind === 'think' || act.kind === 'say');
    if (b && !live) s.bubble = b;
    s.busy = act.kind === 'tool' || act.kind === 'think' || act.kind === 'say';
    s.dwell = act.kind === 'say' ? 2.2 : act.kind === 'think' ? 1.2 : 0.9;
    if (s.queue.length > 4) s.dwell *= 0.3;

    if (!s.offstage && act.kind === 'tool' && /SendMessage|send_message/.test(act.tool || '')) {
      const target = [...this.sprites.values()].find((o) => o !== s && !o.offstage && act.target && (o.id === act.target || o.data.name === act.target));
      const door = this.world.door(s.data.roomId);
      this.envelope(s, target || { x: door.x, y: door.y });
    }
    if (act.kind === 'handback') this.finishSub(s);
  }

  update(dt) {
    const now = performance.now();
    for (const s of [...this.sprites.values()]) {
      if (s.path.length) {
        const n = s.path[0];
        const dx = n.x - s.x, dy = n.y - s.y;
        const dist = Math.hypot(dx, dy);
        const step = SPEED * dt * (s.queue.length > 3 ? 1.8 : 1);
        if (Math.abs(dx) > Math.abs(dy)) s.dir = dx > 0 ? 'right' : 'left';
        else if (dy) s.dir = dy > 0 ? 'down' : 'up';
        if (dist <= step) {
          s.x = n.x; s.y = n.y;
          s.path.shift();
          if (!s.path.length && !s.leaving) s.arrive();
        } else {
          s.x += (dx / dist) * step;
          s.y += (dy / dist) * step;
        }
      }

      if (s.leaving) {
        if (!s.path.length) {
          s.alpha -= dt * 1.5;
          if (s.alpha <= 0) this.drop(s);
        }
        continue;
      }
      if (s.alpha < 1) s.alpha = Math.min(1, s.alpha + dt * 2);

      s.dwell -= dt;
      if (s.dwell <= 0 && s.queue.length) this.process(s, s.queue.shift());
      if (s.dwell <= -4) s.busy = false;

      if (!s.path.length && !s.queue.length && s.data.status === 'idle' &&
          Date.now() - s.lastActive > IDLE_AFTER_MS && !['couch', 'coffee'].includes(s.stationType)) {
        this.goStation(s, Math.random() < 0.75 ? 'couch' : 'coffee');
      }

      if (s.bubble && s.bubble.until && now > s.bubble.until) {
        s.bubble = s.data.status === 'waiting' ? { kind: 'wait', text: `✋ ${s.data.statusText || 'esperando você'}`, until: 0 } : null;
      }
    }

    for (const p of this.particles) {
      p.t += dt;
      if (p.to) { p.tx = p.to.x; p.ty = p.to.y; }
    }
    this.particles = this.particles.filter((p) => p.t < p.dur);
  }
}
