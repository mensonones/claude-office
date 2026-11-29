// Abre a pasta de uma sala no VS Code ou no gerenciador de arquivos.
// Sem shell: o caminho vai como argumento, então caracteres como & ou espaços não viram comandos.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let codeExe; // cache: caminho do executável do VS Code (ou null)

function findCode() {
  if (codeExe !== undefined) return Promise.resolve(codeExe);
  return new Promise((resolve) => {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    execFile(finder, ['code'], { windowsHide: true }, (err, out) => {
      codeExe = null;
      const hit = String(out || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
      if (!err && hit) {
        if (process.platform === 'win32') {
          // `code`/`code.cmd` ficam em <VS Code>\bin; o Code.exe fica uma pasta acima.
          const exe = path.join(path.dirname(hit), '..', 'Code.exe');
          if (fs.existsSync(exe)) codeExe = exe;
        } else {
          codeExe = hit;
        }
      }
      resolve(codeExe);
    });
  });
}

export async function openFolder(dir, app) {
  if (!fs.existsSync(dir)) throw new Error(`A pasta não existe: ${dir}`);
  let cmd, args;
  if (app === 'code') {
    const exe = await findCode();
    if (!exe) throw new Error('Não encontrei o VS Code (comando "code"). Instale-o ou adicione ao PATH.');
    cmd = exe;
    args = [dir];
  } else if (process.platform === 'win32') {
    cmd = 'explorer.exe';
    args = [dir];
  } else {
    cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
    args = [dir];
  }
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => {});
  child.unref();
}
