import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { roomDiff } from './git.js';
import { version } from './integration.js';

export class Tasks {
  constructor(office, runner, dataDir, dependencies) {
    this.office = office;
    this.runner = runner;
    this.dependencies = dependencies;
    this.file = path.join(dataDir, 'tasks.json');
    this.items = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    for (const task of this.items) {
      if (task.review?.status === 'running') task.review = { status: 'failed', text: 'Revisão interrompida pelo reinício.' };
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

  create({ roomId, title, text, autoReview }) {
    if (!this.office.rooms.has(roomId)) throw new Error('Sala não encontrada.');
    title = String(title ?? '').trim();
    text = String(text ?? '').trim();
    if (!title || title.length > 100 || !text || text.length > 4000) throw new Error('Informe um título de até 100 caracteres e uma tarefa de até 4000.');
    if (this.items.length >= 250) throw new Error('Remova tarefas arquivadas para liberar espaço.');
    const task = { id: randomUUID(), roomId, title, text, status: 'queued', autoReview: autoReview === true };
    this.items.push(task);
    this.save();
    return task;
  }

  update(id, action) {
    const task = this.items.find((item) => item.id === id);
    if (!task || task.status === 'working' || task.review?.status === 'running') throw new Error('Tarefa indisponível.');
    if (action === 'remove') this.items = this.items.filter((item) => item !== task);
    else if (action === 'retry' && task.status === 'attention') {
      task.status = 'queued';
      delete task.error;
    } else throw new Error('Ação inválida.');
    this.save();
  }

  async review(task) {
    let reviewedCommit;
    const finish = (status, text) => {
      task.review = { status, text, commit: reviewedCommit };
      this.save();
    };
    try {
      const room = this.office.rooms.get(task.roomId);
      if (!room?.mainRoot) return finish('skipped', 'A sala não tem um repositório Git disponível.');
      const before = await version(room.path);
      const [local, commits] = await Promise.all([roomDiff(room, 'local'), roomDiff(room, 'commits')]);
      const after = await version(room.path);
      if (!before.dirty && !after.dirty && before.head === after.head) reviewedCommit = before.head;
      const patches = [...local.patches, ...(commits.patches || [])].filter((patch) => patch.text);
      const diff = patches.map((patch) => `### ${patch.label}\n${patch.text}`).join('\n');
      const files = local.untracked.join('\n');
      if (!diff && !files) return finish('skipped', 'Nenhuma alteração Git disponível para revisar.');
      if (diff.length + files.length > 30_000) return finish('skipped', 'O conjunto de alterações é grande demais para a revisão automática.');
      const prompt = [
        'Faça uma revisão somente leitura das mudanças abaixo. Priorize bugs e regressões com evidência. Não altere arquivos.',
        `Tarefa: ${task.title}\n${task.text}`,
        commits.unavailable || `Comparação de commits: ${commits.base}`,
        files ? `Arquivos novos sem diff:\n${files}` : '',
        diff,
      ].filter(Boolean).join('\n\n');
      this.runner.start({ roomId: task.roomId, prompt, name: `Revisão: ${task.title}`, mode: 'plan', review: true }, ({ ok, result }) =>
        finish(ok ? 'done' : 'failed', String(result || (ok ? 'Revisão concluída. Veja a sessão do revisor.' : 'O turno de revisão falhou.')).slice(0, 8000)));
    } catch (error) {
      finish('failed', error.message);
    }
  }

  dispatch() {
    for (const run of this.runner.runs.values()) {
      if (this.dependencies?.blocked(run.roomId)) continue;
      if (run.review || run.busy || run.closing || !run.child.stdin.writable) continue;
      if (this.items.some((item) => item.roomId === run.roomId && (item.status === 'working' || item.review?.status === 'running'))) continue;
      const task = this.items.find((item) => item.status === 'queued' && item.roomId === run.roomId);
      if (!task) continue;
      task.status = 'working';
      task.agentId = run.sessionId;
      this.save();
      this.runner.send(run, `Tarefa do quadro: ${task.title}\n\n${task.text}`, (outcome) => {
        task.status = outcome.ok ? 'done' : 'attention';
        task.error = outcome.ok ? undefined : 'O turno foi interrompido ou falhou. Confira a sessão antes de tentar de novo.';
        if (outcome.ok && task.autoReview) {
          task.review = { status: 'running' };
          this.save();
          void this.review(task);
        } else this.save();
      });
    }
  }
}
