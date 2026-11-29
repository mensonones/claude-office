// Quais salas aparecem no mapa. Padrão: só as que têm agente.
// Cada sala pode ser fixada (sempre mostrar) ou escondida; a escolha fica no navegador.
const KEY = 'claude-office:view';

export class View {
  constructor() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignora */ }
    this.showEmpty = !!saved.showEmpty;
    this.overrides = saved.overrides && typeof saved.overrides === 'object' ? saved.overrides : {};
    this.listeners = new Set();
  }

  onChange(fn) { this.listeners.add(fn); }

  save() {
    localStorage.setItem(KEY, JSON.stringify({ showEmpty: this.showEmpty, overrides: this.overrides }));
    for (const fn of this.listeners) fn();
  }

  visible(room, occupied) {
    const o = this.overrides[room.id];
    return o !== undefined ? o : occupied || !!room.pinned || this.showEmpty;
  }

  isOverridden(id) { return this.overrides[id] !== undefined; }

  set(ids, value) {
    for (const id of [].concat(ids)) this.overrides[id] = value;
    this.save();
  }

  reset(ids) {
    for (const id of [].concat(ids)) delete this.overrides[id];
    this.save();
  }

  setShowEmpty(v) {
    this.showEmpty = !!v;
    this.save();
  }
}
