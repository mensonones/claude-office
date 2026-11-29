// Planta do escritório: salas em grade, corredores entre elas, móveis e "estações"
// (lugares onde um agente fica para cada tipo de atividade). Tudo em tiles.
export const T = 16;        // pixels por tile
export const RW = 18;       // largura da sala (com paredes)
export const RH = 12;       // altura da sala (com paredes)
export const GAP = 3;       // largura do corredor
export const DOOR_X = [8, 9];

const area = (x0, x1, y0, y1) => {
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
};

// Móveis que bloqueiam passagem (coordenadas locais da sala).
const BLOCKED = [
  ...area(1, 4, 1, 1),      // estante
  ...area(15, 16, 1, 2),    // rack de servidores / terminal
  ...area(3, 4, 5, 5), ...area(7, 8, 5, 5), ...area(11, 12, 5, 5), // mesas
  ...area(11, 14, 8, 9),    // mesa de reunião
  [5, 10],                  // cafeteira
  [1, 5], [16, 10], [1, 10], // plantas
];

// [x, y, direção para onde o agente olha]
export const STATIONS = {
  shelf: [[1, 2, 'up'], [2, 2, 'up'], [3, 2, 'up'], [4, 2, 'up']],
  board: [[6, 1, 'up'], [7, 1, 'up'], [8, 1, 'up']],
  web: [[11, 1, 'up'], [12, 1, 'up'], [13, 1, 'up']],
  terminal: [[15, 3, 'up'], [16, 3, 'up'], [14, 2, 'right']],
  desk: [[3, 6, 'up'], [4, 6, 'up'], [7, 6, 'up'], [8, 6, 'up'], [11, 6, 'up'], [12, 6, 'up']],
  meet: [[10, 8, 'right'], [15, 8, 'left'], [10, 9, 'right'], [15, 9, 'left'], [11, 10, 'up'], [12, 10, 'up'], [13, 10, 'up'], [14, 10, 'up']],
  couch: [[1, 7, 'right'], [1, 8, 'right'], [1, 9, 'right']],
  coffee: [[5, 9, 'down']],
};
export const SIT = new Set(['desk', 'meet', 'couch']);
const STAND_SPOTS = [...area(3, 9, 7, 7), ...area(5, 13, 3, 3)];

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class World {
  constructor() {
    this.rooms = [];
    this.byId = new Map();
    this.claims = new Map(); // chave do lugar -> id do agente
    this.setRooms([]);
  }

  // Tamanho em tiles de uma grade com `cols` colunas para `n` salas.
  static gridSize(n, cols) {
    const rows = Math.max(1, Math.ceil(Math.max(1, n) / cols));
    return { w: GAP + cols * (RW + GAP), h: GAP + rows * (RH + GAP) };
  }

  setRooms(rooms) {
    const n = rooms.length;
    const cols = Math.max(1, Math.min(Math.max(1, n), this.colsFor ? this.colsFor(n) : Math.ceil(Math.sqrt(n))));
    const rows = Math.max(1, Math.ceil(n / cols));
    this.cols = cols;
    this.w = GAP + cols * (RW + GAP);
    this.h = GAP + rows * (RH + GAP);
    this.rooms = rooms.map((r, i) => ({ ...r, ox: GAP + (i % cols) * (RW + GAP), oy: GAP + Math.floor(i / cols) * (RH + GAP) }));
    this.byId = new Map(this.rooms.map((r) => [r.id, r]));
    this.grid = new Uint8Array(this.w * this.h);
    const block = (x, y) => { this.grid[y * this.w + x] = 1; };
    for (const r of this.rooms) {
      for (let x = 0; x < RW; x++) {
        block(r.ox + x, r.oy);
        if (!DOOR_X.includes(x)) block(r.ox + x, r.oy + RH - 1);
      }
      for (let y = 0; y < RH; y++) { block(r.ox, r.oy + y); block(r.ox + RW - 1, r.oy + y); }
      for (const [x, y] of BLOCKED) block(r.ox + x, r.oy + y);
    }
    block(1, 0); block(2, 0); block(3, 0); // elevador e caixa de correio
    this.lobby = { x: 1, y: 1 };
    this.claims.clear();
  }

  updateRoom(room) {
    const r = this.byId.get(room.id);
    if (r) Object.assign(r, room, { ox: r.ox, oy: r.oy });
  }

  door(roomId) {
    const r = this.byId.get(roomId);
    return r ? { x: r.ox + DOOR_X[0], y: r.oy + RH } : { ...this.lobby };
  }

  roomAt(x, y) {
    for (const r of this.rooms) {
      if (x >= r.ox && x < r.ox + RW && y >= r.oy && y < r.oy + RH) return r;
    }
    return null;
  }

  // Reserva um lugar livre do tipo pedido na sala; sem lugar livre, fica em pé por perto.
  claim(roomId, type, agentId) {
    const r = this.byId.get(roomId);
    if (!r) return null;
    const tryKey = (key, x, y, dir, t) => {
      const owner = this.claims.get(key);
      if (owner && owner !== agentId) return null;
      this.release(agentId);
      this.claims.set(key, agentId);
      return { key, type: t, roomId, x: r.ox + x, y: r.oy + y, dir };
    };
    for (const [x, y, dir] of STATIONS[type] || []) {
      const got = tryKey(`${roomId}|${x},${y}`, x, y, dir, type);
      if (got) return got;
    }
    for (const [x, y] of STAND_SPOTS) {
      const got = tryKey(`${roomId}|${x},${y}`, x, y, 'up', 'stand');
      if (got) return got;
    }
    return { key: null, type: 'stand', roomId, x: r.ox + 6, y: r.oy + 7, dir: 'down' };
  }

  release(agentId) {
    for (const [k, v] of this.claims) if (v === agentId) this.claims.delete(k);
  }

  occupant(roomId, x, y) {
    return this.claims.get(`${roomId}|${x},${y}`) || null;
  }

  // Busca em largura no grid; devolve a lista de tiles (sem o inicial) ou null.
  path(sx, sy, tx, ty) {
    sx = Math.round(sx); sy = Math.round(sy);
    const W = this.w, H = this.h;
    if (sx === tx && sy === ty) return [];
    if (sx < 0 || sy < 0 || sx >= W || sy >= H || tx < 0 || ty < 0 || tx >= W || ty >= H) return null;
    const prev = new Int32Array(W * H).fill(-1);
    const q = new Int32Array(W * H);
    const start = sy * W + sx, goal = ty * W + tx;
    let head = 0, tail = 0;
    q[tail++] = start;
    prev[start] = start;
    while (head < tail) {
      const c = q[head++];
      if (c === goal) break;
      const cx = c % W, cy = (c / W) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx;
        if (prev[n] !== -1 || (this.grid[n] && n !== goal)) continue;
        prev[n] = c;
        q[tail++] = n;
      }
    }
    if (prev[goal] === -1) return null;
    const out = [];
    for (let c = goal; c !== start; c = prev[c]) out.push({ x: c % W, y: (c / W) | 0 });
    return out.reverse();
  }
}
