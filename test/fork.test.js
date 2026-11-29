import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Office } from '../server/office.js';
import { Runner } from '../server/runner.js';

test('acha a cópia mais recente de uma sessão e marca de onde cada cópia veio', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-fork-'));
  const gone = path.join(dir, 'apagada');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sessions = {
    antiga: { cwd: dir, forkOf: 'original', created: '2026-11-29T18:56:04.612Z' },
    nova: { cwd: dir, forkOf: 'original', created: '2026-11-29T18:58:54.838Z' },
    // a mais recente, mas a pasta não existe mais: não serve
    semPasta: { cwd: gone, forkOf: 'original', created: '2026-11-29T19:30:00.000Z' },
    deOutra: { cwd: dir, forkOf: 'outra', created: '2026-11-29T20:00:00.000Z' },
    doMapa: { cwd: dir, created: '2026-11-29T17:00:00.000Z' },
  };
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'managed.json'), JSON.stringify({ sessions }));

  const office = new Office();
  const runner = new Runner(office, { bin: 'claude-que-nao-roda', dataDir });
  assert.equal(runner.latestFork('original'), 'nova');
  assert.equal(runner.latestFork('outra'), 'deOutra');
  assert.equal(runner.latestFork('doMapa'), null);

  // o agente da cópia nasce sabendo de qual sessão veio; os outros não
  office.upsertAgent('nova', { roomId: 'sala' });
  office.upsertAgent('original', { roomId: 'sala' });
  assert.equal(office.agents.get('nova').forkOf, 'original');
  assert.equal(office.agents.get('original').forkOf, null);
});
