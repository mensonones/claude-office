// Menu de comandos: ao digitar "/" no começo de uma mensagem para o agente, lista as skills,
// os comandos dos plugins (como /argus:review) e os do projeto que o `claude` oferece na sala,
// e depois os subagentes (como argus:argus-security).
import { isSecurityAgent } from './roles.js';
const MAX_SHOWN = 60;
const cache = new Map(); // id da sala -> promessa { ok, commands, error }
let counter = 0;

function load(roomId, fetcher) {
  if (!cache.has(roomId)) {
    const p = fetcher(roomId).then((res) => {
      if (!res.ok) cache.delete(roomId); // tenta de novo na próxima vez
      return res;
    });
    cache.set(roomId, p);
  }
  return cache.get(roomId);
}

// Pontua um comando para a busca: menor é melhor; null fica de fora.
function score(cmd, q) {
  if (!q) return 0;
  const name = cmd.name.toLowerCase();
  const aliases = cmd.aliases || [];
  const description = cmd.description || '';
  const short = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
  if (name.startsWith(q)) return 0;
  if (short.startsWith(q) || aliases.some((a) => a.toLowerCase().startsWith(q))) return 1;
  if (name.includes(q)) return 2;
  // na descrição, só no começo de uma palavra ("arg" não deve achar "large")
  if (q.length >= 3 && description.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) return 3;
  return null;
}

export function filterCommands(commands, query) {
  const q = query.toLowerCase();
  return commands
    .map((c) => ({ c, s: score(c, q) }))
    .filter((x) => x.s !== null)
    .sort((a, b) => a.s - b.s || a.c.name.localeCompare(b.c.name))
    .map((x) => x.c);
}

// input: textarea; getRoomId(): sala atual (ou null); fetcher(roomId) => { ok, commands, error }.
export function attachCommandMenu(input, { getRoomId, fetcher, enabled = () => true }) {
  const id = `cmd-menu-${++counter}`;
  const menu = document.createElement('div');
  menu.className = 'cmd-menu';
  menu.id = id;
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'Comandos e subagentes do Claude Code');
  menu.hidden = true;
  input.after(menu);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');

  let items = [];
  let active = 0;
  let seq = 0;

  const close = () => {
    menu.hidden = true;
    items = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const status = (text) => {
    const p = document.createElement('p');
    p.className = 'cmd-status';
    p.textContent = text;
    menu.replaceChildren(p);
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    items = [];
  };

  const mark = () => {
    for (const [i, el] of [...menu.querySelectorAll('.cmd-opt')].entries()) {
      el.setAttribute('aria-selected', String(i === active));
      if (i === active) {
        el.scrollIntoView({ block: 'nearest' });
        input.setAttribute('aria-activedescendant', el.id);
      }
    }
  };

  const choose = (cmd) => {
    const caret = input.selectionStart;
    const rest = input.value.slice(caret).replace(/^\S*/, '').replace(/^\s*/, '');
    // subagente: o pedido em texto funciona em qualquer modo do claude
    const head = cmd.agent ? `Use o subagente ${cmd.name} para ` : `/${cmd.name} `;
    input.value = head + rest;
    input.setSelectionRange(head.length, head.length);
    close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  };

  // O "/" só abre o menu no começo da mensagem, enquanto o cursor está na primeira palavra.
  const query = () => {
    const m = /^\/(\S*)$/.exec(input.value.slice(0, input.selectionStart));
    return m ? m[1] : null;
  };

  const update = async () => {
    const q = query();
    const roomId = getRoomId();
    if (q === null || !roomId || !enabled()) { close(); return; }
    const mine = ++seq;
    const pending = load(roomId, fetcher);
    let settled = false;
    pending.then(() => { settled = true; });
    await Promise.resolve();
    if (!settled) status('Carregando os comandos do Claude Code…');
    const res = await pending;
    if (mine !== seq || query() === null) return;
    if (!res.ok) { status(`Não consegui listar os comandos: ${res.error}`); return; }
    const cmds = filterCommands(res.commands || [], q);
    const agents = filterCommands((res.agents || []).map((a) => ({ ...a, agent: true })), q);
    const found = [...cmds, ...agents];
    if (!found.length) { status(q ? `Nenhum comando ou subagente com "${q}".` : 'Nenhum comando nesta sala.'); return; }
    items = found.slice(0, MAX_SHOWN);
    active = 0;
    const frag = document.createDocumentFragment();
    for (const [i, cmd] of items.entries()) {
      // cabeçalho de grupo quando muda de comandos para subagentes
      if (i === 0 || cmd.agent !== items[i - 1].agent) {
        const g = document.createElement('p');
        g.className = 'cmd-group';
        g.setAttribute('role', 'presentation');
        g.textContent = cmd.agent ? 'Subagentes' : 'Comandos';
        frag.append(g);
      }
      const opt = document.createElement('div');
      opt.className = 'cmd-opt';
      opt.id = `${id}-${i}`;
      opt.setAttribute('role', 'option');
      const name = document.createElement('span');
      name.className = 'cmd-name';
      name.textContent = cmd.agent ? cmd.name : `/${cmd.name}`;
      opt.append(name);
      if (cmd.agent && isSecurityAgent({ agentType: cmd.name })) {
        const tag = document.createElement('span');
        tag.className = 'cmd-hint cmd-security';
        tag.textContent = 'segurança';
        opt.append(tag);
      } else if (cmd.hint) {
        const hint = document.createElement('span');
        hint.className = 'cmd-hint';
        hint.textContent = cmd.hint;
        opt.append(hint);
      }
      if (cmd.description) {
        const desc = document.createElement('span');
        desc.className = 'cmd-desc';
        desc.textContent = cmd.description;
        opt.append(desc);
      }
      // mousedown: escolhe antes de o textarea perder o foco
      opt.addEventListener('mousedown', (e) => { e.preventDefault(); choose(cmd); });
      frag.append(opt);
    }
    if (found.length > MAX_SHOWN) {
      const more = document.createElement('p');
      more.className = 'cmd-status';
      more.textContent = `E mais ${found.length - MAX_SHOWN}. Continue digitando para filtrar.`;
      frag.append(more);
    }
    menu.replaceChildren(frag);
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark();
  };

  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('blur', close);
  // Carrega antes do primeiro "/" para o menu abrir na hora.
  input.addEventListener('focus', () => {
    const roomId = getRoomId();
    if (roomId && enabled()) load(roomId, fetcher);
  });
  // Na fase de captura, para que Enter escolha o comando em vez de enviar a mensagem.
  input.addEventListener('keydown', (e) => {
    if (menu.hidden || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      mark();
    } else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      choose(items[active]);
    } else {
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  return { close };
}
