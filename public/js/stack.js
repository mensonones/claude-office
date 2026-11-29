// Logos da stack de cada sala (Simple Icons, CC0, em assets/stack/).
// No painel viram máscaras CSS pintadas com a cor do texto; no mapa, imagens pintadas na cor pedida.
const BASE = 'assets/stack/';
let meta = {};
const images = new Map(); // "slug|cor" -> HTMLImageElement
const listeners = new Set();

export const stackReady = fetch(`${BASE}icons.json`)
  .then((r) => r.json())
  .then((data) => { meta = data.icons || {}; })
  .catch(() => { meta = {}; });

export function stackInfo(slug) {
  const m = meta[slug];
  return { slug, title: m?.title || slug, hex: m?.hex || '#888888', url: `${BASE}${slug}.svg` };
}

// Avisa quando um logo termina de carregar (o mapa redesenha a planta).
export function onStackImage(fn) { listeners.add(fn); }

// Imagem do logo numa cor. Na primeira chamada devolve null e carrega em segundo plano.
export function stackImage(slug, color) {
  const key = `${slug}|${color}`;
  const cached = images.get(key);
  if (cached) return cached.complete && cached.naturalWidth ? cached : null;
  const img = new Image();
  images.set(key, img);
  fetch(`${BASE}${slug}.svg`)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
    .then((svg) => {
      const painted = svg.replace('<svg ', `<svg fill="${color}" `);
      img.onload = () => { for (const fn of listeners) fn(); };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(painted)}`;
    })
    .catch(() => {});
  return null;
}

// Logo claro (amarelo do JavaScript, por exemplo) precisa de fundo escuro no pôster.
export function isLight(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (Number.isNaN(n)) return false;
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6;
}
