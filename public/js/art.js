// Pixel art desenhada em código (sem imagens externas).
import { T, RW, RH, DOOR_X, STATIONS } from './world.js';
import { sprites, tile, drawPerson, PEOPLE } from './sprites.js';
import { stackImage, stackInfo, isLight } from './stack.js';
import { isSecurityAgent } from './roles.js';

const R = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const rnd = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ROOM_THEMES = [
  { wood: ['#c49a6c', '#b2885b'], carpet: ['#d6c191', '#c9b384'], wall: ['#625849', '#83725a', '#443d36'] },
  { wood: ['#bdab99', '#a99685'], carpet: ['#9fb4cc', '#93a8c0'], wall: ['#49586d', '#677d96', '#354358'] },
  { wood: ['#b2b49a', '#9da387'], carpet: ['#a9c59f', '#9cb992'], wall: ['#4f6256', '#718776', '#38493f'] },
  { wood: ['#bc9ba0', '#a9878d'], carpet: ['#c9a9c6', '#bd9cba'], wall: ['#635368', '#826d89', '#483d50'] },
  { wood: ['#adc0b6', '#99aea4'], carpet: ['#9fc7c2', '#92bbb6'], wall: ['#415e61', '#648386', '#30484b'] },
  { wood: ['#c39783', '#af836f'], carpet: ['#cfa39a', '#c2968d'], wall: ['#6d5049', '#8a6b60', '#503b36'] },
];

function themeFor(room) {
  const repo = room.mainRoot || room.repo || room.id;
  const theme = ROOM_THEMES[hash(repo) % ROOM_THEMES.length];
  const kind = room.isWorktree ? 'carpet' : 'wood';
  return { kind, c: theme[kind], wall: theme.wall };
}

// ---------- camada estática (pré-renderizada) ----------

export function buildStatic(world) {
  const c = document.createElement('canvas');
  c.width = world.w * T;
  c.height = world.h * T;
  const g = c.getContext('2d');
  for (let y = 0; y < world.h; y++) {
    for (let x = 0; x < world.w; x++) {
      if (sprites.ready) {
        // piso de concreto liso do RPG Urban Pack (centro do conjunto 3×3)
        tile(g, 'urban', 9, 1, x * T, y * T);
        continue;
      }
      R(g, x * T, y * T, T, T, (x + y) & 1 ? '#a4a9b1' : '#9ea3ab');
      R(g, x * T, y * T, T, 1, '#8f949c');
      R(g, x * T, y * T, 1, T, '#8f949c');
    }
  }
  drawElevator(g, T, 0);
  for (const room of world.rooms) drawRoom(g, room);
  return c;
}

function drawElevator(g, x, y) {
  if (sprites.ready) {
    // porta dupla branca como elevador e a caixa de correio ao lado (RPG Urban Pack)
    R(g, x - 2, y, 2 * T + 4, T, '#4b505e');
    tile(g, 'urban', 15, 10, x, y);
    tile(g, 'urban', 15, 10, x + T, y);
    tile(g, 'urban', 8, 11, x + 2 * T, y);
    return;
  }
  R(g, x - 2, y, 2 * T + 4, T, '#4b505e');
  R(g, x, y + 2, 2 * T, T - 2, '#c7ccd4');
  R(g, x + T - 1, y + 2, 2, T - 2, '#8e949e');
  R(g, x + 2 * T + 2, y + 5, 2, 3, '#ffd166');
}

function floorTile(g, x, y, th, tx, ty) {
  const [a, b] = th.c;
  R(g, x, y, T, T, a);
  if (th.kind === 'wood') {
    for (let i = 0; i < 4; i++) R(g, x, y + i * 4 + 3, T, 1, b);
    const off = ((tx * 7 + ty * 3) % 4) * 4;
    R(g, x + off, y, 1, 3, b);
    R(g, x + ((off + 8) % 16), y + 8, 1, 3, b);
  } else {
    const r = rnd(tx * 131 + ty * 977);
    for (let i = 0; i < 5; i++) R(g, x + Math.floor(r() * 15), y + Math.floor(r() * 15), 1, 1, b);
  }
}

function drawRoom(g, room) {
  const X = room.ox * T, Y = room.oy * T;
  const th = themeFor(room);
  for (let y = 1; y < RH - 1; y++) for (let x = 1; x < RW - 1; x++) floorTile(g, X + x * T, Y + y * T, th, x, y);
  for (const dx of DOOR_X) floorTile(g, X + dx * T, Y + (RH - 1) * T, th, dx, RH - 1);

  const [wall, trim, shadow] = th.wall;
  // paredes
  for (let x = 0; x < RW; x++) {
    R(g, X + x * T, Y, T, T, wall);
    R(g, X + x * T, Y, T, 3, trim);
    R(g, X + x * T, Y + T - 3, T, 3, shadow);
  }
  for (let y = 1; y < RH; y++) {
    R(g, X, Y + y * T, T, T, shadow);
    R(g, X + T - 2, Y + y * T, 2, T, trim);
    R(g, X + (RW - 1) * T, Y + y * T, T, T, shadow);
    R(g, X + (RW - 1) * T, Y + y * T, 2, T, trim);
  }
  for (let x = 1; x < RW - 1; x++) {
    if (DOOR_X.includes(x)) continue;
    R(g, X + x * T, Y + (RH - 1) * T, T, T, shadow);
    R(g, X + x * T, Y + (RH - 1) * T, T, 2, trim);
  }
  // tapete da porta
  R(g, X + DOOR_X[0] * T + 2, Y + (RH - 1) * T + 4, 2 * T - 4, T - 8, '#7a5c3e');
  R(g, X + DOOR_X[0] * T + 4, Y + (RH - 1) * T + 6, 2 * T - 8, T - 12, '#8d6b49');

  const seed = rnd(hash(room.id));
  drawShelf(g, X + T, Y + T, seed);
  drawBoard(g, X + 6 * T, Y, seed);
  drawWindow(g, X + 10 * T, Y);
  drawRack(g, X + 15 * T, Y + T);
  for (const dx of [3, 7, 11]) drawDesk(g, X + dx * T, Y + 5 * T);
  for (const [sx, sy] of STATIONS.desk) drawChair(g, X + sx * T, Y + sy * T);
  drawTable(g, X + 11 * T, Y + 8 * T);
  if (sprites.ready) {
    // cadeiras da reunião, viradas para a mesa
    for (const [sx, sy, dir] of STATIONS.meet) {
      const [tx, ty] = dir === 'right' ? [2, 2] : dir === 'left' ? [3, 2] : [1, 2];
      tile(g, 'indoor', tx, ty, X + sx * T, Y + sy * T);
    }
    // quadro na parede, entre o quadro branco e a janela (vira pôster da stack quando há uma)
    if (!drawStackPoster(g, room, X + 9 * T + 2, Y + 2)) {
      tile(g, 'indoor', [19, 20, 21][hash(room.id) % 3], 12, X + 9 * T + 2, Y + 2, { w: 12, h: 12 });
    }
  } else {
    drawStackPoster(g, room, X + 9 * T + 2, Y + 2);
  }
  drawRug(g, X + 2 * T, Y + 7 * T, room);
  drawCouchSeat(g, X + T, Y + 7 * T, room);
  drawCoffee(g, X + 5 * T, Y + 10 * T);
  drawPlant(g, X + T, Y + 5 * T);
  drawPlant(g, X + 16 * T, Y + 10 * T);
  drawPlant(g, X + T, Y + 10 * T);
}

// Pôster 12×12 com o logo da tecnologia principal da sala, na cor da marca.
// Devolve false enquanto o logo não carregou (fica o quadro comum até lá).
function drawStackPoster(g, room, x, y) {
  const slug = room.stack?.[0];
  if (!slug) return false;
  const { hex } = stackInfo(slug);
  const img = stackImage(slug, hex);
  if (!img) return false;
  const dark = isLight(hex);
  R(g, x, y, 12, 12, '#6b4226');                       // moldura
  R(g, x + 1, y + 1, 10, 10, dark ? '#1d2230' : '#f4f1e8'); // fundo
  g.drawImage(img, x + 2, y + 2, 8, 8);
  return true;
}

function drawShelf(g, x, y, r) {
  R(g, x, y - 10, 4 * T, T + 10, '#6b4226');
  R(g, x + 2, y - 8, 4 * T - 4, T + 6, '#4a2c17');
  const books = ['#e07a5f', '#3d85c6', '#81b29a', '#f2cc8f', '#9b5de5', '#ef476f', '#ffd166', '#06d6a0', '#e9ecef'];
  for (const row of [y - 8, y - 1, y + 6]) {
    let bx = x + 3;
    while (bx < x + 4 * T - 5) {
      const w = 2 + Math.floor(r() * 2), h = 4 + Math.floor(r() * 3);
      R(g, bx, row + (6 - h), w, h, books[Math.floor(r() * books.length)]);
      bx += w + (r() < 0.15 ? 2 : 0);
    }
    R(g, x + 2, row + 6, 4 * T - 4, 1, '#6b4226');
  }
}

function drawBoard(g, x, y, r) {
  R(g, x + 2, y + 2, 3 * T - 4, T - 2, '#aeb4bf');
  R(g, x + 3, y + 3, 3 * T - 6, T - 5, '#f6f6f1');
  const cols = ['#3d85c6', '#e63946', '#2a9d8f'];
  for (let i = 0; i < 4; i++) R(g, x + 6, y + 5 + i * 2, 8 + Math.floor(r() * 20), 1, cols[i % 3]);
  R(g, x + 34, y + 5, 6, 6, '#ffd166');
  R(g, x + 6, y + T - 1, 3 * T - 12, 1, '#7c828e');
}

function drawWindow(g, x, y) {
  if (sprites.ready) {
    // vitrine de 4 tiles na parede de cima (RPG Urban Pack): ponta, meio, meio, ponta
    [8, 9, 9, 10].forEach((tx, i) => tile(g, 'urban', tx, 13, x + i * T, y));
    return;
  }
  R(g, x + 2, y + 1, 4 * T - 4, T - 2, '#e6e1d3');
  R(g, x + 4, y + 3, 4 * T - 8, T - 6, '#8ecae6');
  R(g, x + 4, y + 3, 4 * T - 8, 3, '#bde0fe');
  R(g, x + 12, y + 6, 8, 3, '#ffffff');
  R(g, x + 14, y + 5, 4, 1, '#ffffff');
  R(g, x + 2 * T - 1, y + 3, 2, T - 6, '#e6e1d3');
}

function drawRack(g, x, y) {
  R(g, x + 1, y - 6, 2 * T - 2, 2 * T + 4, '#262a34');
  for (let i = 0; i < 5; i++) R(g, x + 3, y - 4 + i * 6, 2 * T - 6, 4, '#363b48');
}

function drawDesk(g, x, y) {
  if (sprites.ready) {
    tile(g, 'indoor', 0, 1, x, y);
    tile(g, 'indoor', 2, 1, x + T, y);
  } else {
    R(g, x, y + 2, 2 * T, T - 3, '#8b5a33');
    R(g, x, y + 2, 2 * T, 2, '#a96d3f');
    R(g, x + 1, y + T - 1, 2, 3, '#5e3b20');
    R(g, x + 2 * T - 3, y + T - 1, 2, 3, '#5e3b20');
  }
  for (const i of [0, 1]) {
    R(g, x + i * T + 2, y - 7, 12, 9, '#22252c');
    R(g, x + i * T + 7, y + 2, 2, 2, '#22252c');
    drawKeyboard(g, x + i * T + 3, y + 7);
  }
}

function drawChair(g, x, y) {
  if (sprites.ready) { tile(g, 'indoor', 1, 2, x, y); return; }
  R(g, x + 3, y + 3, 10, 9, '#3a3f4b');
  R(g, x + 4, y + 4, 8, 6, '#4a5060');
}

function drawTable(g, x, y) {
  if (sprites.ready) {
    const cols = [0, 1, 1, 2];
    cols.forEach((tx, i) => {
      tile(g, 'indoor', tx, 0, x + i * T, y);
      tile(g, 'indoor', tx, 1, x + i * T, y + T);
    });
  } else {
    R(g, x + 1, y + 2, 4 * T - 2, 2 * T - 5, '#9c6b3f');
    R(g, x + 1, y + 2, 4 * T - 2, 2, '#b88150');
    R(g, x + 1, y + 2 * T - 3, 4 * T - 2, 2, '#6f4a2a');
  }
  drawPaper(g, x + 9, y + 6);
  drawPaper(g, x + 33, y + 10);
  drawMug(g, x + 50, y + 6);
}

// Teclado escuro com fileiras de teclas, e um mouse ao lado.
function drawKeyboard(g, x, y) {
  R(g, x, y, 9, 4, '#2f333d');
  for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++) R(g, x + 1 + k * 2 + r, y + 1 + r, 1, 1, '#8b93a3');
  R(g, x + 10, y + 1, 2, 3, '#2f333d');
  R(g, x + 10, y + 1, 2, 1, '#5c6370');
}

// Folha com linhas de texto.
function drawPaper(g, x, y) {
  R(g, x + 1, y + 1, 9, 8, 'rgba(0,0,0,0.18)');
  R(g, x, y, 9, 8, '#f4f1e8');
  for (let i = 0; i < 3; i++) R(g, x + 2, y + 2 + i * 2, i === 2 ? 3 : 5, 1, '#9aa1ad');
}

function drawMug(g, x, y) {
  R(g, x, y, 4, 4, '#e07a5f');
  R(g, x + 4, y + 1, 1, 2, '#e07a5f');
  R(g, x + 1, y, 2, 1, '#5a3825');
}

// Sofá encostado na parede esquerda, de frente para a sala (3 lugares na vertical).
function drawCouchSeat(g, x, y, room) {
  if (sprites.ready) {
    // sofá de 3 lugares na vertical, encosto à esquerda (Roguelike Indoors): laranja ou verde
    const top = hash(room?.id || '') & 1 ? 15 : 11;
    for (let i = 0; i < 3; i++) tile(g, 'indoor', 25, top + i, x, y + i * T);
    return;
  }
  R(g, x, y - 2, 5, 3 * T + 2, '#8a3731');
  R(g, x + 5, y, 10, 3 * T, '#b5524a');
  R(g, x + 6, y + 1, 8, 3 * T - 2, '#c9655c');
  for (const i of [1, 2]) R(g, x + 5, y + i * T, 10, 1, '#9b3f38');
  R(g, x, y - 4, 15, 4, '#8a3731');
}

function drawRug(g, x, y, room) {
  if (sprites.ready) {
    // tapete estampado de 3 tiles na frente do sofá (Roguelike Indoors), um por sala
    const row = 14 + (hash(`${room?.id || ''}:rug`) % 4);
    for (let i = 0; i < 3; i++) tile(g, 'indoor', 16 + i, row, x + i * T, y + T);
    return;
  }
  R(g, x + 2, y + 2, 2 * T - 4, 3 * T - 4, '#6d597a');
  R(g, x + 4, y + 4, 2 * T - 8, 3 * T - 8, '#7f6a8c');
}

// Braço de baixo do sofá, desenhado por cima de quem está sentado.
export function drawCouchFront(g, room) {
  if (sprites.ready) return; // o sprite do sofá já tem o braço; quem senta fica por cima
  const x = (room.ox + 1) * T, y = (room.oy + 10) * T;
  R(g, x, y - 3, 15, 4, '#8a3731');
  R(g, x, y - 3, 15, 1, '#a3463f');
}

function drawCoffee(g, x, y) {
  if (sprites.ready) { tile(g, 'urban', 12, 10, x, y); return; } // máquina de bebidas (RPG Urban Pack)
  R(g, x + 3, y - 5, 10, 18, '#5c6370');
  R(g, x + 4, y - 4, 8, 5, '#2d3139');
  R(g, x + 10, y - 3, 1, 1, '#e63946');
  // xícara com café e alça
  R(g, x + 6, y + 8, 4, 3, '#f1f1f1');
  R(g, x + 7, y + 8, 2, 1, '#5a3825');
  R(g, x + 10, y + 9, 1, 1, '#f1f1f1');
}

function drawPlant(g, x, y) {
  if (sprites.ready) { tile(g, 'indoor', 16 + ((x / T + y / T) & 1), 0, x, y); return; }
  R(g, x + 4, y + 9, 8, 6, '#b5651d');
  R(g, x + 4, y + 9, 8, 1, '#c97a2f');
  const leaves = '#3a8f4a', light = '#55b065';
  R(g, x + 3, y + 2, 10, 7, leaves);
  R(g, x + 5, y - 2, 6, 5, leaves);
  R(g, x + 5, y + 3, 2, 2, light);
  R(g, x + 9, y, 2, 2, light);
}

// ---------- elementos animados ----------

// Radinho em cima da estante de cada sala. Tocando: LED aceso e notas subindo
// (paradas quando o sistema pede movimento reduzido). Desligado: só o rádio.
function drawRadio(g, X, Y, t, radio) {
  const rx = X + 4 * T - 15, ry = Y + T - 17;
  const playing = radio?.playing;
  R(g, rx + 9, ry - 4, 1, 4, '#8d93a0');           // antena
  R(g, rx, ry, 12, 7, '#3b3f4a');                  // corpo
  R(g, rx, ry, 12, 1, '#565b68');
  R(g, rx + 1, ry + 2, 4, 4, '#1f2229');           // alto-falante
  R(g, rx + 2, ry + 3, 2, 2, playing ? '#8d93a0' : '#3b3f4a');
  R(g, rx + 7, ry + 2, 4, 1, '#c9ced6');           // dial
  R(g, rx + 9, ry + 4, 2, 2, playing ? '#7ee787' : '#24412c'); // LED
  if (!playing) return;
  const notes = radio.still ? [0.35] : [0, 1 / 3, 2 / 3];
  notes.forEach((offset, i) => {
    const k = radio.still ? offset : (t * 0.55 + offset) % 1;
    const nx = Math.round(rx + 3 + i * 4 + Math.sin(k * 6.3 + i) * 2);
    const ny = Math.round(ry - 3 - k * 16);
    g.save();
    g.globalAlpha = radio.still ? 1 : Math.min(1, (1 - k) * 1.6);
    const c = i % 2 ? '#9fb7ff' : '#ffd166';
    R(g, nx, ny + 3, 2, 2, c);                     // cabeça
    R(g, nx + 1, ny, 1, 4, c);                     // haste
    R(g, nx + 2, ny, 1, 1, c);                     // bandeira
    g.restore();
  });
}

export function drawDynamic(g, world, t, roomsBusy, radio = null) {
  for (const room of world.rooms) {
    const X = room.ox * T, Y = room.oy * T;
    drawRadio(g, X, Y, t, radio);
    // monitores: ligados quando alguém está sentado na frente
    for (const [sx, sy] of STATIONS.desk) {
      const who = world.occupant(room.id, sx, sy);
      const mx = X + sx * T + 3, my = Y + (sy - 1) * T - 6;
      if (!who) { R(g, mx, my, 10, 7, '#1a1e26'); continue; }
      R(g, mx, my, 10, 7, '#0d2b3a');
      const scroll = Math.floor(t * 4 + hash(who) % 7);
      for (let i = 0; i < 3; i++) {
        const w = 2 + ((scroll + i * 3) * 5) % 7;
        R(g, mx + 1 + (i === 1 ? 2 : 0), my + 1 + i * 2, w, 1, i === 1 ? '#7ee787' : '#79c0ff');
      }
    }
    // LEDs do rack
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 3; j++) {
        const on = (Math.floor(t * 3 + i * 1.7 + j * 2.3 + room.ox) % 3) !== 0;
        R(g, X + 15 * T + 5 + j * 4, Y + T - 3 + i * 6, 2, 2, on ? (j === 2 ? '#ffb703' : '#52d273') : '#24412c');
      }
    }
    // luz apagada em sala vazia
    if (!roomsBusy.has(room.id)) {
      g.fillStyle = 'rgba(12,16,32,0.38)';
      g.fillRect(X + T, Y + T, (RW - 2) * T, (RH - 2) * T);
    }
  }
}

// ---------- personagens ----------

const SHIRTS = ['#e07a5f', '#3d85c6', '#81b29a', '#e9c46a', '#9b5de5', '#00b4d8', '#ef476f', '#2a9d8f', '#f4a261'];
const HAIRS = ['#2b2118', '#5a3825', '#d4a373', '#1d1d1d', '#8d5524', '#b9b9b9', '#a0522d', '#e9d8a6'];
const SKINS = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#d9a066'];

// Cor característica de cada pessoa do RPG Urban Pack (usada no painel e na antena).
const PERSON_COLORS = ['#3f9e58', '#d0463c', '#8a8fd6', '#f0a030', '#e58f7a', '#7a5a44'];

export function lookFor(id) {
  const h = hash(id);
  const person = (h >>> 3) % PEOPLE;
  return {
    person,
    accessory: (h >>> 16) % 4,
    accent: SHIRTS[(h >>> 20) % SHIRTS.length],
    shirt: sprites.ready ? PERSON_COLORS[person] : SHIRTS[h % SHIRTS.length],
    hair: HAIRS[(h >>> 5) % HAIRS.length],
    skin: SKINS[(h >>> 9) % SKINS.length],
    pants: ['#2f3e5c', '#3b3b3b', '#4a3f35'][(h >>> 13) % 3],
  };
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

// (cx, by) = centro horizontal e base (pés) em pixels de mundo.
// ---- vigia: o agente de segurança ----

const GUARD = { cap: '#1d2a4d', brim: '#111a33', badge: '#f2c94c', shield: '#f2c94c', shieldIn: '#3b6fd8' };
const FACING = { down: Math.PI / 2, up: -Math.PI / 2, left: Math.PI, right: 0 };

// Lanterna que varre a sala enquanto o vigia trabalha (parada com movimento reduzido).
function drawFlashlight(g, s, cx, by, t, still) {
  const sway = still ? 0 : Math.sin(t * 1.6 + (s.id?.length || 0)) * 0.4;
  const a = (FACING[s.dir] ?? FACING.down) + sway;
  const ox = cx + Math.cos(a) * 3;
  const oy = by - 7 + Math.sin(a) * 2;
  const len = 30;
  const spread = 0.42;
  const grad = g.createRadialGradient(ox, oy, 1, ox, oy, len);
  grad.addColorStop(0, 'rgba(255,236,170,0.38)');
  grad.addColorStop(1, 'rgba(255,236,170,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(ox, oy);
  g.arc(ox, oy, len, a - spread, a + spread);
  g.closePath();
  g.fill();
}

// Escudo de 5x6 pixels acima da cabeça.
function drawShield(g, x, y) {
  R(g, x, y, 5, 1, GUARD.shield);
  R(g, x, y + 1, 1, 3, GUARD.shield);
  R(g, x + 4, y + 1, 1, 3, GUARD.shield);
  R(g, x + 1, y + 1, 3, 3, GUARD.shieldIn);
  R(g, x + 1, y + 4, 1, 1, GUARD.shield);
  R(g, x + 2, y + 4, 1, 1, GUARD.shieldIn);
  R(g, x + 3, y + 4, 1, 1, GUARD.shield);
  R(g, x + 2, y + 5, 1, 1, GUARD.shield);
}

// Quepe e distintivo por cima do personagem (top = topo do sprite de 16 px).
function drawGuardGear(g, cx, top, dir) {
  R(g, cx - 4, top + 1, 8, 2, GUARD.cap);
  if (dir === 'up') return;
  R(g, cx + (dir === 'left' ? -5 : dir === 'right' ? 1 : -4), top + 3, dir === 'down' ? 8 : 4, 1, GUARD.brim);
  R(g, cx + (dir === 'left' ? -3 : 1), top + 9, 2, 2, GUARD.badge);
}

export function drawCharacter(g, s, t, { still = false } = {}) {
  const L = s.look;
  const cx = Math.round((s.x + 0.5) * T);
  const by = Math.round((s.y + 1) * T - 2);
  const walking = s.path.length > 0;
  const sit = !walking && s.pose === 'sit';
  const ph = walking ? Math.floor(t * 8) % 2 : 0;
  const bob = walking ? ph : 0;

  g.save();
  g.globalAlpha = s.alpha;
  if (s.kind === 'sub') {
    g.translate(cx, by);
    g.scale(0.82, 0.82);
    g.translate(-cx, -by);
  }

  const guard = isSecurityAgent(s.data);
  if (guard && (s.data.status === 'working' || s.data.status === 'thinking')) drawFlashlight(g, s, cx, by, t, still);

  if (!(sit && sprites.ready)) {
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.beginPath();
    g.ellipse(cx, by, 5, 2, 0, 0, Math.PI * 2);
    g.fill();
  }

  const y0 = by - 16 + (sit ? 3 : 0) - bob;
  const dir = s.dir;

  if (sprites.ready) {
    const frame = walking ? 1 + (Math.floor(t * 8) % 2) : 0;
    const typing = sit && s.stationType === 'desk' && s.busy ? Math.floor(t * 6) % 2 : 0;
    const top = by - 15 + (sit ? -3 : 0) - typing;
    drawPerson(g, L.person, dir, frame, cx - 8, top);
    if (guard) {
      drawGuardGear(g, cx, top, dir);
    } else if (L.accessory === 1) {
      R(g, cx - 3, top + 1, 6, 2, L.accent);
      R(g, cx + (dir === 'left' ? -4 : 1), top + 3, 3, 1, L.accent);
    } else if (L.accessory === 2) {
      R(g, cx - 4, top + 3, 2, 3, L.accent);
      R(g, cx + 2, top + 3, 2, 3, L.accent);
    } else if (L.accessory === 3) {
      R(g, cx - 3, top + 8, 6, 1, L.accent);
      R(g, cx + (dir === 'left' ? -3 : 2), top + 9, 1, 2, L.accent);
    }
    if (guard) drawShield(g, cx - 2, top - 8);
    else if (s.kind === 'sub') {
      R(g, cx, top - 3, 1, 3, '#5c6370');
      R(g, cx - 1, top - 5, 3, 2, s.parentColor || '#ffd166');
    }
    g.restore();
    return;
  }

  if (!sit) {
    const ly = y0 + 12;
    R(g, cx - 3, ly - (ph ? 1 : 0), 2, 4, L.pants);
    R(g, cx + 1, ly - (ph ? 0 : 0) - (!ph && walking ? 1 : 0), 2, 4, L.pants);
    R(g, cx - 3, ly + 3, 2, 1, '#222');
    R(g, cx + 1, ly + 3, 2, 1, '#222');
  } else {
    R(g, cx - 3, y0 + 12, 6, 2, L.pants);
  }

  // tronco
  R(g, cx - 4, y0 + 7, 8, 6, L.shirt);
  R(g, cx - 4, y0 + 12, 8, 1, shade(L.shirt, 0.75));
  // braços
  const typing = sit && s.stationType === 'desk' && s.busy;
  const swing = walking ? (ph ? 1 : -1) : 0;
  const armY = y0 + 8 + (typing ? Math.floor(t * 10) % 2 : 0);
  R(g, cx - 5, armY + swing, 1, 4, shade(L.shirt, 0.85));
  R(g, cx + 4, armY - swing, 1, 4, shade(L.shirt, 0.85));
  R(g, cx - 5, armY + 4 + swing, 1, 1, L.skin);
  R(g, cx + 4, armY + 4 - swing, 1, 1, L.skin);

  // cabeça
  R(g, cx - 4, y0, 8, 7, L.skin);
  if (dir === 'up') {
    R(g, cx - 4, y0, 8, 6, L.hair);
  } else {
    R(g, cx - 4, y0, 8, 2, L.hair);
    if (dir === 'left') { R(g, cx + 2, y0, 2, 5, L.hair); R(g, cx - 3, y0 + 3, 1, 2, '#1b1b1b'); }
    else if (dir === 'right') { R(g, cx - 4, y0, 2, 5, L.hair); R(g, cx + 2, y0 + 3, 1, 2, '#1b1b1b'); }
    else {
      R(g, cx - 4, y0 + 2, 1, 3, L.hair);
      R(g, cx + 3, y0 + 2, 1, 3, L.hair);
      R(g, cx - 2, y0 + 3, 1, 2, '#1b1b1b');
      R(g, cx + 1, y0 + 3, 1, 2, '#1b1b1b');
    }
  }
  // subagente: antena
  if (s.kind === 'sub') {
    R(g, cx, y0 - 4, 1, 4, '#5c6370');
    R(g, cx - 1, y0 - 6, 3, 2, s.parentColor || '#ffd166');
  }
  g.restore();
}

export function drawEnvelope(g, p) {
  const k = Math.min(1, p.t / p.dur);
  const x = (p.fx + (p.tx - p.fx) * k + 0.5) * T;
  const y = (p.fy + (p.ty - p.fy) * k + 0.5) * T - 14 - Math.sin(k * Math.PI) * 18;
  R(g, x - 4, y - 3, 8, 6, '#ffffff');
  R(g, x - 4, y - 3, 8, 1, '#c9ced6');
  R(g, x - 3, y - 2, 1, 1, '#c9ced6');
  R(g, x + 2, y - 2, 1, 1, '#c9ced6');
  R(g, x - 2, y - 1, 1, 1, '#c9ced6');
  R(g, x + 1, y - 1, 1, 1, '#c9ced6');
  R(g, x - 1, y, 2, 1, '#e63946');
}
