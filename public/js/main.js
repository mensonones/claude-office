import { World, T, RW, RH, GAP } from './world.js';
import { buildStatic, drawDynamic, drawCharacter, drawCouchFront, drawEnvelope } from './art.js';
import { Crew } from './crew.js';
import { Panel, STATUS, gitSummary } from './ui.js';
import { View } from './view.js';
import { loadSprites } from './sprites.js';
import { setupReplay } from './replay.js';
import { setupAttention } from './attention.js';
import { setupWorkflows } from './workflows.js';
import { setupRadio, radioState } from './radio.js';
import { stackImage, onStackImage } from './stack.js';
import { lightAt, setupAmbience } from './ambience.js';
import { attachCommandMenu } from './commands.js';

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const statsEl = document.getElementById('stats');
const connEl = document.getElementById('conn');

const world = new World();
let staticLayer = buildStatic(world);
let dirty = true; // algo mudou e precisa ser desenhado já
const invalidate = () => { dirty = true; };

// Logos da stack: placa da sala (cor da tinta) e pôster na parede (cor da marca, na planta).
const PLAQUE_ICON = 12;
const PLAQUE_ICON_GAP = 6;
const PLAQUE_ICON_COLOR = '#e9ecf2';
const PLAQUE_STACK_MAX = 4; // logos na placa; o resto vira "+N"
let staticTimer = null;
const rebuildStaticSoon = () => {
  clearTimeout(staticTimer);
  staticTimer = setTimeout(() => { staticLayer = buildStatic(world); invalidate(); }, 150);
};
onStackImage(rebuildStaticSoon);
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

const replay = setupReplay(world, crew);

// ---------- ações que falam com o servidor ----------

async function post(url, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ...data, ok: true } : { ok: false, error: data.error || `Erro ${res.status}` };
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
  onMerge: (roomId) => openMerge(roomId),
  onDiff: (roomId) => openRoomDiff(roomId),
  onHandoff: (agentId) => openHandoff(agentId),
  onOpen: async (roomId, app) => {
    const res = await post('/api/rooms/open', { roomId, app });
    if (!res.ok) toast(res.error, 'error', 8000);
  },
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
  onListFolders: () => post('/api/folders', {}),
  onListCommands: listCommands,
  onSend: (id, text) => post(`/api/agents/${encodeURIComponent(id)}/message`, { text }),
  onStop: (id) => post(`/api/agents/${encodeURIComponent(id)}/stop`, {}),
  onFork: async (id, text, mode, fresh = false) => {
    const res = await post(`/api/agents/${encodeURIComponent(id)}/fork`, { text, mode, fresh });
    if (res.ok && res.reused) {
      // a sessão já tinha uma cópia: a mensagem foi para ela
      panel.select(res.agentId);
      invalidate();
      toast('Mensagem enviada para a cópia que já existe no mapa.');
    } else if (res.ok) {
      pendingRuns.add(res.tempId);
      toast('Criando a cópia da sessão no mapa…');
    }
    return res;
  },
  onPermission: (id, requestId, decision, remember) =>
    post(`/api/agents/${encodeURIComponent(id)}/permission`, { requestId, decision, remember }),
});

const workflows = setupWorkflows({
  post, getRooms: () => crew.rooms, getAgents: () => crew.sprites, openDiff: openRoomDiff, invalidate,
});

const attention = setupAttention({
  post, agents: () => crew.sprites, rooms: () => crew.rooms, workflows,
  openAgent(id) {
    const sprite = crew.sprites.get(id);
    if (!sprite) return;
    if (document.body.classList.contains('no-panel')) document.getElementById('toggle-panel').click();
    panel.onFocusRoom(sprite.data.roomId);
    panel.select(id);
    document.getElementById('panel').scrollTop = 0;
    document.querySelector('#panel .detail')?.scrollIntoView({ block: 'nearest' });
    invalidate();
  },
});

const taskBoard = document.getElementById('task-board');
const taskToggle = document.getElementById('toggle-tasks');
const taskStatus = document.getElementById('task-status');
const taskRoom = document.getElementById('task-room');
const taskForm = document.getElementById('task-form');
let taskTimer;
let taskSignature;

taskToggle.addEventListener('click', () => {
  taskRoom.replaceChildren(new Option('Selecione uma sala', ''));
  for (const room of crew.rooms.values()) taskRoom.add(new Option(room.label, room.id));
  taskStatus.textContent = '';
  taskSignature = '';
  taskBoard.showModal();
  refreshTasks();
  taskTimer = setInterval(refreshTasks, 2000);
});
taskBoard.addEventListener('close', () => clearInterval(taskTimer));

async function refreshTasks() {
  const [result, messages] = await Promise.all([
    post('/api/tasks/list', {}), post('/api/collaboration/inbox', {}),
  ]);
  if (!taskBoard.open) return;
  if (!result.ok) { taskStatus.textContent = result.error; return; }
  const signature = JSON.stringify([result.tasks, messages]);
  if (taskSignature === signature) return;
  taskSignature = signature;
  renderInbox(messages);
  const columns = document.getElementById('task-columns');
  columns.replaceChildren();
  for (const [status, title] of Object.entries({ queued: 'Na fila', working: 'Em andamento', attention: 'Precisa de atenção', done: 'Concluída' })) {
    const section = mergeEl('section', 'task-column');
    section.append(mergeEl('h3', null, title));
    const tasks = result.tasks.filter((task) => task.status === status);
    if (!tasks.length) section.append(mergeEl('p', 'muted', 'Sem tarefas'));
    for (const task of tasks) {
      const item = mergeEl('article', 'task-card');
      item.append(mergeEl('strong', null, task.title));
      item.append(mergeEl('p', 'muted', crew.rooms.get(task.roomId)?.label || 'Sala indisponível'));
      item.append(mergeEl('p', null, task.text));
      if (task.error) item.append(mergeEl('p', 'chat-error', task.error));
      if (task.review) {
        const labels = { running: 'Revisão em andamento', done: 'Revisão concluída', failed: 'Revisão falhou', skipped: 'Revisão não iniciada' };
        item.append(mergeEl('strong', null, labels[task.review.status]));
        if (task.review.text) item.append(mergeEl('p', 'task-review-text', task.review.text));
      }
      if (crew.rooms.get(task.roomId)?.mainRoot) item.append(mergeButton('Cartão de entrega', '', () => workflows.openDelivery(task)));
      if (status === 'attention') item.append(taskAction(task.id, 'retry', 'Recolocar na fila'));
      if (status !== 'working' && task.review?.status !== 'running') item.append(taskAction(task.id, 'remove', 'Remover'));
      section.append(item);
    }
    columns.append(section);
  }
}

function renderInbox(result) {
  const inbox = document.getElementById('task-inbox');
  inbox.replaceChildren();
  if (!result.ok) { inbox.append(mergeEl('p', 'chat-error', result.error)); return; }
  if (!result.inbox.length) inbox.append(mergeEl('p', 'muted', 'Nenhum pedido pendente.'));
  for (const item of result.inbox) {
    const card = mergeEl('article', 'task-card');
    card.append(mergeEl('strong', null, item.kind === 'review' ? 'Pedido de revisão' : 'Mensagem'));
    card.append(mergeEl('p', 'muted', `${item.sourceName} → ${item.targetName}${item.targetRoom ? ' / ' + item.targetRoom : ''}`));
    card.append(mergeEl('p', 'task-review-text', item.text));
    const actions = mergeEl('div', 'diff-controls');
    actions.append(inboxAction(item.id, 'send', 'Aprovar envio'), inboxAction(item.id, 'dismiss', 'Dispensar'));
    card.append(actions);
    inbox.append(card);
  }
}

function inboxAction(id, decision, label) {
  return mergeButton(label, '', async () => {
    const result = await post('/api/collaboration/resolve', { id, decision });
    taskStatus.textContent = result.ok ? '' : result.error;
    refreshTasks();
  });
}

function taskAction(id, action, label) {
  return mergeButton(label, '', async () => {
    const result = await post('/api/tasks/update', { id, action });
    taskStatus.textContent = result.ok ? '' : result.error;
    refreshTasks();
  });
}

taskForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = taskForm.querySelector('[type="submit"]');
  submit.disabled = true;
  const result = await post('/api/tasks', {
    roomId: taskRoom.value,
    title: document.getElementById('task-name').value,
    text: document.getElementById('task-text').value,
    autoReview: document.getElementById('task-review').checked,
  });
  submit.disabled = false;
  taskStatus.textContent = result.ok ? 'Tarefa adicionada.' : result.error;
  if (result.ok) { taskForm.reset(); refreshTasks(); }
});

const handoff = document.getElementById('agent-handoff');
const handoffTarget = document.getElementById('handoff-target');
const handoffError = document.getElementById('handoff-error');
const handoffSend = document.getElementById('handoff-send');
const handoffCancel = document.getElementById('handoff-cancel');
const handoffKind = document.getElementById('handoff-kind');
const handoffText = document.getElementById('handoff-text');
let handoffSource;

function canReceiveHandoff(sprite, sourceId) {
  return sprite && sprite.id !== sourceId && sprite.kind !== 'sub' && !sprite.leaving
    && ['live', 'resumable'].includes(sprite.data.control)
    && !['working', 'thinking', 'waiting'].includes(sprite.data.status);
}

function openHandoff(agentId) {
  const source = crew.sprites.get(agentId);
  if (!source) return;
  handoffSource = agentId;
  const room = crew.rooms.get(source.data.roomId);
  document.getElementById('handoff-source').textContent =
    room ? `${source.data.name} / ${room.label}` : source.data.name;
  handoffTarget.replaceChildren(new Option('Selecione um agente', ''));
  for (const sprite of crew.sprites.values()) {
    if (!canReceiveHandoff(sprite, agentId)) continue;
    const targetRoom = crew.rooms.get(sprite.data.roomId);
    handoffTarget.add(new Option(targetRoom ? `${sprite.data.name} / ${targetRoom.label}` : sprite.data.name, sprite.id));
  }
  const hasTarget = handoffTarget.options.length > 1;
  handoffKind.value = 'message';
  handoffText.value = '';
  handoffError.textContent = hasTarget ? '' : 'Nenhum outro agente do mapa está disponível. Inicie um agente ou aguarde o fim de um turno.';
  handoffTarget.disabled = !hasTarget;
  handoffSend.disabled = !hasTarget;
  handoff.showModal();
}

handoffCancel.addEventListener('click', () => handoff.close());
handoff.addEventListener('cancel', (event) => {
  if (handoffCancel.disabled) event.preventDefault();
});
document.getElementById('handoff-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const source = crew.sprites.get(handoffSource);
  const target = crew.sprites.get(handoffTarget.value);
  const text = handoffText.value.trim();
  if (!text) {
    handoffError.textContent = 'Escreva uma mensagem para enviar.';
    return;
  }
  if (!source || !canReceiveHandoff(target, handoffSource)) {
    handoffError.textContent = 'O destinatário ou a sessão de origem ficou indisponível. Abra a janela de novo para atualizar a lista.';
    return;
  }
  const room = crew.rooms.get(source.data.roomId);
  const context = [source.data.name, room?.label, room?.branch].filter(Boolean).join(' / ');
  const intro = handoffKind.value === 'review'
    ? 'Pedido de revisão enviado pelo usuário. Analise o trabalho descrito e responda com os achados, sem editar arquivos.'
    : 'Mensagem encaminhada pelo usuário.';
  handoffSend.disabled = true;
  handoffCancel.disabled = true;
  handoffError.textContent = 'Enviando…';
  const result = await post(`/api/agents/${encodeURIComponent(target.id)}/message`, {
    text: `${intro}\nOrigem: ${context}\n\n${text}`,
  });
  handoffSend.disabled = false;
  handoffCancel.disabled = false;
  if (!result.ok) {
    handoffError.textContent = result.error;
    return;
  }
  handoff.close();
  panel.select(target.id);
  invalidate();
  toast('Mensagem encaminhada.');
});

const diffDialog = document.getElementById('room-diff');
const diffStatus = document.getElementById('diff-status');
const diffContent = document.getElementById('diff-content');
const diffControls = diffDialog.querySelectorAll('[data-diff-scope]');
let diffRoomId;
let diffTaskId;
let diffRequest = 0;

function openRoomDiff(roomId, taskId = null) {
  const room = crew.rooms.get(roomId);
  if (!room) return;
  diffRoomId = roomId;
  diffTaskId = taskId;
  document.getElementById('diff-title').textContent = taskId ? 'Diff testado' : 'Diff da sala';
  document.getElementById('diff-room').textContent = room.label;
  for (const button of diffControls) button.hidden = Boolean(taskId);
  diffDialog.showModal();
  loadRoomDiff(taskId ? 'tested' : 'local');
}

for (const button of diffControls) {
  button.addEventListener('click', () => loadRoomDiff(button.dataset.diffScope));
}

async function loadRoomDiff(scope) {
  const request = ++diffRequest;
  for (const button of diffControls) {
    button.setAttribute('aria-pressed', String(button.dataset.diffScope === scope));
  }
  diffContent.replaceChildren();
  diffStatus.textContent = 'Carregando alterações…';
  const result = scope === 'tested'
    ? await post('/api/tasks/delivery', { id: diffTaskId, diff: true })
    : await post('/api/rooms/diff', { roomId: diffRoomId, scope });
  if (request !== diffRequest || !diffDialog.open) return;
  if (!result.ok || result.unavailable) {
    diffStatus.textContent = result.error || result.unavailable;
    return;
  }

  diffStatus.textContent = result.base ? `Comparação com ${result.base}` : '';
  for (const patch of result.patches) {
    if (!patch.text) continue;
    diffContent.append(mergeEl('h3', null, patch.label));
    const files = patch.text.split(/^diff --git /m).slice(1);
    for (const file of files) {
      const [name, ...lines] = file.replace(/\n$/, '').split('\n');
      const entry = mergeEl('details', 'diff-file');
      entry.append(mergeEl('summary', null, name));
      // Só cria as linhas quando o arquivo é aberto.
      entry.addEventListener('toggle', () => {
        if (!entry.open || entry.querySelector('pre')) return;
        const block = mergeEl('pre', 'diff-lines');
        const limit = 5000;
        for (const line of lines.slice(0, limit)) {
          const tone = line.startsWith('+++ ') || line.startsWith('--- ') ? null
            : line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-del' : null;
          block.append(mergeEl('span', tone, line + '\n'));
        }
        if (lines.length > limit) block.append('… Abra a sala no VS Code para ver o restante.');
        entry.append(block);
      });
      diffContent.append(entry);
    }
  }
  if (result.untracked?.length) {
    const list = mergeEl('ul', 'diff-untracked');
    for (const name of result.untracked) list.append(mergeEl('li', null, name));
    diffContent.append(mergeEl('h3', null, 'Arquivos novos (sem diff)'), list);
  }
  if (!diffContent.childElementCount) diffStatus.textContent = 'Nenhuma alteração nesta comparação.';
}

// Janela "Juntar na branch principal": prévia → confirmação → resultado.
const mergeDlg = document.getElementById('merge-room');
const mergeEl = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
function mergeView({ title, sub, nodes, buttons }) {
  document.getElementById('merge-title').textContent = title;
  document.getElementById('merge-sub').textContent = sub || '';
  document.getElementById('merge-content').replaceChildren(...nodes);
  document.getElementById('merge-actions').replaceChildren(...buttons);
  if (!mergeDlg.open) mergeDlg.showModal();
}
function mergeButton(text, cls, onClick) {
  const b = mergeEl('button', `btn ${cls || ''}`, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
const closeMerge = () => mergeDlg.close();
// Agente do mapa nesta sala, para pedir que resolva conflitos.
const roomAgent = (roomId) => [...crew.sprites.values()].find((s) => s.data.roomId === roomId && s.kind !== 'sub' && s.data.control && !s.leaving);

async function openMerge(roomId) {
  const room = crew.rooms.get(roomId);
  if (!room) return;
  mergeView({ title: 'Juntar na branch principal', sub: `${room.repo} / ${room.label}`, nodes: [mergeEl('p', 'dialog-note', 'Calculando o que entraria…')], buttons: [mergeButton('Fechar', '', closeMerge)] });
  const p = await post('/api/worktrees/merge-preview', { roomId });
  if (!p.ok) {
    mergeView({ title: 'Juntar na branch principal', sub: room.label, nodes: [mergeEl('p', 'merge-err', p.error)], buttons: [mergeButton('Fechar', '', closeMerge)] });
    return;
  }
  const nodes = [];
  const blockers = [];
  if (p.busy) blockers.push('Um agente ainda está trabalhando nesta sala. Espere ele terminar ou pare-o.');
  if (p.dirtyWorktree.length) blockers.push(`A worktree tem ${p.dirtyWorktree.length} alteração(ões) não commitada(s): ${p.dirtyWorktree.slice(0, 5).join(', ')}${p.dirtyWorktree.length > 5 ? '…' : ''}. Elas não entrariam no merge: faça commit antes (ou peça ao agente).`);
  if (p.dirtyMain.length) blockers.push(`A pasta principal (${p.target}) tem ${p.dirtyMain.length} alteração(ões) suas não commitada(s). Resolva lá antes de juntar.`);
  if (!p.total) blockers.push(`Não há nada para juntar: ${p.branch} não tem commits novos em relação a ${p.target}.`);
  for (const b of blockers) nodes.push(mergeEl('div', 'merge-warn', b));
  if (p.total) {
    const sec = mergeEl('div', 'merge-section');
    sec.append(mergeEl('h3', null, `${p.total} commit(s) que entram em ${p.target}`));
    const list = mergeEl('ul', 'merge-list');
    for (const c of p.commits) list.append(mergeEl('li', null, c));
    if (p.total > p.commits.length) list.append(mergeEl('li', null, `… e mais ${p.total - p.commits.length}`));
    sec.append(list);
    nodes.push(sec);
  }
  if (p.stat) {
    const sec = mergeEl('div', 'merge-section');
    sec.append(mergeEl('h3', null, 'Arquivos alterados'), mergeEl('pre', 'merge-stat', p.stat));
    nodes.push(sec);
  }
  nodes.push(mergeEl('p', 'dialog-note', `O merge acontece na pasta principal (${p.mainPath}). Se houver conflito, nada é alterado lá.`));
  const go = mergeButton(`Juntar em ${p.target}`, 'primary', () => doMerge(roomId, go));
  go.disabled = blockers.length > 0;
  mergeView({ title: 'Juntar na branch principal', sub: `${p.branch} → ${p.target}`, nodes, buttons: [mergeButton('Cancelar', '', closeMerge), go] });
}

async function doMerge(roomId, btn) {
  const room = crew.rooms.get(roomId);
  btn.disabled = true;
  btn.textContent = 'Juntando…';
  const r = await post('/api/worktrees/merge', { roomId });
  if (!r.ok) {
    mergeView({ title: 'Não deu para juntar', sub: room?.label, nodes: [mergeEl('p', 'merge-err', r.error)], buttons: [mergeButton('Fechar', '', closeMerge)] });
    return;
  }
  if (r.conflicts) {
    const agent = roomAgent(roomId);
    const nodes = [
      mergeEl('p', 'merge-err', `Conflito ao juntar ${r.branch} em ${r.target}. O merge foi desfeito: ${r.target} continua exatamente como estava.`),
      mergeEl('div', 'merge-section'),
    ];
    nodes[1].append(mergeEl('h3', null, 'Arquivos em conflito'), mergeEl('pre', 'merge-stat', r.conflicts.join('\n')));
    nodes.push(mergeEl('p', 'dialog-note', `O caminho comum é juntar ${r.target} dentro da worktree, resolver os conflitos lá e tentar de novo.`));
    const buttons = [mergeButton('Fechar', '', closeMerge)];
    if (agent) {
      buttons.push(mergeButton('Pedir ao agente da sala', 'primary', async () => {
        const text = `Faça merge da branch ${r.target} nesta branch (${r.branch}) e resolva os conflitos em: ${r.conflicts.join(', ')}. Rode os testes, faça commit quando terminar e me diga o que decidiu em cada conflito.`;
        const res = await post(`/api/agents/${encodeURIComponent(agent.id)}/message`, { text });
        closeMerge();
        if (res.ok) { panel.select(agent.id); toast(`Pedi a "${agent.data.name}" para resolver os conflitos.`); }
        else toast(res.error, 'error', 9000);
      }));
    }
    mergeView({ title: 'Conflito', sub: `${r.branch} → ${r.target}`, nodes, buttons });
    return;
  }
  const nodes = [mergeEl('p', 'merge-ok', `${r.total} commit(s) de ${r.branch} entraram em ${r.target}.`)];
  if (r.output) nodes.push(mergeEl('pre', 'merge-stat', r.output.split('\n').slice(0, 20).join('\n')));
  nodes.push(mergeEl('p', 'dialog-note', 'Se o trabalho desta sala acabou, você pode remover a worktree (a branch continua existindo).'));
  mergeView({
    title: 'Juntado',
    sub: `${r.branch} → ${r.target}`,
    nodes,
    buttons: [
      mergeButton('Remover a worktree', '', async () => {
        const res = await post('/api/worktrees/remove', { roomId });
        closeMerge();
        toast(res.ok ? 'Worktree removida.' : res.error, res.ok ? 'info' : 'error', res.ok ? 4000 : 9000);
      }),
      mergeButton('Fechar', 'primary', closeMerge),
    ],
  });
}

// Comandos do Claude Code numa sala, para o menu do "/".
function listCommands(roomId) { return post('/api/commands', { roomId }); }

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
attachCommandMenu(document.getElementById('new-room-prompt'), {
  getRoomId: () => roomDlgBase, fetcher: listCommands, enabled: () => !!config?.canRun,
});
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
  document.getElementById('new-agent-room').textContent = room.isWorktree ? `${room.repo} / ${room.label} / ${room.path}` : room.path;
  document.getElementById('new-agent-error').textContent = '';
  dlg.showModal();
  document.getElementById('new-agent-prompt').focus();
}
attachCommandMenu(document.getElementById('new-agent-prompt'), {
  getRoomId: () => dlgRoom, fetcher: listCommands, enabled: () => !!config?.canRun,
});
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
  cam.z = Math.min(maxZoom, a.w / (b.w * T), a.h / (b.h * T));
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
document.getElementById('rooms-open').addEventListener('click', () => {
  if (document.body.classList.contains('no-panel')) document.getElementById('toggle-panel').click();
  panel.openFilters();
});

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

const theme = getComputedStyle(document.documentElement);
const color = (name) => theme.getPropertyValue(`--color-${name}`).trim();
const font = (size, weight = 400) => `${weight} ${size}px ${theme.getPropertyValue('--font-body').trim()}`;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const BUBBLE = {
  say: { bg: color('paper-2'), fg: color('ink'), font: font(12) },
  think: { bg: color('paper-3'), fg: color('accent'), font: font(12) },
  tool: { bg: color('paper-2'), fg: color('ink-2'), font: font(11) },
  prompt: { bg: color('paper-2'), fg: color('accent-2'), font: font(12) },
  wait: { bg: color('accent-2'), fg: color('on-amber'), font: font(12, 800) },
  error: { bg: color('paper-2'), fg: color('error'), font: font(12) },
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
  ctx.strokeStyle = color('ink-rule');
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

function drawDependencyLinks() {
  ctx.save();
  ctx.lineWidth = 2;
  for (const link of workflows.links()) {
    const consumer = world.byId.get(link.consumer);
    const provider = world.byId.get(link.provider);
    if (!consumer || !provider) continue;
    const [x, y] = toScreen((consumer.ox + RW / 2) * T, (consumer.oy + RH) * T);
    const [endX, endY] = toScreen((provider.ox + RW / 2) * T, (provider.oy + RH) * T);
    const bend = Math.min(45, Math.hypot(endX - x, endY - y) / 3);
    const midX = (x + endX) / 2 + (Math.abs(endX - x) < 20 ? bend : 0);
    const midY = (y + endY) / 2 + bend;
    ctx.strokeStyle = link.status === 'ready' ? color('accent') : color('accent-2');
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(midX, midY, endX, endY);
    ctx.stroke();
    ctx.setLineDash([]);
    const angle = Math.atan2(endY - midY, endX - midX);
    ctx.beginPath();
    ctx.moveTo(endX - 8 * Math.cos(angle - 0.5), endY - 8 * Math.sin(angle - 0.5));
    ctx.lineTo(endX, endY);
    ctx.lineTo(endX - 8 * Math.cos(angle + 0.5), endY - 8 * Math.sin(angle + 0.5));
    ctx.stroke();
  }
  ctx.restore();
}

function drawOverlay(t) {
  drawDependencyLinks();
  // placas das salas
  for (const room of world.rooms) {
    const [sx, sy] = toScreen((room.ox + RW / 2) * T, room.oy * T);
    const title = room.isWorktree ? `⎇ ${room.label}` : room.label;
    const sub = room.isWorktree ? room.repo : room.branch || '';
    const g = gitSummary(room.git);
    const gitText = g ? g.short : '';
    const sep = sub && gitText ? '  ' : '';
    // logos da stack ao lado do nome da sala
    const icons = (room.stack || []).slice(0, PLAQUE_STACK_MAX).map((slug) => stackImage(slug, PLAQUE_ICON_COLOR)).filter(Boolean);
    const extra = Math.max(0, (room.stack?.length || 0) - PLAQUE_STACK_MAX);
    ctx.font = font(11);
    const moreText = extra ? `+${extra}` : '';
    const wMore = extra ? 4 + ctx.measureText(moreText).width : 0;
    const iconsW = icons.length ? PLAQUE_ICON_GAP + icons.length * PLAQUE_ICON + (icons.length - 1) * 4 + wMore : 0;
    ctx.font = font(13, 800);
    const wTitle = ctx.measureText(title).width;
    const w1 = wTitle + iconsW;
    ctx.font = font(11);
    const wSub = sub ? ctx.measureText(sub + sep).width : 0;
    const wGit = gitText ? ctx.measureText(gitText).width : 0;
    const w2 = wSub + wGit;
    const w = Math.max(w1, w2) + 20;
    const h = sub || gitText ? 34 : 22;
    const x = sx - w / 2, y = sy - h - 4;
    ctx.fillStyle = color('paper-2');
    roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = color('ink');
    ctx.font = font(13, 800);
    const tx = sx - w1 / 2;
    ctx.fillText(title, tx, y + 4);
    icons.forEach((img, i) => {
      ctx.drawImage(img, tx + wTitle + PLAQUE_ICON_GAP + i * (PLAQUE_ICON + 4), y + 4, PLAQUE_ICON, PLAQUE_ICON);
    });
    if (moreText && icons.length) {
      ctx.font = font(11);
      ctx.fillStyle = color('muted');
      ctx.fillText(moreText, tx + wTitle + PLAQUE_ICON_GAP + icons.length * (PLAQUE_ICON + 4), y + 5);
    }
    if (sub || gitText) {
      ctx.font = font(11);
      const x0 = sx - w2 / 2;
      ctx.fillStyle = color('muted');
      if (sub) ctx.fillText(sub + sep, x0, y + 19);
      if (gitText) {
        ctx.fillStyle = { dirty: color('accent-2'), ahead: color('success'), clean: color('muted') }[g.tone];
        ctx.fillText(gitText, x0 + wSub, y + 19);
      }
    }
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
      ctx.font = font(11, selected ? 800 : 400);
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
      const bounce = reduceMotion.matches ? 0 : Math.sin(t * 6) * 3;
      ctx.font = 'bold 18px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#3a2a00';
      ctx.lineWidth = 3;
      ctx.strokeText('!', hx - 3, hy - 22 + bounce);
      ctx.fillText('!', hx - 3, hy - 22 + bounce);
    } else if (!reduceMotion.matches && st === 'idle' && Date.now() - (s.data.lastTs || 0) > 60_000 && !s.bubble) {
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
    ctx.fillStyle = color('muted');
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

// Notas do rádio só se movem sem "movimento reduzido"; com ele, ficam paradas e o mapa segue econômico.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
window.addEventListener('radio-change', () => invalidate());

function lively() {
  if (dirty || panel.follow || crew.particles.length) return true;
  if (radioState.status === 'playing' && !reducedMotion.matches) return true;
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
  if (!lively() && now - lastDraw < CALM_INTERVAL_MS) {
    requestAnimationFrame(frame);
    return;
  }
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const t = now / 1000;
  crew.update(dt);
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
  ctx.fillStyle = color('stage');
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, -cam.x * cam.z * dpr, -cam.y * cam.z * dpr);
  ctx.imageSmoothingEnabled = false;
  if (world.rooms.length) ctx.drawImage(staticLayer, 0, 0);
  const onstage = [...crew.sprites.values()].filter((s) => !s.offstage);
  const busy = new Set(onstage.filter((s) => !s.leaving).map((s) => s.data.roomId));
  drawDynamic(ctx, world, t, busy, { playing: radioState.status === 'playing', still: reducedMotion.matches });
  const sprites = onstage.sort((a, b) => a.y - b.y);
  for (const s of sprites) drawCharacter(ctx, s, t, { still: reduceMotion.matches });
  for (const room of world.rooms) drawCouchFront(ctx, room);
  for (const p of crew.particles) drawEnvelope(ctx, p);

  const light = lightAt();
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = light.strength;
  ctx.fillStyle = light.tint;
  if (world.rooms.length) ctx.fillRect(0, 0, world.w * T, world.h * T);
  ctx.restore();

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
  statsEl.replaceChildren(...parts.map((part) => {
    const label = document.createElement('span');
    label.textContent = part;
    return label;
  }));
  statsEl.classList.toggle('alert', count('waiting') > 0);
}

// ---------- uso do plano ----------

const usageEl = document.getElementById('usage');
function renderUsage(u) {
  if (!u || (!u.fiveHour && !u.week)) { usageEl.hidden = true; return; }
  const hm = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const day = (ms) => new Date(ms).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const item = (label, w, when) => {
    if (!w) return null;
    const pct = Math.round(w.used * 100);
    const box = document.createElement('span');
    box.className = 'usage-item';
    const bar = document.createElement('span');
    bar.className = `usage-bar${pct >= 95 ? ' high' : pct >= 80 ? ' warn' : ''}`;
    const fill = document.createElement('i');
    fill.style.width = `${Math.min(100, pct)}%`;
    bar.append(fill);
    box.append(document.createTextNode(`${label} ${pct}%`), bar);
    box.title = `${label}: ${pct}% usado${w.resetsAt ? `, renova ${when(w.resetsAt)}` : ''}`;
    return box;
  };
  const parts = [item('5h', u.fiveHour, hm), item('semana', u.week, day)].filter(Boolean);
  usageEl.replaceChildren(...parts);
  usageEl.title = `Uso do seu plano do Claude, informado pelo CLI na última resposta de um agente do mapa (${hm(u.updatedAt)}).`;
  usageEl.hidden = false;
}

// ---------- notificações do sistema ----------
// Avisa quando um agente termina o turno ou fica esperando você, só se o mapa não estiver em foco.

const notifyBtn = document.getElementById('toggle-notify');
let notifyOn = localStorage.getItem('claude-office:notify') === '1' && window.Notification?.permission === 'granted';
const lastStatus = new Map();
function setNotify(on) {
  notifyOn = on;
  notifyBtn.setAttribute('aria-pressed', String(on));
  localStorage.setItem('claude-office:notify', on ? '1' : '0');
}
setNotify(notifyOn);
notifyBtn.addEventListener('click', async () => {
  if (!window.Notification) { toast('Este navegador não tem notificações do sistema.', 'error'); return; }
  if (notifyOn) { setNotify(false); return; }
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm === 'granted') { setNotify(true); toast('Notificações ligadas: aviso quando um agente terminar ou precisar de você.'); }
  else toast('O navegador bloqueou as notificações para esta página.', 'error');
});

function watchStatus(agentId, status) {
  const prev = lastStatus.get(agentId);
  lastStatus.set(agentId, status);
  if (!notifyOn || !prev || prev === status || (document.hasFocus() && !document.hidden)) return;
  const s = crew.sprites.get(agentId);
  if (!s || s.kind === 'sub') return;
  let body = null;
  if (status === 'waiting') body = s.data.permission ? `Quer usar ${s.data.permission.tool}: ${s.data.permission.text}` : (s.data.statusText || 'Esperando você');
  else if (status === 'idle' && (prev === 'working' || prev === 'thinking')) body = 'Terminou o que estava fazendo.';
  if (!body) return;
  const n = new Notification(s.data.name, { body, tag: `claude-office-${agentId}` });
  n.onclick = () => { window.focus(); panel.select(agentId); invalidate(); n.close(); };
}

// Aviso quando um agente do mapa pede permissão e você está olhando outro.
const seenPermissions = new Set();
function notifyPermission(agent) {
  const req = agent.permission;
  if (!req || seenPermissions.has(req.requestId)) return;
  seenPermissions.add(req.requestId);
  if (panel.selected !== agent.id) toast(`${agent.name} quer usar ${req.tool}. Clique no agente para responder.`, 'info', 8000);
}

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => { connEl.textContent = config.demo ? 'demonstração ao vivo' : 'ao vivo'; connEl.className = 'conn on'; };
  es.onerror = () => { connEl.textContent = 'reconectando…'; connEl.className = 'conn off'; };
  es.onmessage = (e) => {
    invalidate();
    const ev = JSON.parse(e.data);
    switch (ev.t) {
      case 'snapshot':
        config = ev.config || config;
        taskToggle.hidden = !config.canRun;
        workflows.enable(config.canRun);
        attention.enable(config.canRun);
        workflows.setDependencies(ev.dependencies || []);
        connEl.textContent = config.demo ? 'demonstração ao vivo' : 'ao vivo';
        document.getElementById('window').textContent = `sessões das últimas ${config.hours}h`;
        crew.reset(ev);
        replay.capture();
        renderUsage(ev.usage);
        for (const a of ev.agents) lastStatus.set(a.id, a.status);
        break;
      case 'usage': renderUsage(ev.usage); break;
      case 'dependencies': workflows.setDependencies(ev.items); attention.refresh(); break;
      case 'collaboration-pending':
        attention.refresh();
        if (taskBoard.open) refreshTasks();
        else toast('Um agente enviou um pedido para aprovação em Tarefas.');
        break;
      case 'collaboration-sent': {
        const from = crew.sprites.get(ev.from);
        const to = crew.sprites.get(ev.to);
        if (from && to && !from.offstage && !to.offstage && !reduceMotion.matches) crew.envelope(from, to);
        break;
      }
      case 'room': {
        // a stack muda o pôster da parede, que mora na planta pré-desenhada
        const before = JSON.stringify(crew.rooms.get(ev.room.id)?.stack || []);
        crew.room(ev.room);
        if (JSON.stringify(ev.room.stack || []) !== before) rebuildStaticSoon();
        break;
      }
      case 'room-remove': crew.roomRemove(ev.id); break;
      case 'agent':
        crew.agent(ev.agent, ev.log);
        notifyPermission(ev.agent);
        watchStatus(ev.agent.id, ev.agent.status);
        break;
      case 'agent-remove': crew.remove(ev.id); break;
      case 'act': crew.act(ev.agentId, ev.act, ev.status); if (ev.status) watchStatus(ev.agentId, ev.status); break;
      case 'status': crew.status(ev.agentId, ev.status, ev.text); watchStatus(ev.agentId, ev.status); break;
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
setupAmbience(document.getElementById('office-light'));
setupRadio();
loadSprites().finally(() => {
  staticLayer = buildStatic(world);
  connect();
});
resize();
panel.render();
updateStats();
window.__office = { crew, world, cam, STATUS };
