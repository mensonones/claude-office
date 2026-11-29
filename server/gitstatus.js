// Situação git de cada sala: arquivos alterados, linhas, commits à frente/atrás da branch
// principal. Atualiza a cada 20 s e logo depois que um agente edita ou roda comandos na sala.
import { gitInfo, roomStatus, currentBranch } from './git.js';

const EVERY_MS = 20_000;
const AFTER_ACTIVITY_MS = 2500;
const TOUCHES_FILES = /^(Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell)$/;

export class GitStatus {
  constructor(office) {
    this.office = office;
    this.timers = new Map(); // roomId -> debounce
    this.mainOf = new Map(); // roomId -> caminho real da pasta principal do repo
    this.running = false;
    office.on('event', (ev) => {
      if (ev.t === 'act' && ev.act?.kind === 'tool' && TOUCHES_FILES.test(ev.act.tool || '')) {
        const roomId = office.agents.get(ev.agentId)?.roomId;
        if (roomId) this.soon(roomId);
      } else if (ev.t === 'room' && !ev.room.git && ev.room.mainRoot) {
        this.soon(ev.room.id, 300);
      }
    });
    setInterval(() => this.refreshAll(), EVERY_MS).unref();
  }

  soon(roomId, ms = AFTER_ACTIVITY_MS) {
    clearTimeout(this.timers.get(roomId));
    this.timers.set(roomId, setTimeout(() => { this.timers.delete(roomId); this.refresh(roomId); }, ms));
  }

  async refreshAll() {
    if (this.running) return;
    this.running = true;
    try {
      for (const id of [...this.office.rooms.keys()]) await this.refresh(id);
    } finally {
      this.running = false;
    }
  }

  async refresh(roomId) {
    const room = this.office.rooms.get(roomId);
    if (!room?.mainRoot) return; // só repositórios git
    try {
      let main = this.mainOf.get(roomId);
      if (!main) {
        main = (await gitInfo(room.path))?.mainRoot;
        if (!main) return;
        this.mainOf.set(roomId, main);
      }
      // Worktree: compara com a branch checada na pasta principal. Principal: com o upstream.
      const base = room.isWorktree ? await currentBranch(main) : null;
      const git = await roomStatus(room.path, base);
      if (!git || !this.office.rooms.has(roomId)) return;
      if (JSON.stringify(git) !== JSON.stringify(room.git)) this.office.upsertRoom(room.path, { git });
    } catch (err) {
      console.error('[git]', room.label, err.message);
    }
  }
}
