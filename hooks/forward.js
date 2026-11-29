#!/usr/bin/env node
// Chamado pelos hooks do Claude Code. Repassa só os campos necessários ao servidor
// local do Claude Office. Nunca bloqueia nem falha: se o servidor estiver fora, sai em silêncio.
import http from 'node:http';

const port = Number(process.env.CLAUDE_OFFICE_PORT || 4317);
const quit = () => process.exit(0);
setTimeout(quit, 1500).unref();

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; if (raw.length > 2_000_000) quit(); });
process.stdin.on('end', () => {
  let p;
  try { p = JSON.parse(raw); } catch { return quit(); }
  const body = JSON.stringify({
    hook_event_name: p.hook_event_name,
    session_id: p.session_id,
    agent_id: p.agent_id,
    cwd: p.cwd,
    notification_type: p.notification_type,
    message: typeof p.message === 'string' ? p.message.slice(0, 200) : undefined,
  });
  const req = http.request(
    { host: '127.0.0.1', port, path: '/hook', method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 400 },
    (res) => { res.resume(); res.on('end', quit); },
  );
  req.on('error', quit);
  req.on('timeout', () => { req.destroy(); quit(); });
  req.end(body);
});
