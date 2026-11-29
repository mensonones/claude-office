import { World, T, RW, RH, GAP } from './world.js';
import { buildStatic, drawDynamic, drawCharacter, drawCouchFront, drawEnvelope } from './art.js';
import { Crew } from './crew.js';
import { Panel, STATUS } from './ui.js';
import { View } from './view.js';
import { loadSprites } from './sprites.js';

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const statsEl = document.getElementById('stats');
const connEl = document.getElementById('conn');

const world = new World();
let staticLayer = buildStatic(world);
let dirty = true; // algo mudou e precisa ser desenhado já
const invalidate = () => { dirty = true; };
const cam = { x: 0, y: 0, z: 2 };
let userMoved = false;
let config = { hours: 3, demo: false };
let hoverId = null;

const view = new View();
let pendingFocus = null;

const crew = new Crew(world, view, {
  onLayout: () => {
    invalidate();
    staticLayer = buildStatic(world);
    if (pendingFocus && world.byId.has(pendingFocus)) { focusRoom(pendingFocus); pendingFocus = null; }
    else if (!userMoved) fit();
  },
  onChange: () => { panel?.schedule(); updateStats(); invalidate(); },
});

// ---------- ações que falam com o servidor ----------

async function post(url, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...data } : { ok: false, error: data.error || `Erro ${res.status}` };
  } catch {
    return { ok: false, error: 'Sem conexão com o servidor do mapa.' };
  }
}

function toast(text, kind = 'info', ms = 5000) {
  const t = document.createElement('div');
  t.className = `toast${kind === 'error' ? ' error' : ''}`;
  t.textContent = text;
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

const pendingRuns = new Set(); // tempIds de agentes iniciados por esta aba

const panel = new Panel(document.getElementById('panel'), crew, view, {
  getConfig: () => config,
  onSelect: (id) => { panel.select(id); invalidate(); },
  onFollow: (on) => { if (on) userMoved = true; },
  onFocusRoom: (id) => {
    if (world.byId.has(id)) focusRoom(id);
    else { pendingFocus = id; view.set(id, true); }
  },
  onNewAgent: (roomId) => openNewAgent(roomId),
  onNewRoom: (roomId) => openNewRoom(roomId),
  onRemoveRoom: async (roomId) => {
    const room = crew.rooms.get(roomId);
    if (!room || !confirm(`Remover a worktree "${room.label}" do disco?\n\n${room.path}\n\nO git só remove se não houver alterações pendentes. A branch ${room.branch || ''} continua existindo.`)) return;
    const res = await post('/api/worktrees/remove', { roomId });
    toast(res.ok ? `Worktree "${room.label}" removida.` : res.error, res.ok ? 'info' : 'error', res.ok ? 4000 : 9000);
  },
  onPin: async (path) => {
    const res = await post('/api/rooms', { path });
    if (res.ok) { pendingFocus = res.roomId; toast('Sala adicionada.'); }
    return res;
  },
  onUnpin: (roomId) => post('/api/rooms/unpin', { roomId }),
  onSend: (id, text) => post(`/api/agents/${encodeURIComponent(id)}/message`, { text }),
  onStop: (id) => post(`/api/agents/${encodeURIComponent(id)}/stop`, {}),
  onPermission: (id, requestId, decision, remember) =>
    post(`/api/agents/${encodeURIComponent(id)}/permission`, { requestId, decision, remember }),
});

// Janela "Nova sala (worktree)".
const roomDlg = document.getElementById('new-room');
let roomDlgBase = null;
function openNewRoom(roomId) {
  const room = crew.rooms.get(roomId);
  if (!room) return;
  roomDlgBase = roomId;
  const repoDir = room.path.replace(/[\\/][^\\/]+$/, '');
  document.getElementById('new-room-base').textContent = `a partir de ${room.isWorktree ? `${room.repo} / ${room.label}` : room.label} · ${room.branch || 'HEAD'}`;
  document.getElementById('new-room-where').textContent = `A pasta será criada ao lado do repositório, em ${repoDir}${repoDir.includes('\\') ? '\\' : '/'}${room.repo}-worktrees\\…`;
  document.getElementById('new-room-error').textContent = '';
  roomDlg.showModal();
  const branch = document.getElementById('new-room-branch');
  if (!branch.value) branch.value = 'feat/';
  branch.focus();
}
document.getElementById('new-room-cancel').addEventListener('click', () => roomDlg.close());
document.getElementById('new-room-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submit = document.getElementById('new-room-submit');
  const prompt = document.getElementById('new-room-prompt');
  const branch = document.getElementById('new-room-branch');
  submit.disabled = true;
  submit.textContent = 'Criando…';
  const res = await post('/api/worktrees', {
    roomId: roomDlgBase, branch: branch.value, prompt: prompt.value,
    mode: document.getElementById('new-room-mode').value,
  });
  submit.disabled = false;
  submit.textContent = 'Criar sala';
  if (!res.ok) { document.getElementById('new-room-error').textContent = res.error; return; }
  pendingFocus = res.roomId;
  if (res.tempId) pendingRuns.add(res.tempId);
  toast(res.tempId ? `Sala ${branch.value} criada. Iniciando o agente…` : `Sala ${branch.value} criada.`);
  branch.value = '';
  prompt.value = '';
  roomDlg.close();
});

// Janela "Novo agente".
const dlg = document.getElementById('new-agent');
const dlgForm = document.getElementById('new-agent-form');
let dlgRoom = null;
function openNewAgent(roomId) {
  const room = crew.rooms.get(roomId);
  if (!room) return;
  dlgRoom = roomId;
  document.getElementById('new-agent-room').textContent = room.isWorktree ? `${room.repo} / ${room.label} · ${room.path}` : room.path;
  document.getElementById('new-agent-error').textContent = '';
  dlg.showModal();
  document.getElementById('new-agent-prompt').focus();
}
document.getElementById('new-agent-cancel').addEventListener('click', () => dlg.close());
dlgForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const submit = document.getElementById('new-agent-submit');
  const prompt = document.getElementById('new-agent-prompt');
  submit.disabled = true;
  const res = await post('/api/agents', {
    roomId: dlgRoom,
    prompt: prompt.value,
    name: document.getElementById('new-agent-name').value,
    mode: document.getElementById('new-agent-mode').value,
  });
  submit.disabled = false;
  if (!res.ok) { document.getElementById('new-agent-error').textContent = res.error; return; }
  pendingRuns.add(res.tempId);
  prompt.value = '';
  document.getElementById('new-agent-name').value = '';
  dlg.close();
  toast('Iniciando o agente…');
});

view.onChange(() => { crew.relayout(); panel.render(); });

// ---------- câmera ----------

const legendEl = document.querySelector('.legend');
const PAD = 12;          // folga em pixels de tela
const SIDE = 1;          // corredor visível em volta das salas (tiles)
const TOP = 2.6;         // espaço para as placas acima das salas (tiles)
const MAX_ZOOM = 6;

function viewSize() {
  return { w: stage.clientWidth, h: stage.clientHeight };
}

// Área livre para o mapa: o palco menos as margens e a legenda (que fica por cima, embaixo).
function freeArea() {
  const { w, h } = viewSize();
  const legend = legendEl && legendEl.offsetParent ? legendEl.offsetHeight + 12 : 0;
  return { x: PAD, y: PAD, w: Math.max(50, w - PAD * 2), h: Math.max(50, h - PAD * 2 - legend) };
}

// Caixa (em tiles) que interessa mostrar: as salas com um pouco de corredor, sem o vazio das bordas.
function contentBox(wTiles, hTiles) {
  return { x: GAP - SIDE, y: GAP - TOP, w: wTiles - 2 * GAP + 2 * SIDE, h: hTiles - 2 * GAP + TOP + SIDE };
}

// Quantas colunas de salas deixam o mapa maior na área livre atual.
function bestCols(n) {
  if (n <= 1) return 1;
  const a = freeArea();
  let best = 1, bestScale = 0;
  for (let cols = 1; cols <= n; cols++) {
    const g = World.gridSize(n, cols);
    const b = contentBox(g.w, g.h);
    const scale = Math.min(a.w / (b.w * T), a.h / (b.h * T));
    if (scale > bestScale * 1.001) { best = cols; bestScale = scale; }
  }
  return best;
}
world.colsFor = bestCols;

function frameBox(b, maxZoom = MAX_ZOOM) {
  invalidate();
  const a = freeArea();
  cam.z = Math.max(0.4, Math.min(maxZoom, Math.min(a.w / (b.w * T), a.h / (b.h * T))));
  cam.x = (b.x + b.w / 2) * T - (a.x + a.w / 2) / cam.z;
  cam.y = (b.y + b.h / 2) * T - (a.y + a.h / 2) / cam.z;
}

function fit() {
  if (!world.rooms.length) { frameBox({ x: 0, y: 0, w: world.w, h: world.h }, 2); return; }
  frameBox(contentBox(world.w, world.h));
}

// Enquadra de novo; se o formato da tela pede outro número de colunas, refaz a planta antes.
function refit() {
  userMoved = false;
  panel.follow = false;
  if (world.rooms.length > 1 && bestCols(world.rooms.length) !== world.cols) crew.relayout(true);
  else fit();
}

// Leva a câmera até uma sala.
function focusRoom(id) {
  const r = world.byId.get(id);
  if (!r) return;
  frameBox({ x: r.ox - 0.5, y: r.oy - TOP, w: RW + 1, h: RH + TOP + 0.5 }, MAX_ZOOM);
  userMoved = true;
  panel.follow = false;
}

let relayoutTimer = null;
function resize() {
  invalidate(); // mudar o tamanho do canvas apaga o que estava desenhado
  const dpr = window.devicePixelRatio || 1;
  const { w, h } = viewSize();
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  if (userMoved) return;
  fit();
  clearTimeout(relayoutTimer);
  relayoutTimer = setTimeout(() => {
    if (!userMoved && world.rooms.length > 1 && bestCols(world.rooms.length) !== world.cols) crew.relayout(true);
  }, 150);
}
new ResizeObserver(resize).observe(stage);

const toScreen = (wx, wy) => [(wx - cam.x) * cam.z, (wy - cam.y) * cam.z];

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (drag.moved) {
      cam.x = drag.cx - dx / cam.z;
      cam.y = drag.cy - dy / cam.z;
      userMoved = true;
      canvas.style.cursor = 'grabbing';
    }
  } else {
    hoverId = pick(e);
    canvas.style.cursor = hoverId ? 'pointer' : 'grab';
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && !drag.moved) panel.select(pick(e));
  drag = null;
  canvas.style.cursor = 'grab';
});
canvas.addEventListener('dblclick', () => { refit(); panel.render(); });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const wx = cam.x + mx / cam.z, wy = cam.y + my / cam.z;
  cam.z = Math.max(0.6, Math.min(6, cam.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
  cam.x = wx - mx / cam.z;
  cam.y = wy - my / cam.z;
  userMoved = true;
}, { passive: false });
document.getElementById('fit').addEventListener('click', () => { refit(); panel.render(); });

// Botões que liberam espaço para o mapa (escolha salva no navegador).
function setupToggle(btnId, bodyClass, key) {
  const btn = document.getElementById(btnId);
  const apply = (on) => {
    document.body.classList.toggle(bodyClass, !on);
    btn.setAttribute('aria-pressed', String(on));
  };
  apply(localStorage.getItem(key) !== '0');
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    localStorage.setItem(key, on ? '1' : '0');
    apply(on);
    refit();
  });
}
setupToggle('toggle-panel', 'no-panel', 'claude-office:panel');
setupToggle('toggle-legend', 'no-legend', 'claude-office:legend');

function pick(e) {
  const r = canvas.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = null, bestD = 14 * Math.max(1, cam.z);
  for (const s of crew.sprites.values()) {
    if (s.leaving || s.offstage) continue;
    const [sx, sy] = toScreen((s.x + 0.5) * T, (s.y + 1) * T - 10);
    const d = Math.hypot(sx - mx, sy - my);
    if (d < bestD) { bestD = d; best = s.id; }
  }
  return best;
}

// ---------- desenho ----------

function wrap(text, maxW, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = w;
    while (ctx.measureText(cur).width > maxW && cur.length > 4) {
      let i = cur.length - 1;
      while (i > 1 && ctx.measureText(cur.slice(0, i)).width > maxW) i--;
      lines.push(cur.slice(0, i));
      cur = cur.slice(i);
    }
    if (lines.length >= maxLines) break;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  const total = words.join(' ');
  if (lines.length === maxLines && lines.join(' ').length < total.length) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

const BUBBLE = {
  say: { bg: '#ffffff', fg: '#1f2430', font: '12px ui-sans-serif, system-ui, "Segoe UI", sans-serif' },
  think: { bg: '#efe9ff', fg: '#3d2f73', font: 'italic 12px ui-sans-serif, system-ui, "Segoe UI", sans-serif' },
  tool: { bg: '#1f2430', fg: '#d6e4ff', font: '11px ui-monospace, "Cascadia Code", Consolas, monospace' },
  prompt: { bg: '#fff3d1', fg: '#5a4500', font: '12px ui-sans-serif, system-ui, "Segoe UI", sans-serif' },
  wait: { bg: '#ffd166', fg: '#3a2a00', font: 'bold 12px ui-sans-serif, system-ui, "Segoe UI", sans-serif' },
  error: { bg: '#ffd9d6', fg: '#7a1c14', font: '12px ui-sans-serif, system-ui, "Segoe UI", sans-serif' },
};

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBubble(s, sx, sy, selected) {
  const b = s.bubble;
  const st = BUBBLE[b.kind] || BUBBLE.say;
  ctx.font = st.font;
  const maxLines = selected ? 5 : b.kind === 'tool' ? 1 : 2;
  const maxW = selected ? 260 : 190;
  const lines = wrap(b.text, maxW, maxLines);
  const lh = 15;
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 14;
  const h = lines.length * lh + 9;
  const x = Math.round(sx - w / 2), y = Math.round(sy - h - 10);
  ctx.globalAlpha = selected || !panel.selected ? 1 : 0.8;
  ctx.fillStyle = st.bg;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  roundRect(x, y, w, h, 7);
  ctx.fill();
  ctx.stroke();
  if (b.kind === 'think') {
    for (const [dx, dy, r] of [[-2, 5, 3.5], [-6, 12, 2]]) {
      ctx.beginPath();
      ctx.arc(sx + dx, y + h + dy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(sx - 5, y + h - 0.5);
    ctx.lineTo(sx, y + h + 7);
    ctx.lineTo(sx + 5, y + h - 0.5);
    ctx.fill();
  }
  ctx.fillStyle = st.fg;
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, x + 7, y + 5 + i * lh));
  ctx.globalAlpha = 1;
}

function drawOverlay(t) {
  // placas das salas
  for (const room of world.rooms) {
    const [sx, sy] = toScreen((room.ox + RW / 2) * T, room.oy * T);
    const title = room.isWorktree ? `⎇ ${room.label}` : room.label;
    const sub = room.isWorktree ? room.repo : room.branch || '';
    ctx.font = 'bold 13px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
    const w1 = ctx.measureText(title).width;
    ctx.font = '11px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
    const w2 = sub ? ctx.measureText(sub).width : 0;
    const w = Math.max(w1, w2) + 20;
    const h = sub ? 34 : 22;
    const x = sx - w / 2, y = sy - h - 4;
    ctx.fillStyle = 'rgba(20,22,28,0.88)';
    roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f1f3f7';
    ctx.font = 'bold 13px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
    ctx.fillText(title, sx, y + 4);
    if (sub) {
      ctx.fillStyle = '#9aa1ad';
      ctx.font = '11px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
      ctx.fillText(sub, sx, y + 19);
    }
    ctx.textAlign = 'left';
  }

  const sprites = [...crew.sprites.values()].filter((s) => !s.offstage);
  // linha entre subagente e quem o chamou (para o selecionado)
  const sel = panel.selected && crew.sprites.get(panel.selected);
  if (sel) {
    const partner = sel.kind === 'sub' ? crew.sprites.get(sel.data.parentId) : null;
    const kids = sprites.filter((o) => o.data.parentId === sel.id && !o.leaving);
    ctx.strokeStyle = 'rgba(255,209,102,0.8)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    for (const o of [partner, ...kids].filter(Boolean)) {
      const [ax, ay] = toScreen((sel.x + 0.5) * T, (sel.y + 1) * T - 8);
      const [bx, by] = toScreen((o.x + 0.5) * T, (o.y + 1) * T - 8);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // nomes, ícones de estado e balões
  const order = sprites.sort((a, b) => (a.id === panel.selected) - (b.id === panel.selected) || a.y - b.y);
  for (const s of order) {
    if (s.alpha <= 0.05) continue;
    const selected = s.id === panel.selected;
    const [hx, hy] = toScreen((s.x + 0.5) * T, (s.y + 1) * T - 20);
    const [fx, fy] = toScreen((s.x + 0.5) * T, (s.y + 1) * T);
    const st = s.data.status;

    if (selected) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(fx, fy - 2 * cam.z, 8 * cam.z, 3.5 * cam.z, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (selected || s.id === hoverId || cam.z >= 2.2) {
      ctx.font = `${selected ? 'bold ' : ''}11px ui-sans-serif, system-ui, "Segoe UI", sans-serif`;
      const label = s.data.name.length > 26 ? `${s.data.name.slice(0, 25)}…` : s.data.name;
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(20,22,28,0.8)';
      roundRect(fx - w / 2, fy + 3, w, 16, 4);
      ctx.fill();
      ctx.fillStyle = '#e7e9ee';
      ctx.textBaseline = 'top';
      ctx.fillText(label, fx - w / 2 + 5, fy + 5);
    }

    if (st === 'waiting') {
      const bounce = Math.sin(t * 6) * 3;
      ctx.font = 'bold 18px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#3a2a00';
      ctx.lineWidth = 3;
      ctx.strokeText('!', hx - 3, hy - 22 + bounce);
      ctx.fillText('!', hx - 3, hy - 22 + bounce);
    } else if (st === 'idle' && Date.now() - (s.data.lastTs || 0) > 60_000 && !s.bubble) {
      ctx.font = 'bold 12px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(200,210,230,0.9)';
      const k = (t * 0.8) % 1;
      ctx.fillText('z', hx + 6 + k * 6, hy - 6 - k * 14);
      ctx.fillText('z', hx + 2 + ((k + 0.5) % 1) * 6, hy - 6 - ((k + 0.5) % 1) * 14);
    } else if (st === 'thinking' && !s.bubble) {
      ctx.fillStyle = '#c4b5fd';
      for (let i = 0; i < 3; i++) {
        const on = Math.floor(t * 3) % 3 >= i;
        ctx.globalAlpha = on ? 1 : 0.3;
        ctx.beginPath(); ctx.arc(hx - 6 + i * 6, hy - 8, 2.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (s.bubble) drawBubble(s, hx, hy, selected);
  }

  if (!world.rooms.length) {
    const { w, h } = viewSize();
    ctx.fillStyle = '#9aa1ad';
    ctx.font = '15px ui-sans-serif, system-ui, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(crew.rooms.size
      ? 'Todas as salas estão ocultas. Escolha quais mostrar em "Salas", no painel.'
      : `Nenhuma sessão do Claude Code nas últimas ${config.hours}h.`, w / 2, h / 2);
    ctx.textAlign = 'left';
  }
}

// Quando nada se mexe, desenha só 8 vezes por segundo (o bastante para os LEDs e o "z z"),
// em vez de 60. Qualquer evento, movimento de câmera ou agente ativo volta para 60.
const CALM_INTERVAL_MS = 125;
let lastDraw = 0;
for (const ev of ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'dblclick']) {
  canvas.addEventListener(ev, invalidate, { passive: true });
}

function lively() {
  if (dirty || panel.follow || crew.particles.length) return true;
  for (const s of crew.sprites.values()) {
    if (s.offstage) continue;
    if (s.path.length || s.alpha < 1 || s.leaving || s.queue.length || s.bubble || s.busy) return true;
    const st = s.data.status;
    if (st === 'working' || st === 'thinking' || st === 'waiting') return true;
  }
  return false;
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const t = now / 1000;
  crew.update(dt);
  if (!lively() && now - lastDraw < CALM_INTERVAL_MS) {
    requestAnimationFrame(frame);
    return;
  }
  dirty = false;
  lastDraw = now;

  if (panel.follow && panel.selected) {
    const s = crew.sprites.get(panel.selected);
    if (s) {
      const { w, h } = viewSize();
      const tx = (s.x + 0.5) * T - w / 2 / cam.z, ty = (s.y + 0.5) * T - h / 2 / cam.z;
      cam.x += (tx - cam.x) * Math.min(1, dt * 4);
      cam.y += (ty - cam.y) * Math.min(1, dt * 4);
    }
  }

  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0f1116';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, -cam.x * cam.z * dpr, -cam.y * cam.z * dpr);
  ctx.imageSmoothingEnabled = false;
  if (world.rooms.length) ctx.drawImage(staticLayer, 0, 0);
  const onstage = [...crew.sprites.values()].filter((s) => !s.offstage);
  const busy = new Set(onstage.filter((s) => !s.leaving).map((s) => s.data.roomId));
  drawDynamic(ctx, world, t, busy);
  const sprites = onstage.sort((a, b) => a.y - b.y);
  for (const s of sprites) drawCharacter(ctx, s, t);
  for (const room of world.rooms) drawCouchFront(ctx, room);
  for (const p of crew.particles) drawEnvelope(ctx, p);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawOverlay(t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- dados ao vivo ----------

function updateStats() {
  const list = [...crew.sprites.values()].filter((s) => !s.leaving);
  const count = (st) => list.filter((s) => s.data.status === st).length;
  const parts = [
    `${list.length} agente${list.length === 1 ? '' : 's'}`,
    `${crew.rooms.size} sala${crew.rooms.size === 1 ? '' : 's'}`,
  ];
  const working = count('working') + count('thinking');
  if (working) parts.push(`${working} trabalhando`);
  if (count('waiting')) parts.push(`${count('waiting')} esperando você`);
  statsEl.textContent = parts.join(' · ');
  statsEl.classList.toggle('alert', count('waiting') > 0);
}

// Aviso quando um agente do mapa pede permissão e você está olhando outro.
const seenPermissions = new Set();
function notifyPermission(agent) {
  const req = agent.permission;
  if (!req || seenPermissions.has(req.requestId)) return;
  seenPermissions.add(req.requestId);
  if (panel.selected !== agent.id) toast(`✋ ${agent.name} quer usar ${req.tool}. Clique no agente para responder.`, 'info', 8000);
}

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => { connEl.textContent = config.demo ? 'ao vivo · demonstração' : 'ao vivo'; connEl.className = 'conn on'; };
  es.onerror = () => { connEl.textContent = 'reconectando…'; connEl.className = 'conn off'; };
  es.onmessage = (e) => {
    invalidate();
    const ev = JSON.parse(e.data);
    switch (ev.t) {
      case 'snapshot':
        config = ev.config || config;
        connEl.textContent = config.demo ? 'ao vivo · demonstração' : 'ao vivo';
        document.getElementById('window').textContent = `sessões das últimas ${config.hours}h`;
        crew.reset(ev);
        break;
      case 'room': crew.room(ev.room); break;
      case 'room-remove': crew.roomRemove(ev.id); break;
      case 'agent':
        crew.agent(ev.agent, ev.log);
        notifyPermission(ev.agent);
        break;
      case 'agent-remove': crew.remove(ev.id); break;
      case 'act': crew.act(ev.agentId, ev.act, ev.status); break;
      case 'status': crew.status(ev.agentId, ev.status, ev.text); break;
      case 'typing': crew.typing(ev.agentId, ev.kind, ev.text, ev.done); break;
      case 'run-started':
        // Agente iniciado nesta aba: seleciona para você já poder conversar com ele.
        if (pendingRuns.delete(ev.tempId)) panel.select(ev.agentId);
        break;
      case 'run-error':
        if (pendingRuns.delete(ev.tempId) || (ev.agentId && ev.agentId === panel.selected)) toast(ev.message, 'error', 9000);
        break;
      default: break;
    }
  };
}
// Carrega os sprites antes de conectar, para os personagens já nascerem com o visual certo.
loadSprites().finally(() => {
  staticLayer = buildStatic(world);
  connect();
});
resize();
panel.render();
updateStats();
window.__office = { crew, world, cam, STATUS };
