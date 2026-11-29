// Instala (ou remove, com --uninstall) os hooks do Claude Office em ~/.claude/settings.json.
// Faz backup do arquivo antes de alterar e só mexe nas entradas que apontam para hooks/forward.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EVENTS = ['Notification', 'Stop', 'SubagentStop', 'UserPromptSubmit'];
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const forward = path.resolve(__dirname, '..', 'hooks', 'forward.js').replace(/\\/g, '/');
const command = `node "${forward}"`;
const uninstall = process.argv.includes('--uninstall');

const settingsPath = process.env.CLAUDE_SETTINGS || path.join(os.homedir(), '.claude', 'settings.json');
let settings = {};
if (fs.existsSync(settingsPath)) {
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  } catch (err) {
    console.error(`Não consegui ler ${settingsPath} como JSON (${err.message}). Nada foi alterado.`);
    process.exit(1);
  }
  const backup = `${settingsPath}.bak-claude-office-${Date.now()}`;
  fs.copyFileSync(settingsPath, backup);
  console.log(`Backup: ${backup}`);
}

const isOurs = (h) => typeof h?.command === 'string' && h.command.replace(/\\/g, '/').includes(forward);

settings.hooks ??= {};
for (const ev of Object.keys(settings.hooks)) {
  const groups = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
  const kept = groups
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) }))
    .filter((g) => g.hooks.length);
  if (kept.length) settings.hooks[ev] = kept;
  else delete settings.hooks[ev];
}

if (!uninstall) {
  for (const ev of EVENTS) {
    settings.hooks[ev] ??= [];
    settings.hooks[ev].push({ hooks: [{ type: 'command', command, timeout: 5 }] });
  }
}
if (!Object.keys(settings.hooks).length) delete settings.hooks;

fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
console.log(uninstall
  ? `Hooks do Claude Office removidos de ${settingsPath}.`
  : `Hooks instalados em ${settingsPath} (${EVENTS.join(', ')}). Sessões novas do Claude Code já passam a usá-los.`);
