// Folhas de sprites da Kenney (CC0): public/assets/kenney/.
// Se não carregarem, o escritório continua com a pixel art desenhada em código.
const SHEETS = {
  urban: { src: 'assets/kenney/urban.png', spacing: 0 },   // RPG Urban Pack: personagens
  indoor: { src: 'assets/kenney/indoor.png', spacing: 1 }, // Roguelike Indoors: móveis
};

export const sprites = { ready: false };

export function loadSprites() {
  const jobs = Object.values(SHEETS).map((s) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { s.img = img; resolve(true); };
    img.onerror = () => resolve(false);
    img.src = s.src;
  }));
  return Promise.all(jobs).then((ok) => (sprites.ready = ok.every(Boolean)));
}

// Desenha o tile (tx, ty) da folha em (dx, dy), opcionalmente espelhado ou redimensionado.
export function tile(g, sheet, tx, ty, dx, dy, { flip = false, w = 16, h = 16 } = {}) {
  const s = SHEETS[sheet];
  if (!s?.img) return;
  const step = 16 + s.spacing;
  if (flip) {
    g.save();
    g.translate(dx + w, dy);
    g.scale(-1, 1);
    g.drawImage(s.img, tx * step, ty * step, 16, 16, 0, 0, w, h);
    g.restore();
  } else {
    g.drawImage(s.img, tx * step, ty * step, 16, 16, dx, dy, w, h);
  }
}

// Personagens do RPG Urban Pack: 6 pessoas, 3 linhas cada (parado, passo A, passo B),
// colunas 23 = lado (olhando para a esquerda), 24 = frente, 25 = costas.
export const PEOPLE = 6;
const DIR_COL = { left: 23, down: 24, up: 25, right: 23 };

export function drawPerson(g, person, dir, frame, dx, dy, size = 16) {
  const row = (person % PEOPLE) * 3 + frame;
  tile(g, 'urban', DIR_COL[dir] ?? 24, row, dx, dy, { flip: dir === 'right', w: size, h: size });
}
