import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class Dependencies {
  constructor(office, dataDir) {
    this.office = office;
    this.file = path.join(dataDir, 'dependencies.json');
    this.items = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
    this.office.send({ t: 'dependencies', items: this.items });
  }

  blocked(id) {
    return this.items.some((item) => item.consumer === id && item.status !== 'released');
  }

  create({ consumer, provider, text }) {
    if (consumer === provider || !this.office.rooms.has(consumer) || !this.office.rooms.has(provider)) {
      throw new Error('Escolha duas salas diferentes.');
    }
    text = typeof text === 'string' ? text.trim() : '';
    if (!text || text.length > 1000) throw new Error('Informe o que está faltando, com até 1000 caracteres.');
    if (this.items.length >= 100) throw new Error('Remova dependências antigas antes de criar outra.');
    const waiting = this.items.filter((item) => item.status !== 'released');
    if (waiting.some((item) => item.consumer === consumer && item.provider === provider)) {
      throw new Error('Essas salas já têm uma dependência pendente.');
    }
    const pending = [provider];
    const seen = new Set();
    while (pending.length) {
      const next = pending.pop();
      if (next === consumer) throw new Error('Essa dependência criaria um ciclo.');
      if (seen.has(next)) continue;
      seen.add(next);
      pending.push(...waiting.filter((item) => item.consumer === next).map((item) => item.provider));
    }
    const item = { id: randomUUID(), consumer, provider, text, status: 'waiting' };
    this.items.push(item);
    this.save();
    return item;
  }

  update({ id, action, context }) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) throw new Error('Dependência não encontrada.');
    if (action === 'remove') this.items = this.items.filter((entry) => entry !== item);
    else if (action === 'ready' && item.status === 'waiting') {
      context = typeof context === 'string' ? context.trim() : '';
      if (!context || context.length > 3000) throw new Error('Descreva o que foi entregue, com até 3000 caracteres.');
      item.context = context;
      item.status = 'ready';
    } else if (action === 'release' && item.status === 'ready') item.status = 'released';
    else throw new Error('Ação inválida.');
    this.save();
    return item;
  }
}
