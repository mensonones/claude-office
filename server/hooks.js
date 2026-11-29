// Eventos vindos dos hooks do Claude Code (opcional; ver scripts/install-hooks.js).
// Os transcripts já cobrem quase tudo. Os hooks acrescentam o que não fica no
// transcript: "esperando permissão" e o fim exato de cada turno.
export function handleHook(office, p, watcher) {
  const sid = typeof p.session_id === 'string' ? p.session_id : null;
  if (!sid) return;
  const subId = p.agent_id ? `${sid}:${p.agent_id}` : null;
  const id = subId && office.agents.has(subId) ? subId : sid;
  if (!office.agents.has(id)) {
    watcher?.scanSoon();
    return;
  }
  const message = typeof p.message === 'string' ? p.message.slice(0, 200) : '';
  switch (p.hook_event_name) {
    case 'Notification':
      if (p.notification_type === 'idle_prompt') office.setStatus(id, 'idle');
      else office.setStatus(id, 'waiting', { text: message || 'esperando você' });
      break;
    case 'Stop':
      office.setStatus(sid, 'idle');
      break;
    case 'SubagentStop':
      if (subId) office.setStatus(subId, 'done');
      break;
    case 'UserPromptSubmit':
      office.setStatus(sid, 'working');
      break;
    default:
      break;
  }
}
