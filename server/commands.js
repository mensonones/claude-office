// Comandos (skills, plugins, comandos do projeto) e subagentes que o `claude` oferece numa pasta.
// Abre o CLI no modo stream-json, pede só o "initialize" do protocolo de controle e fecha:
// nenhuma mensagem chega ao modelo e nenhuma sessão é gravada.
import { spawn } from 'node:child_process';
import { roomKey } from './office.js';

const clip = (s, n) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

// Deixa só o que o mapa usa, com textos de tamanho controlado.
export function normalizeInit(r) {
  const commands = (Array.isArray(r?.commands) ? r.commands : [])
    .filter((c) => c && typeof c.name === 'string' && c.name && !c.name.startsWith('_'))
    .map((c) => ({
      name: c.name,
      description: clip(c.description, 220),
      hint: clip(c.argumentHint, 80),
      aliases: Array.isArray(c.aliases) ? c.aliases.filter((a) => typeof a === 'string').slice(0, 4) : [],
    }));
  const agents = (Array.isArray(r?.agents) ? r.agents : [])
    .filter((a) => a && typeof a.name === 'string')
    .map((a) => ({ name: a.name, description: clip(a.description, 220) }));
  return { commands, agents };
}

export class CommandCatalog {
  constructor({ bin = 'claude', env = () => process.env, ttlMs = 10 * 60_000, timeoutMs = 30_000 } = {}) {
    Object.assign(this, { bin, env, ttlMs, timeoutMs });
    this.cache = new Map(); // pasta -> { at, value }
    this.pending = new Map(); // pasta -> promessa em andamento
  }

  async list(cwd) {
    const key = roomKey(cwd);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    if (!this.pending.has(key)) {
      this.pending.set(key, this.probe(cwd)
        .then((value) => { this.cache.set(key, { at: Date.now(), value }); return value; })
        .finally(() => this.pending.delete(key)));
    }
    return this.pending.get(key);
  }

  probe(cwd) {
    return new Promise((resolve, reject) => {
      const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
      // Para testes: o binário pode ser um script .js (roda com o node), como no runner.
      const [cmd, cmdArgs] = this.bin.endsWith('.js') ? [process.execPath, [this.bin, ...args]] : [this.bin, args];
      let child;
      try {
        child = spawn(cmd, cmdArgs, { cwd, env: this.env(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (err) {
        reject(new Error(`Não consegui abrir o claude: ${err.message}`));
        return;
      }
      let buf = '';
      let stderr = '';
      let done = false;
      const finish = (err, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        child.kill();
        if (err) reject(err); else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error('O claude demorou demais para listar os comandos.')), this.timeoutMs);
      child.on('error', (err) => finish(new Error(`Não consegui abrir o claude: ${err.message}`)));
      child.on('exit', () => finish(new Error(clip(stderr, 300) || 'O claude fechou sem listar os comandos.')));
      child.stderr.on('data', (d) => { stderr += d; });
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          let o;
          try { o = JSON.parse(line); } catch { continue; }
          if (o.type !== 'control_response' || o.response?.request_id !== 'office-init') continue;
          if (o.response.subtype === 'error') finish(new Error(clip(o.response.error, 300) || 'O claude recusou o pedido.'));
          else finish(null, normalizeInit(o.response.response));
        }
      });
      child.stdin.on('error', () => { /* o processo pode fechar antes */ });
      child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'office-init', request: { subtype: 'initialize' } })}\n`);
    });
  }
}
