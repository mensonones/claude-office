import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Office } from '../server/office.js';
import { Runner } from '../server/runner.js';
import { TranscriptWatcher } from '../server/transcripts.js';

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-office-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function until(predicate, description) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const result = predicate();
    if (result) return result;
    await wait(30);
  }
  assert.fail(description);
}

test('lê transcript existente e só publica linhas JSONL completas', async (t) => {
  const dir = await temp(t);
  const project = path.join(dir, 'project');
  await fs.mkdir(project);
  const id = 'session-test';
  const file = path.join(project, id + '.jsonl');
  const entry = (type, message) => JSON.stringify({ type, cwd: dir, sessionId: id, message });
  await fs.writeFile(file, entry('user', { role: 'user', content: 'Leia o projeto' }) + '\n');
  const office = new Office();
  const watcher = new TranscriptWatcher(office, { projectsDir: dir, windowMs: 60_000 });
  await watcher.scan();
  assert.ok(office.agents.get(id).log.some((activity) => activity.kind === 'prompt'));
  const output = entry('assistant', { model: 'mock', content: [{ type: 'text', text: 'Olá, sessão!' }] });
  const bytes = Buffer.from(output + '\n');
  const split = bytes.indexOf(Buffer.from('á')) + 1;
  await fs.appendFile(file, bytes.subarray(0, split));
  await watcher.poll();
  assert.equal(office.agents.get(id).log.filter((activity) => activity.kind === 'say').length, 0);
  await fs.appendFile(file, bytes.subarray(split));
  await watcher.poll();
  await watcher.poll();
  assert.deepEqual(office.agents.get(id).log.filter((activity) => activity.kind === 'say').map(({ text }) => text), ['Olá, sessão!']);
});

test('Claude simulado inicia, pede permissão, recebe mensagem, interrompe e retoma', { timeout: 30000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-office-runner-'));
  const office = new Office();
  const runner = new Runner(office, {
    bin: fileURLToPath(new URL('../scripts/mock-claude.js', import.meta.url)),
    dataDir: path.join(dir, 'data'),
  });
  const previousProjects = process.env.CLAUDE_OFFICE_MOCK_PROJECTS;
  delete process.env.CLAUDE_OFFICE_MOCK_PROJECTS;
  t.after(async () => {
    const exits = [...runner.all].map(({ child }) => once(child, 'exit'));
    runner.shutdown();
    await Promise.all(exits);
    if (previousProjects !== undefined) process.env.CLAUDE_OFFICE_MOCK_PROJECTS = previousProjects;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const room = office.upsertRoom(dir);
  const started = new Promise((resolve) => {
    const listener = (event) => {
      if (event.t !== 'run-started') return;
      office.off('event', listener);
      resolve(event.agentId);
    };
    office.on('event', listener);
  });
  runner.start({ roomId: room.id, prompt: 'Primeira tarefa', mode: 'default' });
  const id = await started;
  const agent = () => office.agents.get(id);
  const permission = () => until(() => agent()?.permission, 'O mock deveria pedir aprovação');
  const idle = () => until(() => agent()?.status === 'idle', 'O turno deveria terminar');
  assert.equal(runner.controlOf(id), 'live');
  let request = await permission();
  assert.equal(request.tool, 'Bash');
  runner.answer(id, request.requestId, 'deny');
  await idle();
  assert.ok(agent().log.some((activity) => activity.kind === 'denied'));
  await runner.message(id, 'Segunda tarefa');
  request = await permission();
  runner.stop(id);
  await idle();
  assert.equal(agent().permission, null);
  const exit = once(runner.runs.get(id).child, 'exit');
  runner.shutdown();
  await exit;
  assert.equal(runner.controlOf(id), 'resumable');
  await runner.message(id, 'Retomar tarefa');
  request = await permission();
  assert.equal(runner.controlOf(id), 'live');
  runner.answer(id, request.requestId, 'allow');
  await idle();
  assert.ok(agent().log.some((activity) => activity.kind === 'allowed'));
});

test('resultados respeitam a fila e nunca completam o turno seguinte', () => {
  const runner = Object.create(Runner.prototype);
  const sent = [];
  const statuses = [];
  const completed = [];
  runner.office = { setStatus: (_, status) => statuses.push(status) };
  const run = {
    sessionId: 'test', activeTurn: null, turnQueue: [], permissions: new Map(),
    child: { stdin: { writable: true, write: (line) => sent.push(JSON.parse(line).message.content) } },
  };
  const result = (text) => runner.onEvent(run, { type: 'result', subtype: 'success', result: text });
  runner.send(run, 'Manual A');
  runner.send(run, 'Manual B');
  assert.deepEqual(sent, ['Manual A']);
  result('resposta A');
  assert.equal(run.busy, true);
  assert.deepEqual(sent, ['Manual A', 'Manual B']);
  runner.send(run, 'Tarefa C', (outcome) => completed.push(outcome));
  result('resposta B');
  assert.deepEqual(completed, []);
  assert.deepEqual(sent, ['Manual A', 'Manual B', 'Tarefa C']);
  assert.ok(statuses.every((state) => state === 'working'));
  result('resposta C');
  assert.deepEqual(completed, [{ ok: true, result: 'resposta C' }]);
  assert.equal(run.busy, false);
  assert.equal(statuses.at(-1), 'idle');
});
