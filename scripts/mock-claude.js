#!/usr/bin/env node
// Imitação do `claude -p --input-format stream-json --output-format stream-json` para testar o
// mapa sem gastar uso nem precisar de login. Grava um transcript parecido com o real em
// CLAUDE_OFFICE_MOCK_PROJECTS e transmite pensamento/texto token a token.
//   CLAUDE_OFFICE_CLAUDE_BIN=scripts/mock-claude.js node server/index.js --projects <pasta>
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const ri = args.indexOf('--resume');
// Como o real: --resume continua a mesma sessão; com --fork-session, vira uma sessão nova.
const sessionId = ri >= 0 && !args.includes('--fork-session') ? args[ri + 1] : randomUUID();
const cwd = process.cwd();
const projects = process.env.CLAUDE_OFFICE_MOCK_PROJECTS;
const transcript = projects
  ? path.join(projects, cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`)
  : null;

const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const log = (o) => {
  if (!transcript) return;
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.appendFileSync(transcript, `${JSON.stringify({ ...o, sessionId, cwd, timestamp: new Date().toISOString() })}\n`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let started = false;
let interrupted = false;
const askPermissions = args.includes('--permission-prompt-tool');
const waitingPermission = new Map(); // request_id -> resolve

// Igual ao CLI real: pergunta pelo stdout e espera um control_response no stdin.
function askPermission(tool, input) {
  const requestId = randomUUID();
  out({ type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: tool, display_name: tool, input, description: input.description,
    permission_suggestions: [{ type: 'addRules', rules: [{ toolName: tool, ruleContent: `${input.command} *` }], behavior: 'allow', destination: 'localSettings' }] } });
  return new Promise((resolve) => waitingPermission.set(requestId, resolve));
}
let queue = Promise.resolve();

async function stream(kind, text) {
  out({ type: 'stream_event', session_id: sessionId, parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: kind } } });
  for (const word of text.split(/(?<=\s)/)) {
    if (interrupted) break;
    const delta = kind === 'thinking' ? { type: 'thinking_delta', thinking: word } : { type: 'text_delta', text: word };
    out({ type: 'stream_event', session_id: sessionId, parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta } });
    await sleep(60);
  }
  out({ type: 'stream_event', session_id: sessionId, parent_tool_use_id: null, event: { type: 'content_block_stop', index: 0 } });
}

async function turn(text) {
  interrupted = false;
  log({ type: 'user', message: { role: 'user', content: text } });
  const thought = 'Vou ler o README primeiro para entender o projeto antes de responder.';
  await stream('thinking', thought);
  log({ type: 'assistant', message: { model: 'mock', role: 'assistant', content: [{ type: 'thinking', thinking: thought }] } });
  if (interrupted) return finish(true);
  log({ type: 'assistant', message: { model: 'mock', role: 'assistant', content: [{ type: 'tool_use', id: randomUUID(), name: 'Read', input: { file_path: path.join(cwd, 'README.md') } }] } });
  await sleep(900);
  if (interrupted) return finish(true);
  log({ type: 'assistant', message: { model: 'mock', role: 'assistant', content: [{ type: 'tool_use', id: randomUUID(), name: 'Bash', input: { command: 'npm test' } }] } });
  if (askPermissions) {
    const decision = await askPermission('Bash', { command: 'npm test', description: 'Rodar os testes' });
    if (interrupted) return finish(true);
    if (decision.behavior !== 'allow') {
      log({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', is_error: true, content: decision.message || 'negado' }] } });
      const answer = 'Tudo bem, não rodei os testes porque você negou.';
      await stream('text', answer);
      log({ type: 'assistant', message: { model: 'mock', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] } });
      return finish(false);
    }
  }
  await sleep(900);
  const answer = `Recebi: "${text}". Li o README e rodei os testes: está tudo certo por aqui.`;
  await stream('text', answer);
  if (interrupted) return finish(true);
  log({ type: 'assistant', message: { model: 'mock', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] } });
  finish(false);
}

function finish(stopped) {
  const now = Math.floor(Date.now() / 1000);
  out({ type: 'rate_limit_event', session_id: sessionId, rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: {
    five_hour: { utilization: 0.42, resetsAt: now + 3 * 3600, status: 'allowed' },
    seven_day: { utilization: 0.17, resetsAt: now + 4 * 86400, status: 'allowed' },
  } } });
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: stopped ? '' : 'ok' });
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const o = JSON.parse(line);
    if (!started) {
      started = true;
      out({ type: 'system', subtype: 'init', session_id: sessionId, cwd, tools: ['Read', 'Bash'] });
    }
    if (o.type === 'control_request' && o.request?.subtype === 'interrupt') {
      interrupted = true;
      for (const [rid, resolve] of waitingPermission) { out({ type: 'control_cancel_request', request_id: rid }); resolve({ behavior: 'deny' }); }
      waitingPermission.clear();
      continue;
    }
    if (o.type === 'control_response') {
      const rid = o.response?.request_id;
      waitingPermission.get(rid)?.(o.response?.response || {});
      waitingPermission.delete(rid);
      continue;
    }
    if (o.type === 'user') queue = queue.then(() => turn(String(o.message?.content ?? '')));
  }
});
process.stdin.on('end', () => queue.then(() => process.exit(0)));
