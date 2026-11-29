const get = (id) => document.getElementById(id);
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
};
const button = (text, fn) => {
  const element = node('button', text, 'btn');
  element.type = 'button';
  element.addEventListener('click', fn);
  return element;
};
const abbrev = (oid) => oid?.slice(0, 12);
const asRoom = (room) => room.isWorktree ? `${room.repo} / ${room.label}` : room.label;
const testConsent = () => window.confirm('Rodar scripts npm test deste repositório numa worktree temporária? Use apenas repositórios confiáveis.');

function fillRooms(select, rooms, placeholder) {
  select.replaceChildren(new Option(placeholder, ''), ...rooms.map((room) => new Option(asRoom(room), room.id)));
}
function logLine(container, check, current) {
  const label = check.passed ? 'Passou' : 'Falhou';
  container.append(node('p', [check.command, label, abbrev(check.commit), check.at && new Date(check.at).toLocaleString('pt-BR'), current === false && 'desatualizado'].filter(Boolean).join(' / ')));
  const details = node('details', '');
  details.append(node('summary', 'Saída do teste'), node('pre', check.output || 'Sem saída.', 'merge-stat'));
  container.append(details);
}

export function setupWorkflows({ post, getRooms, getAgents, openDiff, invalidate }) {
  const integration = get('office-integration');
  const integrationForm = get('integration-form');
  const first = get('integration-first');
  const second = get('integration-second');
  const integrationContent = get('integration-content');
  const integrationStatus = get('integration-status');
  const delivery = get('office-delivery');
  const deliveryContent = get('delivery-content');
  const deliveryStatus = get('delivery-status');
  const deliveryTest = get('delivery-test');
  const deliveryTestedDiff = get('delivery-tested-diff');
  const dependencyDialog = get('office-dependencies');
  const dependencyForm = get('dependencies-form');
  const dependencyStatus = get('dependencies-status');
  const dependencyContent = get('dependencies-content');
  let links = [];
  let rehearsal;
  let rehearsalStale = false;
  let integrationBusy = false;
  let integrationCheckPending = false;
  let deliveryId;
  let deliveryRoom;
  let deliveryBusy = false;
  let deliverySignature;
  let deliveryCheckPending = false;

  function recipients(select, roomIds) {
    const selection = select.value;
    const rooms = getRooms();
    const choices = [...getAgents().values()].filter(({ data, kind, leaving }) =>
      !leaving && kind !== 'sub' && roomIds.includes(data.roomId) && ['live', 'resumable'].includes(data.control) &&
      !['working', 'thinking', 'waiting'].includes(data.status));
    select.replaceChildren(new Option('Selecione um agente disponível', ''), ...choices.map((sprite) => {
      const room = rooms.get(sprite.data.roomId);
      return new Option(room ? `${sprite.data.name} / ${room.label}` : sprite.data.name, sprite.id);
    }));
    if (choices.some((sprite) => sprite.id === selection)) select.value = selection;
  }

  function addRehearsalHandoff(result) {
    const row = node('div', '', 'workflow-content');
    const target = node('select', '');
    const status = node('p', '', 'dialog-room');
    status.setAttribute('role', 'status');
    target.setAttribute('aria-label', 'Agente que receberá o resultado do ensaio');
    const refresh = () => recipients(target, result.rooms.map((room) => room.id));
    refresh();
    target.addEventListener('focus', refresh);
    const send = button('Encaminhar falha', async () => {
      if (!target.value) { status.textContent = 'Escolha um agente disponível.'; return; }
      if (!window.confirm('Enviar o resultado deste ensaio ao agente selecionado?')) return;
      const heading = result.conflict
        ? `Conflitos encontrados no ensaio: ${result.conflict.paths.join(', ')}`
        : 'npm test falhou no resultado combinado.';
      const text = [
        'Investigue esta falha no ensaio de integração. A base e os commits testados foram:',
        'Base: ' + result.base.head,
        ...result.rooms.map((room) => `${room.label}: ${room.head}`),
        heading,
        result.check?.output,
      ].filter(Boolean).join('\n').slice(0, 7500);
      send.disabled = true;
      const response = await post(`/api/agents/${encodeURIComponent(target.value)}/message`, { text });
      send.disabled = false;
      status.textContent = response.ok ? 'Resultado encaminhado.' : response.error;
    });
    row.append(target, send, status);
    integrationContent.append(row);
  }

  function updateSecond() {
    const rooms = getRooms();
    const main = rooms.get(first.value)?.mainRoot;
    fillRooms(second, [...rooms.values()].filter((room) => main && room.mainRoot === main && room.id !== first.value), 'Selecione a segunda sala');
  }
  function openIntegration() {
    if (integrationBusy) return;
    const previous = first.value;
    fillRooms(first, [...getRooms().values()].filter((room) => room.mainRoot), 'Selecione a primeira sala');
    if (rehearsal || previous) first.value = rehearsal?.rooms[0].id || previous;
    updateSecond();
    if (rehearsal) second.value = rehearsal.rooms[1].id;
    integration.showModal();
    refreshRehearsal();
  }
  get('integration-open').addEventListener('click', openIntegration);
  first.addEventListener('change', updateSecond);
  integrationForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (integrationBusy) return;
    const test = get('integration-test').checked;
    if (test && !testConsent()) return;
    integrationBusy = true;
    const submit = integrationForm.querySelector('button');
    submit.disabled = true;
    rehearsal = null;
    rehearsalStale = false;
    integrationContent.replaceChildren();
    integrationStatus.textContent = test ? 'Simulando merge e rodando testes…' : 'Simulando merge…';
    const response = await post('/api/integration', { roomIds: [first.value, second.value], test });
    integrationBusy = false;
    submit.disabled = false;
    if (!response.ok) { integrationStatus.textContent = response.error; return; }
    rehearsal = response.rehearsal;
    integrationStatus.textContent = rehearsal.conflict ? 'O Git encontrou conflitos.' : 'Merge simulado sem conflitos.';
    integrationContent.append(node('p', 'Base da pasta principal: ' + abbrev(rehearsal.base.head)));
    if (rehearsal.base.dirty) integrationContent.append(node('p', 'Alterações locais da pasta principal ficaram de fora.', 'muted'));
    for (const room of rehearsal.rooms) {
      const row = node('div', '', 'workflow-row');
      row.append(node('span', `${room.label} · ${abbrev(room.head)}${room.dirty ? ' · mudanças locais fora do ensaio' : ''}`));
      row.append(button('Ver diff', () => openDiff(room.id)));
      integrationContent.append(row);
    }
    if (rehearsal.conflict) {
      integrationContent.append(node('p', 'Conflito ao juntar ' + rehearsal.rooms.find((room) => room.id === rehearsal.conflict.roomId)?.label));
      const paths = node('ul', '');
      paths.append(...rehearsal.conflict.paths.map((file) => node('li', file)));
      integrationContent.append(paths);
    }
    if (rehearsal.check) logLine(integrationContent, rehearsal.check);
    else if (!rehearsal.conflict) integrationContent.append(node('p', 'Testes combinados não executados.', 'muted'));
    if (rehearsal.conflict || rehearsal.check?.passed === false) addRehearsalHandoff(rehearsal);
  });
  async function refreshRehearsal(force = false) {
    if ((!integration.open && !force) || !rehearsal || integrationCheckPending) return;
    const previous = rehearsal;
    integrationCheckPending = true;
    const response = await post('/api/integration', { roomIds: previous.rooms.map((room) => room.id), inspect: true });
    integrationCheckPending = false;
    if (rehearsal !== previous) return;
    if (!response.ok) { integrationStatus.textContent = 'Não foi possível confirmar se o ensaio continua atual.'; return; }
    rehearsalStale = response.base.head !== previous.base.head ||
      response.rooms.some((room, i) => room.head !== previous.rooms[i].head);
    if (rehearsalStale) {
      integrationStatus.textContent = 'Resultado desatualizado. Algum commit mudou. Faça outro ensaio.';
    } else integrationStatus.textContent = previous.conflict ? 'O Git encontrou conflitos.' : 'Merge simulado sem conflitos.';
  }

  async function loadDelivery(test = false) {
    if (!delivery.open || deliveryBusy || deliveryCheckPending) return;
    const id = deliveryId;
    deliveryCheckPending = true;
    deliveryBusy = test;
    if (test) {
      deliveryStatus.textContent = 'Rodando npm test na versão commitada…';
      deliveryTest.disabled = true;
    }
    const response = await post('/api/tasks/delivery', { id, test });
    deliveryBusy = deliveryCheckPending = false;
    if (id !== deliveryId || !delivery.open) return;
    if (!response.ok) {
      deliveryStatus.textContent = response.error;
      deliverySignature = null;
      deliveryTest.disabled = false;
      return;
    }
    const { task, version } = response;
    const signature = JSON.stringify([task, version]);
    if (deliverySignature === signature) return;
    deliverySignature = signature;
    deliveryRoom = task.roomId;
    deliveryTestedDiff.disabled = !task.verification?.base;
    deliveryStatus.textContent = `Versão atual: ${abbrev(version.head)}${version.dirty ? ' · mudanças locais pendentes' : ''}`;
    deliveryTest.disabled = version.dirty || task.status !== 'done' || task.review?.status === 'running';
    deliveryContent.replaceChildren(node('h3', task.title), node('p', task.text, 'task-review-text'));
    deliveryContent.append(node('h3', 'Execução'));
    deliveryContent.append(node('p', task.error || (task.status === 'done' ? 'Turno concluído.' : 'Turno ainda pendente.'), 'muted'));
    deliveryContent.append(node('h3', 'Testes'));
    if (task.verification) {
      logLine(deliveryContent, task.verification, task.verification.commit === version.head && !version.dirty);
      if (!task.verification.base) deliveryContent.append(node('p', 'Rode um novo teste para registrar o diff.', 'muted'));
    } else deliveryContent.append(node('p', 'Nenhuma verificação registrada.', 'muted'));
    deliveryContent.append(node('h3', 'Revisão'));
    const reviewLabels = { running: 'Em andamento', done: 'Concluída', failed: 'Falhou', skipped: 'Pulada' };
    if (task.review) {
      const revision = task.review.commit;
      const freshness = revision ? ` · ${abbrev(revision)}${revision !== version.head || version.dirty ? ' · desatualizada' : ''}`
        : ' · sem versão limpa vinculada';
      deliveryContent.append(node('p', (reviewLabels[task.review.status] || task.review.status) + freshness));
      if (task.review.text) deliveryContent.append(node('p', task.review.text, 'task-review-text'));
    } else deliveryContent.append(node('p', 'Nenhum parecer registrado.', 'muted'));
  }
  deliveryTest.addEventListener('click', () => {
    if (!testConsent()) return;
    deliverySignature = null;
    loadDelivery(true);
  });
  get('delivery-diff').addEventListener('click', () => { if (deliveryRoom) openDiff(deliveryRoom); });
  deliveryTestedDiff.addEventListener('click', () => { if (deliveryRoom) openDiff(deliveryRoom, deliveryId); });

  function renderDependencies() {
    if (!dependencyDialog.open) return;
    dependencyContent.replaceChildren();
    if (!links.length) dependencyContent.append(node('p', 'Nenhuma dependência registrada.', 'muted'));
    for (const item of links) {
      const rooms = getRooms();
      const consumer = rooms.get(item.consumer);
      const provider = rooms.get(item.provider);
      const card = node('article', '', 'task-card');
      card.dataset.dependency = item.id;
      const labels = { waiting: 'Aguardando entrega', ready: 'Aguardando revisão da entrega', released: 'Liberada' };
      card.append(node('h3', `${consumer ? asRoom(consumer) : 'Sala indisponível'} espera ${provider ? asRoom(provider) : 'sala indisponível'}`));
      card.append(node('p', labels[item.status], 'dialog-room'), node('p', item.text));
      if (item.status === 'waiting') {
        const context = node('textarea', '');
        context.maxLength = 3000;
        context.placeholder = 'Descreva o que foi entregue';
        context.setAttribute('aria-label', 'O que foi entregue');
        card.append(context, button('Marcar como entregue', () => updateDependency(item.id, 'ready', context.value)));
      } else if (item.status === 'ready') {
        const target = node('select', '');
        target.setAttribute('aria-label', 'Agente que receberá a entrega');
        const refreshTargets = () => recipients(target, [item.consumer]);
        refreshTargets();
        target.addEventListener('focus', refreshTargets);
        card.append(node('p', item.context, 'task-review-text'), target);
        const send = button('Encaminhar contexto', async () => {
          if (!target.value) { dependencyStatus.textContent = 'Escolha um agente disponível.'; return; }
          send.disabled = true;
          const response = await post('/api/dependencies/send', { id: item.id, agentId: target.value });
          dependencyStatus.textContent = response.ok ? 'Contexto encaminhado.' : response.error;
          send.disabled = false;
        });
        card.append(send);
        card.append(button('Liberar fila da sala', () => updateDependency(item.id, 'release')));
      } else card.append(node('p', item.context, 'task-review-text'));
      card.append(button('Remover dependência', () => updateDependency(item.id, 'remove')));
      dependencyContent.append(card);
    }
  }
  async function updateDependency(id, action, context) {
    const response = await post('/api/dependencies/update', { id, action, context });
    dependencyStatus.textContent = response.ok ? '' : response.error;
  }
  function openDependencies(id) {
    const rooms = [...getRooms().values()];
    fillRooms(get('dependency-consumer'), rooms, 'Selecione a sala');
    fillRooms(get('dependency-provider'), rooms, 'Selecione a sala');
    dependencyStatus.textContent = '';
    dependencyDialog.showModal();
    renderDependencies();
    if (id) {
      const card = [...dependencyContent.children].find((item) => item.dataset.dependency === id);
      card?.scrollIntoView({ block: 'nearest' });
      card?.querySelector('select')?.focus({ preventScroll: true });
    }
  }
  get('dependencies-open').addEventListener('click', () => openDependencies());
  dependencyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = dependencyForm.querySelector('button');
    submit.disabled = true;
    const response = await post('/api/dependencies/create', {
      consumer: get('dependency-consumer').value,
      provider: get('dependency-provider').value,
      text: get('dependency-text').value,
    });
    submit.disabled = false;
    dependencyStatus.textContent = response.ok ? 'Dependência registrada.' : response.error;
    if (response.ok) dependencyForm.reset();
  });
  setInterval(() => { refreshRehearsal(); loadDelivery(); }, 5000);

  return {
    openIntegration,
    openDependencies,
    refreshAttention: () => refreshRehearsal(true),
    attentionIssue() {
      if (!rehearsal) return null;
      if (rehearsalStale) return 'Os commits mudaram desde o último ensaio.';
      if (rehearsal.conflict) return 'O último ensaio encontrou conflitos.';
      if (rehearsal.check?.passed === false) return 'npm test falhou no último ensaio.';
      return null;
    },
    enable(enabled) { get('integration-open').hidden = get('dependencies-open').hidden = !enabled; },
    setDependencies(items) { links = items; renderDependencies(); invalidate(); },
    links() { return links.filter((item) => item.status !== 'released'); },
    openDelivery(task) {
      if (deliveryBusy || deliveryCheckPending) return;
      deliveryId = task.id;
      deliveryRoom = task.roomId;
      deliverySignature = null;
      deliveryStatus.textContent = 'Carregando entrega…';
      deliveryContent.replaceChildren();
      deliveryTest.disabled = true;
      deliveryTestedDiff.disabled = true;
      delivery.showModal();
      loadDelivery();
    },
  };
}
