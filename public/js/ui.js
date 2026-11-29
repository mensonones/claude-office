// Painel lateral: lista de salas e agentes, e o histórico do agente selecionado.
import { shortTool } from './crew.js';
import { stackInfo } from './stack.js';
import { attachCommandMenu } from './commands.js';
import { isSecurityAgent } from './roles.js';

const PANEL_STACK_MAX = 6; // logos ao lado do nome da sala no painel

export const STATUS = {
  working: { label: 'trabalhando', color: '#4ade80' },
  thinking: { label: 'pensando', color: '#a78bfa' },
  waiting: { label: 'esperando você', color: '#fbbf24' },
  idle: { label: 'ocioso', color: '#6b7280' },
  done: { label: 'concluído', color: '#60a5fa' },
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// Resumo do git de uma sala: curto (placa/lista) e longo (dica ao passar o mouse).
export function gitSummary(git) {
  if (!git) return null;
  const short = [];
  const long = [];
  if (git.dirty) {
    short.push(`✎${git.dirty}${git.add || git.del ? ` +${git.add} −${git.del}` : ''}`);
    long.push(`${git.dirty} arquivo(s) com alterações não commitadas${git.add || git.del ? ` (+${git.add} −${git.del} linhas)` : ''}${git.untracked ? `, ${git.untracked} novo(s)` : ''}`);
  }
  if (git.ahead) {
    short.push(`↑${git.ahead}`);
    long.push(`${git.ahead} commit(s) à frente de ${git.base}${git.cadd || git.cdel ? ` (+${git.cadd} −${git.cdel} linhas)` : ''}`);
  }
  if (git.behind) {
    short.push(`↓${git.behind}`);
    long.push(`${git.behind} commit(s) atrás de ${git.base}`);
  }
  if (!short.length) {
    short.push('✓');
    long.push(git.base ? `limpo e em dia com ${git.base}` : 'sem alterações');
  }
  const tone = git.dirty ? 'dirty' : git.ahead ? 'ahead' : 'clean';
  return { short: short.join(' '), long: long.join('\n'), tone };
}

const time = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function describe(act) {
  switch (act.kind) {
    case 'think': return ['Reflexão', act.text || `pensou${act.ms ? ` por ${Math.max(1, Math.round(act.ms / 1000))}s` : ''}`];
    case 'say': return ['Resposta', act.text];
    case 'tool': return ['Ferramenta', `${shortTool(act.tool)}${act.text ? ` — ${act.text}` : ''}`];
    case 'spawn': return ['Delegação', `chamou ${act.sub || 'subagente'}: ${act.text || ''}`];
    case 'prompt': return ['Mensagem', act.text];
    case 'handback': return ['Entrega', `entregou: ${act.text || 'resultado'}`];
    case 'error': return ['Erro', act.text || 'erro'];
    case 'wait': return ['Pendente', act.text || 'esperando você'];
    case 'interrupt': return ['Parada', 'interrompido por você'];
    case 'allowed': return ['Permitido', `você permitiu ${act.tool || ''}: ${act.text || ''}`];
    case 'denied': return ['Negado', `você negou ${act.tool || ''}: ${act.text || ''}`];
    default: return ['Evento', act.text || act.kind];
  }
}

export class Panel {
  constructor(root, crew, view, actions) {
    this.root = root;
    this.crew = crew;
    this.view = view;
    // onSelect, onFollow, onFocusRoom, onNewAgent, onPin, onUnpin, onListFolders, onListCommands, onSend, onStop, getConfig
    Object.assign(this, actions);
    this.selected = null;
    this.follow = false;
    this.pending = false;
    this.roster = el('section', 'roster');
    this.detail = el('section', 'detail');
    // O detalhe tem três partes; a do chat é criada uma vez só para não perder o que você digita.
    this.detailTop = el('div', 'detail-top');
    this.chat = this.buildChat();
    this.perm = this.buildPermission();
    this.logBox = el('ol', 'log');
    this.detail.append(this.detailTop, this.perm.box, this.chat.box, this.logBox);
    this.filters = el('details', 'filters');
    this.filterSummary = el('summary');
    this.filterCount = el('span', 'filter-count');
    this.filterSummary.append(el('span', 'filter-title', 'Salas'), this.filterCount);
    this.filterBody = el('div', 'filter-body');
    this.filterList = el('div', 'filter-list');
    this.known = el('section', 'known');
    this.known.setAttribute('aria-labelledby', 'known-title');
    this.folders = null; // pastas que o Claude Code conhece (carregadas quando a seção abre)
    this.knownAll = false;
    this.filterBody.append(this.filterList, this.known);
    this.filters.append(this.filterSummary, this.filterBody);
    // aberta na primeira visita; depois lembra o que a pessoa escolheu
    this.filters.open = localStorage.getItem('claude-office:filters-open') !== '0';
    this.filters.addEventListener('toggle', () => {
      localStorage.setItem('claude-office:filters-open', this.filters.open ? '1' : '0');
      if (this.filters.open) { this.foldersError = null; this.loadFolders(); }
    });
    root.append(this.detail, this.filters, this.roster);
  }

  // Abre a seção Salas, rola até ela e põe o foco no título.
  openFilters() {
    this.filters.open = true;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.filters.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    this.filterSummary.focus({ preventScroll: true });
  }

  select(id) {
    this.selected = id;
    this.render();
  }

  schedule() {
    if (this.pending) return;
    this.pending = true;
    setTimeout(() => { this.pending = false; this.render(); }, 250);
  }

  render() {
    this.renderDetail();
    this.renderFilters();
    this.renderRoster();
  }

  agentsByRoom() {
    const byRoom = new Map();
    for (const s of this.crew.sprites.values()) {
      if (s.leaving) continue;
      if (!byRoom.has(s.data.roomId)) byRoom.set(s.data.roomId, []);
      byRoom.get(s.data.roomId).push(s);
    }
    return byRoom;
  }

  // Escolha de quais salas aparecem no mapa, agrupadas por repositório.
  renderFilters() {
    const view = this.view;
    const byRoom = this.agentsByRoom();
    const all = this.crew.sortedRooms();
    const shown = all.filter((r) => view.visible(r, byRoom.has(r.id)));
    this.filterCount.textContent = `${shown.length} de ${all.length} no mapa`;

    const frag = document.createDocumentFragment();
    const empty = el('label', 'filter-opt');
    const cbEmpty = el('input');
    cbEmpty.type = 'checkbox';
    cbEmpty.checked = view.showEmpty;
    cbEmpty.addEventListener('change', () => view.setShowEmpty(cbEmpty.checked));
    empty.append(cbEmpty, document.createTextNode(' mostrar worktrees sem agente'));
    frag.append(empty);

    const repos = new Map();
    for (const r of all) {
      if (!repos.has(r.repo)) repos.set(r.repo, []);
      repos.get(r.repo).push(r);
    }
    for (const [repo, rooms] of repos) {
      const group = el('div', 'f-group');
      const vis = rooms.map((r) => view.visible(r, byRoom.has(r.id)));
      const head = el('label', 'f-repo');
      const cbRepo = el('input');
      cbRepo.type = 'checkbox';
      cbRepo.checked = vis.every(Boolean);
      cbRepo.indeterminate = !cbRepo.checked && vis.some(Boolean);
      cbRepo.addEventListener('change', () => view.set(rooms.map((r) => r.id), cbRepo.checked));
      head.append(cbRepo, el('span', null, repo));
      group.append(head);

      for (const [i, r] of rooms.entries()) {
        const row = el('div', 'f-room');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = vis[i];
        cb.title = 'Mostrar esta sala no mapa';
        cb.addEventListener('change', () => view.set(r.id, cb.checked));
        const name = el('button', 'f-name', r.isWorktree ? `⎇ ${r.label}` : r.label);
        name.title = `Ir até a sala\n${r.path}`;
        name.addEventListener('click', () => this.onFocusRoom(r.id));
        const agents = byRoom.get(r.id) || [];
        const waiting = agents.some((s) => s.data.status === 'waiting');
        row.append(cb, name);
        if (waiting) row.append(el('span', 'f-wait', 'Pendente'));
        row.append(el('span', 'f-count', agents.length ? String(agents.length) : '–'));
        if (r.isWorktree && this.getConfig().canRun) {
          const del = el('button', 'f-auto', 'Remover');
          del.title = 'Remover esta worktree do disco (o git só deixa se não houver alterações pendentes). A branch continua existindo.';
          del.addEventListener('click', () => this.onRemoveRoom(r.id));
          row.append(del);
        }
        if (r.pinned) {
          const unpin = el('button', 'f-auto', 'Desafixar');
          unpin.title = 'Sala fixada pelo mapa. Clique para desafixar (some quando ficar sem agente).';
          unpin.addEventListener('click', () => this.onUnpin(r.id));
          row.append(unpin);
        }
        if (view.isOverridden(r.id)) {
          const auto = el('button', 'f-auto', view.overrides[r.id] ? 'fixa' : 'oculta');
          auto.title = 'Voltar ao automático (aparece só quando tiver agente)';
          auto.addEventListener('click', () => view.reset(r.id));
          row.append(auto);
        }
        group.append(row);
      }
      frag.append(group);
    }
    if (!all.length) frag.append(el('p', 'empty', 'Nenhuma sala ainda.'));
    this.filterList.replaceChildren(frag);
    this.renderKnown(all);
    const form = this.pinForm();
    if (this.getConfig().canRun && !form.isConnected) this.filterBody.append(form);
  }

  // Busca no servidor as pastas e worktrees que o Claude Code conhece (o servidor guarda por 30 s).
  async loadFolders() {
    if (!this.getConfig().canRun || this.loadingFolders) return;
    this.loadingFolders = true;
    const res = await this.onListFolders();
    this.loadingFolders = false;
    this.foldersError = res.ok ? null : res.error;
    if (res.ok) this.folders = res.folders || [];
    this.renderFilters();
  }

  // Pastas conhecidas que ainda não são salas: um clique em "Mostrar" fixa a pasta no mapa.
  renderKnown(rooms) {
    if (!this.getConfig().canRun) { this.known.hidden = true; return; }
    this.known.hidden = false;
    if (!this.folders) {
      // sem nova tentativa automática depois de um erro: tenta de novo quando a seção reabrir
      if (this.filters.open && !this.foldersError) this.loadFolders();
      this.known.replaceChildren(el('p', 'known-note', this.foldersError
        ? `Não consegui listar as pastas do Claude Code: ${this.foldersError}`
        : 'Procurando as pastas do Claude Code…'));
      return;
    }
    const keyOf = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const have = new Set(rooms.map((r) => keyOf(r.path)));
    const list = this.folders.filter((f) => !have.has(keyOf(f.path)));
    const title = el('h3', 'known-title', 'Outras pastas do Claude Code');
    title.id = 'known-title';
    const frag = document.createDocumentFragment();
    frag.append(title);
    if (!list.length) {
      frag.append(el('p', 'known-note', 'Todas as pastas e worktrees em que o Claude Code já rodou estão na lista acima.'));
      this.known.replaceChildren(frag);
      return;
    }
    const LIMIT = 8;
    for (const f of this.knownAll ? list : list.slice(0, LIMIT)) {
      const row = el('div', 'f-room known-row');
      const name = el('span', 'f-name', f.isWorktree ? `${f.repo} / ⎇ ${f.label}` : f.label);
      name.title = f.path;
      row.append(name);
      if (f.branch) row.append(el('span', 'known-branch', f.branch));
      const show = el('button', 'f-auto', 'Mostrar');
      show.type = 'button';
      show.setAttribute('aria-label', `Mostrar ${f.label} no mapa`);
      show.title = `Fixar esta pasta como sala no mapa\n${f.path}`;
      const error = el('p', 'chat-error known-error');
      error.setAttribute('role', 'status');
      show.addEventListener('click', async () => {
        show.disabled = true;
        const res = await this.onPin(f.path);
        if (!res.ok) { show.disabled = false; error.textContent = res.error; }
      });
      row.append(show);
      frag.append(row, error);
    }
    if (list.length > LIMIT) {
      const more = el('button', 'f-auto known-more', this.knownAll ? 'Ver menos' : `Ver todas (${list.length})`);
      more.type = 'button';
      more.addEventListener('click', () => { this.knownAll = !this.knownAll; this.renderFilters(); });
      frag.append(more);
    }
    this.known.replaceChildren(frag);
  }

  // Formulário para fixar uma pasta como sala (criado uma vez, para não perder o texto digitado).
  pinForm() {
    if (this.pinBox) return this.pinBox;
    const form = el('form', 'pin-form');
    const label = el('label', 'pin-label', 'Adicionar pasta como sala');
    const row = el('div', 'pin-row');
    const input = el('input');
    input.type = 'text';
    input.placeholder = 'C:\\Users\\voce\\projetos\\app';
    input.spellcheck = false;
    const btn = el('button', 'btn', 'Adicionar');
    btn.type = 'submit';
    const error = el('div', 'chat-error');
    row.append(input, btn);
    label.htmlFor = input.id = 'pin-path';
    form.append(label, row, error);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      btn.disabled = true;
      const res = await this.onPin(input.value);
      btn.disabled = false;
      error.textContent = res.ok ? '' : res.error;
      if (res.ok) { input.value = ''; fresh.checked = false; }
    });
    this.pinBox = form;
    return form;
  }

  renderRoster() {
    const frag = document.createDocumentFragment();
    const byRoom = this.agentsByRoom();
    const rooms = this.crew.world.rooms;
    if (!this.crew.rooms.size) {
      frag.append(el('p', 'empty', this.getConfig().canRun
        ? 'Nenhuma sala ainda. Em "Salas", adicione a pasta de um projeto para iniciar agentes nela, ou abra o Claude Code em algum projeto.'
        : 'Nenhuma sessão ativa ainda. Abra o Claude Code em algum projeto e ela aparece aqui.'));
    }
    else if (!rooms.length) frag.append(el('p', 'empty', 'Nenhuma sala no mapa. Escolha quais mostrar em "Salas".'));
    for (const room of rooms) {
      const box = el('div', 'room');
      const head = el('div', 'room-head clickable');
      head.title = 'Ir até a sala';
      head.addEventListener('click', () => this.onFocusRoom(room.id));
      head.append(el('span', 'room-icon', room.isWorktree ? '⎇' : '■'));
      const titles = el('div', 'room-titles');
      const nameRow = el('div', 'room-name-row');
      nameRow.append(el('span', 'room-name', room.isWorktree ? `${room.repo} / ${room.label}` : room.label));
      if (room.stack?.length) {
        const shown = room.stack.slice(0, PANEL_STACK_MAX);
        const stack = el('span', 'room-stack');
        const names = room.stack.map((slug) => stackInfo(slug).title);
        stack.setAttribute('role', 'img');
        stack.setAttribute('aria-label', `Stack: ${names.join(', ')}`);
        stack.title = names.join(', ');
        for (const slug of shown) {
          const icon = el('span', 'stack-icon');
          icon.style.setProperty('--icon', `url("${stackInfo(slug).url}")`);
          stack.append(icon);
        }
        if (room.stack.length > shown.length) stack.append(el('span', 'stack-more', `+${room.stack.length - shown.length}`));
        nameRow.append(stack);
        // monorepo: quantos projetos e, na dica, a stack de cada pasta
        if (room.monorepo && room.stackParts?.length) {
          const mono = el('span', 'stack-mono', `${room.stackParts.length} projetos`);
          mono.title = room.stackParts
            .map((p) => `${p.path === '.' ? 'raiz' : p.path}: ${p.stack.map((s) => stackInfo(s).title).join(', ')}`)
            .join('\n');
          nameRow.append(mono);
        }
      }
      titles.append(nameRow);
      const sub = el('div', 'room-sub');
      sub.append(document.createTextNode(room.branch ? room.branch : room.path));
      const g = gitSummary(room.git);
      if (g) {
        sub.append(el('span', `git-${g.tone}`, g.short));
        sub.title = g.long;
      }
      titles.append(sub);
      head.append(titles);
      const agents = (byRoom.get(room.id) || []).sort((a, b) => (a.kind === 'sub') - (b.kind === 'sub'));
      head.append(el('span', 'count', String(agents.length)));
      box.append(head);

      if (this.getConfig().canRun) {
        const actions = el('div', 'room-actions');
        const btn = (text, title, fn) => {
          const b = el('button', 'add-agent', text);
          b.title = title;
          b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
          actions.append(b);
        };
        btn('VS Code', 'Abrir esta sala no VS Code', () => this.onOpen(room.id, 'code'));
        btn('pasta', 'Abrir a pasta no gerenciador de arquivos', () => this.onOpen(room.id, 'folder'));
        actions.append(el('span', 'room-actions-gap'));
        if (room.isWorktree) {
          btn('Juntar', `Juntar a branch ${room.branch || ''} na branch principal do repositório (mostra uma prévia antes)`, () => this.onMerge(room.id));
        }
        if (room.mainRoot) {
          btn('Ver diff', 'Revisar alterações da sala', () => this.onDiff(room.id));
          btn('Nova sala', 'Criar uma worktree nova (sala nova) a partir desta, com uma branch própria', () => this.onNewRoom(room.id));
        }
        btn('+ agente', 'Iniciar um agente novo nesta sala', () => this.onNewAgent(room.id));
        box.append(actions);
      }
      for (const s of agents) {
        const row = el('button', `agent${s.id === this.selected ? ' sel' : ''}${s.kind === 'sub' ? ' sub' : ''}`);
        const st = STATUS[s.data.status] || STATUS.idle;
        const guard = isSecurityAgent(s.data);
        // vigia: o quadradinho de cor vira um escudo
        const sw = el('span', guard ? 'swatch shield' : 'swatch');
        if (!guard) sw.style.background = s.look.shirt;
        const name = el('span', 'agent-name', `${s.kind === 'sub' ? '↳ ' : ''}${s.data.name}`);
        if (guard) {
          row.title = 'Agente de segurança';
          name.append(el('span', 'agent-role', 'segurança'));
        }
        row.append(sw, name, el('span', `agent-status state-${s.data.status}`, st.label));
        row.addEventListener('click', () => this.onSelect(s.id));
        box.append(row);
      }
      frag.append(box);
    }
    this.roster.replaceChildren(frag);
  }

  // Caixa de conversa com o agente selecionado (só para agentes iniciados pelo mapa).
  buildChat() {
    const box = el('form', 'chat');
    const note = el('div', 'chat-note');
    const input = el('textarea');
    input.rows = 2;
    input.placeholder = 'Mensagem para o agente… (/ lista os comandos, Enter envia, Shift+Enter quebra linha)';
    const hint = el('span', 'chat-hint');
    const stop = el('button', 'btn danger', 'Parar');
    stop.type = 'button';
    stop.title = 'Interromper o que o agente está fazendo agora';
    const send = el('button', 'btn primary', 'Enviar');
    send.type = 'submit';
    const error = el('div', 'chat-error');
    // Só para "Continuar no mapa": permissões da cópia.
    const mode = el('select', 'chat-mode');
    for (const [v, label] of [['acceptEdits', 'Aceitar edições'], ['default', 'Perguntar'], ['auto', 'Automático'], ['plan', 'Só planejar']]) {
      const o = el('option', null, label);
      o.value = v;
      mode.append(o);
    }
    mode.title = 'Permissões da cópia no mapa';
    const actions = el('div', 'chat-actions');
    actions.append(hint, mode, stop, send);
    // Sessão do app/terminal que já tem cópia no mapa: ir até ela ou criar outra.
    const copyRow = el('div', 'chat-copy');
    const goCopy = el('button', 'btn', 'Ir para a cópia');
    goCopy.type = 'button';
    goCopy.addEventListener('click', () => { if (chat.copyId) this.onSelect(chat.copyId); });
    const freshLabel = el('label', 'follow');
    const fresh = el('input');
    fresh.type = 'checkbox';
    freshLabel.append(fresh, document.createTextNode(' criar uma cópia nova em vez disso'));
    fresh.addEventListener('change', () => this.render()); // troca o texto do botão e mostra as permissões
    copyRow.append(goCopy, freshLabel);
    copyRow.hidden = true;
    box.append(note, copyRow, input, actions, error);
    attachCommandMenu(input, {
      getRoomId: () => this.crew.sprites.get(this.selected)?.data.roomId,
      fetcher: (roomId) => this.onListCommands(roomId),
      enabled: () => this.getConfig().canRun,
    });

    const submit = async () => {
      const text = input.value.trim();
      if (!text || !this.selected || send.disabled) return;
      send.disabled = true;
      error.textContent = '';
      const res = chat.forking
        ? await this.onFork(this.selected, text, mode.value, fresh.checked)
        : await this.onSend(this.selected, text);
      send.disabled = false;
      if (res.ok) input.value = '';
      else error.textContent = res.error;
    };
    box.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });
    stop.addEventListener('click', async () => {
      if (!this.selected) return;
      const res = await this.onStop(this.selected);
      error.textContent = res.ok ? '' : res.error;
    });
    const chat = { box, note, input, hint, mode, stop, send, error, actions, copyRow, fresh, agentId: null, forking: false, copyId: null };
    return chat;
  }

  // Cartão "o agente quer fazer X": Permitir / Permitir nesta sessão / Negar.
  buildPermission() {
    const box = el('div', 'perm');
    const title = el('div', 'perm-title');
    const target = el('code', 'perm-target');
    const desc = el('div', 'perm-desc');
    const queued = el('div', 'perm-queued');
    const actions = el('div', 'perm-actions');
    const allow = el('button', 'btn primary', 'Permitir');
    const remember = el('button', 'btn', 'Permitir nesta sessão');
    remember.title = 'Permite este tipo de comando até o agente ser fechado';
    const deny = el('button', 'btn danger', 'Negar');
    const error = el('div', 'chat-error');
    for (const b of [allow, remember, deny]) b.type = 'button';
    actions.append(allow, remember, deny);
    box.append(title, target, desc, queued, actions, error);
    box.hidden = true;
    const perm = { box, title, target, desc, queued, remember, error, agentId: null, requestId: null };
    const answer = async (decision, rememberIt = false) => {
      if (!perm.agentId || !perm.requestId) return;
      for (const b of [allow, remember, deny]) b.disabled = true;
      const res = await this.onPermission(perm.agentId, perm.requestId, decision, rememberIt);
      for (const b of [allow, remember, deny]) b.disabled = false;
      error.textContent = res.ok ? '' : res.error;
    };
    allow.addEventListener('click', () => answer('allow'));
    remember.addEventListener('click', () => answer('allow', true));
    deny.addEventListener('click', () => answer('deny'));
    return perm;
  }

  updatePermission(s) {
    const p = this.perm;
    const req = s.data.permission;
    if (!req || s.data.control !== 'live') { p.box.hidden = true; p.requestId = null; return; }
    if (p.requestId !== req.requestId) p.error.textContent = '';
    p.box.hidden = false;
    p.agentId = s.id;
    p.requestId = req.requestId;
    p.title.textContent = `Quer usar ${req.tool}`;
    p.target.textContent = req.text;
    p.desc.textContent = req.description || '';
    p.desc.hidden = !req.description;
    p.queued.textContent = req.queued ? `+${req.queued} pedido(s) na fila` : '';
    p.queued.hidden = !req.queued;
    p.remember.hidden = !req.canRemember;
  }

  updateChat(s) {
    const c = this.chat;
    if (c.agentId !== s.id) { c.agentId = s.id; c.input.value = ''; c.error.textContent = ''; c.fresh.checked = false; }
    const control = s.data.control;
    const canRun = this.getConfig().canRun;
    const canTalk = s.kind !== 'sub' && (control === 'live' || control === 'resumable');
    // Sessão do app/terminal: dá para continuar como cópia no mapa (a original não é tocada).
    c.forking = !canTalk && s.kind !== 'sub' && canRun;
    const showForm = canTalk || c.forking;
    c.input.hidden = !showForm;
    c.actions.hidden = !showForm;
    c.mode.hidden = !c.forking;
    c.copyRow.hidden = true;
    if (s.kind === 'sub') {
      c.note.textContent = 'Subagentes trabalham para o agente principal; fale com ele.';
      c.note.hidden = false;
      return;
    }
    if (c.forking) {
      // a cópia mais recente desta sessão que está no mapa (o servidor manda as mensagens para ela)
      const copy = [...this.crew.sprites.values()]
        .filter((o) => o.data.forkOf === s.id && !o.leaving)
        .sort((a, b) => (b.data.lastTs || 0) - (a.data.lastTs || 0))[0];
      c.copyId = copy?.id ?? null;
      c.copyRow.hidden = !copy;
      c.mode.hidden = !!copy && !c.fresh.checked;
      if (copy) {
        c.note.textContent = `Esta sessão foi aberta no app ou no terminal e já tem uma cópia no mapa, "${copy.data.name}". `
          + 'O que você enviar aqui vai para essa cópia, que guarda a conversa que você teve com ela.';
        c.input.placeholder = 'Mensagem para a cópia no mapa…';
        c.send.textContent = c.fresh.checked ? 'Criar cópia nova' : 'Enviar para a cópia';
      } else {
        c.note.textContent = 'Esta sessão foi aberta no app ou no terminal, então o mapa não escreve nela. '
          + 'Você pode continuá-la aqui como uma cópia: mesmo histórico, sessão nova. A original fica intacta.';
        c.input.placeholder = 'Primeira mensagem para a cópia…';
        c.send.textContent = 'Continuar no mapa';
      }
      c.note.hidden = false;
      c.hint.textContent = '';
      c.stop.hidden = true;
      return;
    }
    if (!canTalk) {
      c.note.textContent = 'Esta sessão foi aberta no app ou no terminal. Responda a ela por lá.';
      c.note.hidden = false;
      return;
    }
    c.note.hidden = true;
    c.input.placeholder = 'Mensagem para o agente… (/ lista os comandos, Enter envia, Shift+Enter quebra linha)';
    c.send.textContent = 'Enviar';
    const busy = ['working', 'thinking', 'waiting'].includes(s.data.status);
    c.hint.textContent = control === 'live' ? (busy ? 'trabalhando…' : 'conectado') : 'a sessão será retomada ao enviar';
    c.stop.hidden = !(control === 'live' && busy);
  }

  renderDetail() {
    const s = this.selected && this.crew.sprites.get(this.selected);
    if (!s) { this.detail.hidden = true; this.chat.agentId = null; return; }
    this.detail.hidden = false;
    this.updatePermission(s);
    this.updateChat(s);
    const d = s.data;
    const st = STATUS[d.status] || STATUS.idle;
    const head = el('div', 'detail-head');
    const name = el('div', 'detail-name', d.name);
    const close = el('button', 'icon-btn', '✕');
    close.title = 'Fechar';
    close.addEventListener('click', () => this.onSelect(null));
    head.append(name, close);
    const handoff = el('button', 'btn', 'Enviar a outro agente');
    handoff.type = 'button';
    handoff.addEventListener('click', () => this.onHandoff(s.id));

    const meta = el('div', 'detail-meta');
    const chip = el('span', 'chip', st.label);
    chip.style.borderColor = st.color;
    chip.style.color = st.color;
    meta.append(chip);
    meta.append(el('span', 'chip muted', d.kind === 'sub' ? `subagente${d.agentType ? ` / ${d.agentType}` : ''}` : 'sessão'));
    if (isSecurityAgent(d)) meta.append(el('span', 'chip security', 'segurança'));
    if (d.model) meta.append(el('span', 'chip muted', d.model.replace(/^claude-/, '')));
    if (d.control) meta.append(el('span', 'chip accent', d.control === 'live' ? 'do mapa, conectado' : 'do mapa'));
    const room = this.crew.rooms.get(d.roomId);
    const where = el('div', 'detail-where', room ? room.path : '');

    const follow = el('label', 'follow');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = this.follow;
    cb.addEventListener('change', () => { this.follow = cb.checked; this.onFollow(cb.checked); });
    follow.append(cb, document.createTextNode(' seguir com a câmera'));

    if (this.getConfig().canRun && s.kind !== 'sub') meta.append(handoff);

    const items = [];
    for (const act of [...s.log].reverse().slice(0, 60)) {
      const [icon, text] = describe(act);
      const li = el('li', `log-${act.kind}`);
      li.append(el('span', 'log-time', time(act.ts)), el('span', 'log-icon', icon), el('span', 'log-text', text));
      items.push(li);
    }
    if (!s.log.length) items.push(el('li', 'empty', 'Sem atividade registrada ainda.'));
    const keepScroll = this.lastDetailId === s.id ? this.logBox.scrollTop : 0;
    this.lastDetailId = s.id;
    this.detailTop.replaceChildren(head, meta, where, follow);
    this.logBox.replaceChildren(...items);
    this.logBox.scrollTop = keepScroll;
  }
}
