import { randomUUID } from 'node:crypto';

export class Collaboration {
  constructor(office, runner) {
    this.office = office;
    this.runner = runner;
    this.pending = new Map();
  }

  peers(sourceId) {
    return [...this.office.agents.values()]
      .filter((agent) => agent.id !== sourceId && this.runner.controlOf(agent.id))
      .map(({ id, name, roomId, status }) => ({
        id, name, status, room: this.office.rooms.get(roomId)?.label,
      }));
  }

  inbox() {
    for (const [id, item] of this.pending) {
      if (Date.now() - item.created > 3600_000) this.pending.delete(id);
    }
    return [...this.pending.values()];
  }

  call(source, name, args) {
    if (name === 'listar_colegas') return { agents: this.peers(source.sessionId) };
    if (!['enviar_mensagem', 'pedir_revisao'].includes(name)) throw new Error('Ferramenta desconhecida.');
    const text = typeof args?.text === 'string' ? args.text.trim() : '';
    const target = this.peers(source.sessionId).find((agent) => agent.id === args?.agentId);
    if (!text || text.length > 4000 || !target) throw new Error('Informe um colega disponível e um texto de até 4000 caracteres.');
    if (this.inbox().length >= 50) throw new Error('A caixa de entrada do escritório está cheia.');
    const id = randomUUID();
    const item = {
      id, sourceId: source.sessionId, sourceName: source.name, targetId: target.id, targetName: target.name, targetRoom: target.room,
      kind: name === 'pedir_revisao' ? 'review' : 'message', text, created: Date.now(),
    };
    this.pending.set(id, item);
    this.office.send({ t: 'collaboration-pending' });
    return { id, status: 'aguardando aprovação do usuário' };
  }

  async resolve(id, decision) {
    this.inbox();
    const item = this.pending.get(id);
    if (!item || item.sending) throw new Error('Pedido indisponível.');
    if (decision === 'dismiss') {
      this.pending.delete(id);
      return;
    }
    if (decision !== 'send') throw new Error('Decisão inválida.');
    const live = this.runner.runs.get(item.targetId);
    if (live?.busy || live?.closing) throw new Error('O destinatário está ocupado. Tente novamente no fim do turno.');
    item.sending = true;
    try {
      const intro = item.kind === 'review'
        ? 'Pedido de revisão aprovado pelo usuário. Revise o trabalho descrito e apresente seus achados sem editar arquivos.'
        : 'Mensagem entre agentes aprovada pelo usuário.';
      await this.runner.message(item.targetId, `${intro}\nOrigem: ${item.sourceName}\n\n${item.text}`);
      this.pending.delete(id);
      this.office.send({ t: 'collaboration-sent', from: item.sourceId, to: item.targetId });
    } finally {
      item.sending = false;
    }
  }
}
