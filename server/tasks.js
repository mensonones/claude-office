import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class Tasks {
  constructor(office, runner, dataDir) {
    this.office = office;
    this.runner = runner;
    this.file = path.join(dataDir, 'tasks.json');
    this.items = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    for (const task of this.items) {
      if (task.status !== 'working') continue;
      task.status = 'attention';
      task.error = 'O servidor foi reiniciado durante o turno. Confira o trabalho antes de recolocar a tarefa na fila.';
    }
    this.save();
    const timer = setInterval(() => this.dispatch(), 2000);
    timer.unref();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.items, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  create({ roomId, title, text }) {
    if (!this.office.rooms.has(roomId)) throw new Error('Sala não encontrada.');
    title = String(title ?? '').trim();
    text = String(text ?? '').trim();
    if (!title || title.length > 100 || !text || text.length > 4000) throw new Error('Informe um título de até 100 caracteres e uma tarefa de até 4000.');
    if (this.items.length >= 250) throw new Error('Remova tarefas arquivadas para liberar espaço.');
    const task = { id: randomUUID(), roomId, title, text, status: 'queued' };
    this.items.push(task);
    this.save();
    return task;
  }

  update(id, action) {
    const task = this.items.find((item) => item.id === id);
    if (!task || task.status === 'working') throw new Error('Tarefa indisponível.');
    if (action === 'remove') this.items = this.items.filter((item) => item !== task);
    else if (action === 'retry' && task.status === 'attention') {
      task.status = 'queued';
      delete task.error;
    } else throw new Error('Ação inválida.');
    this.save();
  }

  dispatch() {
    for (const run of this.runner.runs.values()) {
      if (run.busy || run.closing || !run.child.stdin.writable) continue;
      const task = this.items.find((item) => item.status === 'queued' && item.roomId === run.roomId);
      if (!task) continue;
      task.status = 'working';
      task.agentId = run.sessionId;
      this.save();
      this.runner.send(run, `Tarefa do quadro: ${task.title}\n\n${task.text}`, (outcome) => {
        task.status = outcome.ok ? 'done' : 'attention';
        task.error = outcome.ok ? undefined : 'O turno foi interrompido ou falhou. Confira a sessão antes de tentar de novo.';
        this.save();
      });
    }
  }
}
