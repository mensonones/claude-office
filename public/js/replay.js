import { lightAt } from './ambience.js';
import { World, T, RW } from './world.js';
import { buildStatic, drawCharacter, drawCouchFront, drawDynamic } from './art.js';

const HISTORY_MS = 8 * 60 * 60 * 1000;
const STEP_MS = 5000;
const MAX_FRAMES = Math.ceil(HISTORY_MS / STEP_MS) + 1;
const timeLabel = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
const activity = {
  desk: 'mesa', shelf: 'estante', terminal: 'terminal', web: 'internet',
  meet: 'reunião', couch: 'sofá', coffee: 'café', board: 'quadro',
};

export function setupReplay(world, crew) {
  const dialog = document.getElementById('office-replay');
  const toggle = document.getElementById('replay-open');
  const play = document.getElementById('replay-play');
  const cursor = document.getElementById('replay-cursor');
  const speed = document.getElementById('replay-speed');
  const status = document.getElementById('replay-status');
  const agents = document.getElementById('replay-agents');
  const canvas = document.getElementById('replay-canvas');
  const ctx = canvas.getContext('2d');
  const replayWorld = new World();
  const history = [];
  let floor;
  let shownFloor;
  let layer;
  let frames = [];
  let position = 0;
  let timer = null;
  let tickAt = 0;
  let rendered = -1;

  function capture() {
    if (!world.rooms.length && !history.length) return;
    const layoutKey = JSON.stringify([world.cols, world.rooms.map(({ id, repo, label, mainRoot, isWorktree }) => [id, repo, label, mainRoot, isWorktree])]);
    if (floor?.key !== layoutKey) floor = { key: layoutKey, cols: world.cols, rooms: world.rooms.map((room) => ({ ...room })) };
    const sprites = [];
    for (const sprite of crew.sprites.values()) {
      if (sprite.offstage || sprite.leaving) continue;
      const { x, y, look, kind, dir, pose, stationType, busy, parentColor } = sprite;
      sprites.push({
        x, y, look, kind, dir, pose, stationType, busy, parentColor, alpha: 1,
        path: sprite.path.length ? [true] : [],
        name: sprite.data.name, roomId: sprite.data.roomId, status: sprite.data.status,
      });
    }
    const now = Date.now();
    history.push({ ts: now, floor, sprites });
    while (history.length > MAX_FRAMES || history[0].ts < now - HISTORY_MS) history.shift();
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    rendered = -1;
    if (dialog.open) render();
  }

  function render() {
    if (!frames.length) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const timestamp = frames[0].ts + position;
    let index = Number(cursor.value);
    if (timer) {
      while (index + 1 < frames.length && frames[index + 1].ts <= timestamp) index++;
      cursor.value = index;
    }
    const sample = frames[index];
    status.textContent = timeLabel.format(timer ? timestamp : sample.ts);
    if (rendered === index) return;
    rendered = index;
    if (shownFloor !== sample.floor) {
      shownFloor = sample.floor;
      replayWorld.colsFor = () => shownFloor.cols;
      replayWorld.setRooms(shownFloor.rooms);
      layer = buildStatic(replayWorld);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / layer.width, canvas.height / layer.height);
    ctx.setTransform(scale, 0, 0, scale, (canvas.width - layer.width * scale) / 2, (canvas.height - layer.height * scale) / 2);
    ctx.imageSmoothingEnabled = false;
    if (replayWorld.rooms.length) ctx.drawImage(layer, 0, 0);
    const t = sample.ts / 1000;
    drawDynamic(ctx, replayWorld, t, new Set(sample.sprites.map((sprite) => sprite.roomId)));
    for (const sprite of [...sample.sprites].sort((a, b) => a.y - b.y)) drawCharacter(ctx, sprite, t);
    for (const room of replayWorld.rooms) drawCouchFront(ctx, room);
    const light = lightAt(new Date(sample.ts));
    if (replayWorld.rooms.length) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = light.strength;
      ctx.fillStyle = light.tint;
      ctx.fillRect(0, 0, layer.width, layer.height);
      ctx.restore();
    }
    const theme = getComputedStyle(dialog);
    ctx.font = `800 13px ${theme.getPropertyValue('--font-body').trim()}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const room of replayWorld.rooms) {
      const center = (room.ox + RW / 2) * T;
      const top = room.oy * T - 12;
      const width = Math.min(RW * T, ctx.measureText(room.label).width + 12);
      ctx.fillStyle = theme.getPropertyValue('--color-paper-2').trim();
      ctx.fillRect(center - width / 2, top - 8, width, 16);
      ctx.fillStyle = theme.getPropertyValue('--color-ink').trim();
      ctx.fillText(room.label, center, top, width - 8);
    }
    const items = sample.sprites.map((sprite) => {
      const row = document.createElement('li');
      const room = replayWorld.byId.get(sprite.roomId)?.label;
      const place = activity[sprite.stationType];
      const detail = sprite.status === 'waiting' ? 'esperando você' : place;
      row.textContent = [sprite.name, room, detail].filter(Boolean).join(' / ');
      return row;
    });
    agents.replaceChildren(...items);
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    play.textContent = 'Reproduzir';
  }

  toggle.addEventListener('click', () => {
    if (!history.length) capture();
    frames = [...history];
    position = 0;
    cursor.value = 0;
    cursor.max = Math.max(0, frames.length - 1);
    cursor.disabled = play.disabled = frames.length < 2;
    status.textContent = 'A linha do tempo será preenchida conforme houver atividade nesta aba.';
    agents.replaceChildren();
    dialog.showModal();
    resize();
  });
  cursor.addEventListener('input', () => {
    stop();
    position = frames[Number(cursor.value)].ts - frames[0].ts;
    render();
  });
  play.addEventListener('click', () => {
    if (timer) { stop(); return; }
    const end = frames.at(-1).ts - frames[0].ts;
    if (position >= end) { position = 0; cursor.value = 0; }
    tickAt = performance.now();
    play.textContent = 'Pausar';
    timer = setInterval(() => {
      const now = performance.now();
      position = Math.min(end, position + (now - tickAt) * Number(speed.value));
      tickAt = now;
      render();
      if (position >= end) stop();
    }, 125);
  });
  dialog.addEventListener('close', () => { stop(); frames = []; });
  new ResizeObserver(resize).observe(canvas);
  setInterval(capture, STEP_MS);
  return { capture };
}
