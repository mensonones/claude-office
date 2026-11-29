const get = (id) => document.getElementById(id);

function element(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function setupAttention({ post, agents, rooms, workflows, openAgent }) {
  const toggle = get('attention-open');
  const dialog = get('office-attention');
  const list = get('attention-list');
  const status = get('attention-status');
  let request = 0;
  let timer;
  let signature;

  function action(label, fn) {
    const button = element('button', label, 'btn');
    button.type = 'button';
    button.addEventListener('click', () => fn(button));
    return button;
  }

  function go(fn) {
    dialog.close();
    fn();
  }

  function row(title, description, ...actions) {
    const card = element('article', '', 'task-card');
    card.append(element('h3', title), element('p', description, 'task-review-text'));
    const controls = element('div', '', 'diff-controls');
    controls.append(...actions);
    card.append(controls);
    return card;
  }

  async function resolve(button, id, decision) {
    button.disabled = true;
    const result = await post('/api/collaboration/resolve', { id, decision });
    button.disabled = false;
    status.textContent = result.ok ? '' : result.error;
    refresh();
  }

  async function refresh() {
    if (!dialog.open) return;
    const current = ++request;
    const [messages] = await Promise.all([post('/api/collaboration/inbox', {}), workflows.refreshAttention()]);
    if (!dialog.open || current !== request) return;
    const waiting = [...agents().values()]
      .filter((sprite) => !sprite.leaving && sprite.kind !== 'sub' && (sprite.data.permission || sprite.data.status === 'waiting'))
      .map((sprite) => ({
        id: sprite.id,
        name: sprite.data.name,
        room: rooms().get(sprite.data.roomId)?.label,
        text: sprite.data.permission?.text || sprite.data.statusText || 'Esperando sua resposta.',
        controlled: Boolean(sprite.data.permission),
      }));
    const deliveries = workflows.links().filter((item) => item.status === 'ready');
    const rehearsal = workflows.attentionIssue();
    const next = JSON.stringify([waiting, messages, deliveries, rehearsal]);
    if (next === signature) return;
    signature = next;
    list.replaceChildren();
    for (const item of waiting) {
      const title = (item.controlled ? 'Permissão' : 'Agente esperando') + ' / ' + item.name;
      list.append(row(title, [item.room, item.text].filter(Boolean).join('\n'),
        action('Abrir agente', () => go(() => openAgent(item.id)))));
    }
    for (const item of messages.inbox || []) {
      const title = item.kind === 'review' ? 'Pedido de revisão' : 'Mensagem para aprovar';
      list.append(row(title, `${item.sourceName} → ${item.targetName}\n\n${item.text}`,
        action('Aprovar envio', (button) => resolve(button, item.id, 'send')),
        action('Dispensar', (button) => resolve(button, item.id, 'dismiss'))));
    }
    for (const item of deliveries) {
      const destination = rooms().get(item.consumer)?.label || 'Sala indisponível';
      list.append(row('Dependência entregue / ' + destination, `${item.text}\n\n${item.context}`,
        action('Revisar entrega', () => go(() => workflows.openDependencies(item.id)))));
    }
    if (rehearsal) {
      list.append(row('Ensaio de integração', rehearsal,
        action('Abrir ensaio', () => go(workflows.openIntegration))));
    }
    if (!messages.ok) list.append(element('p', messages.error, 'chat-error'));
    if (!list.childElementCount) list.append(element('p', 'Nada precisa de você por enquanto.', 'muted'));
  }

  toggle.addEventListener('click', () => {
    signature = null;
    status.textContent = '';
    list.replaceChildren(element('p', 'Carregando…', 'muted'));
    dialog.showModal();
    refresh();
    timer = setInterval(refresh, 5000);
  });
  dialog.addEventListener('close', () => {
    request++;
    clearInterval(timer);
  });
  return { enable(enabled) { toggle.hidden = !enabled; }, refresh };
}
