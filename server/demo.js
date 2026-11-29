// Modo demonstração: agentes falsos para ver o escritório sem sessões reais.
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const TOOLS = [
  ['Read', 'cart/cart.ts'], ['Grep', 'calcularFrete'], ['Glob', 'src/**/*.test.ts'],
  ['Edit', 'cart/cart.ts'], ['Write', 'pix/qrcode.ts'], ['Edit', 'checkout/total.ts'],
  ['Bash', 'npm test'], ['Bash', 'git status'], ['PowerShell', 'npm run build'],
  ['WebSearch', 'pix qr code dinâmico spec'], ['WebFetch', 'https://developer.mozilla.org/'],
  ['TodoWrite', '4 tarefas'],
];
const SAYS = [
  'Achei: o frete é calculado antes do desconto do cupom.',
  'Os testes passaram. Agora ajusto o tipo de retorno.',
  'O endpoint devolve 422 quando o CPF vem com máscara.',
  'Vou separar isso em duas funções menores.',
  'Pronto: build verde e sem warnings.',
];
const THINKS = ['', '', 'Se o cupom expira no meio do checkout, o total fica errado…'];
const SUBS = [['Explore', 'Mapear testes do carrinho'], ['web-fetch', 'Ler docs do Pix'], ['general-purpose', 'Revisar o diff'], ['argus:argus-security', 'Checar segredos no diff']];

export function startDemo(office) {
  const base = 'C:/demo';
  const loja = office.upsertRoom(`${base}/loja`, { repo: 'loja', label: 'loja', branch: 'main', isWorktree: false, mainRoot: 'demo-loja', stack: ['nextdotjs', 'react', 'typescript', 'tailwindcss'] });
  const pix = office.upsertRoom(`${base}/loja/.claude/worktrees/checkout-pix`, { repo: 'loja', label: 'checkout-pix', branch: 'feat/checkout-pix', isWorktree: true, mainRoot: 'demo-loja', stack: ['nextdotjs', 'react', 'typescript', 'tailwindcss'] });
  const fix = office.upsertRoom(`${base}/loja/.claude/worktrees/fix-carrinho`, { repo: 'loja', label: 'fix-carrinho', branch: 'fix/carrinho', isWorktree: true, mainRoot: 'demo-loja', stack: ['nextdotjs', 'react', 'typescript', 'tailwindcss'] });
  const blog = office.upsertRoom(`${base}/blog`, { repo: 'blog', label: 'blog', branch: 'main', isWorktree: false, mainRoot: 'demo-blog', stack: ['vuedotjs', 'vite', 'typescript', 'docker'] });
  const rooms = [loja, pix, fix, blog];

  const mains = [
    ['demo-1', 'Integração Pix', pix.id],
    ['demo-2', 'Bug do carrinho', fix.id],
    ['demo-3', 'Refatorar checkout', loja.id],
    ['demo-4', 'Post sobre hooks', blog.id],
  ].map(([id, name, roomId]) => {
    office.upsertAgent(id, { name, roomId, kind: 'main', model: 'claude-sonnet-5-5', status: 'working', lastTs: Date.now() });
    return id;
  });

  let subN = 0;
  const randomAct = (id) => {
    const r = Math.random();
    if (r < 0.3) { const [tool, text] = pick(TOOLS); office.act(id, { kind: 'tool', tool, text }); }
    else if (r < 0.55) office.act(id, { kind: 'think', text: pick(THINKS), ms: 1500 + Math.random() * 6000 });
    else if (r < 0.75) office.act(id, { kind: 'say', text: pick(SAYS) });
    else { const [tool, text] = pick(TOOLS); office.act(id, { kind: 'tool', tool, text }); }
  };

  // Um vigia fixo: subagente de segurança auditando a integração Pix.
  const guardId = 'demo-1:vigia';
  office.upsertAgent(guardId, { kind: 'sub', parentId: 'demo-1', roomId: pix.id, name: 'Auditar a rota do Pix', agentType: 'argus:argus-security', status: 'working', lastTs: Date.now() });
  office.act(guardId, { kind: 'prompt', text: 'Auditar a rota do Pix' });
  setInterval(() => { if (office.agents.has(guardId)) randomAct(guardId); }, 2600);

  const spawnSub = (parentId) => {
    const parent = office.agents.get(parentId);
    const [agentType, desc] = pick(SUBS);
    office.act(parentId, { kind: 'spawn', tool: 'Agent', text: desc, sub: agentType });
    const id = `${parentId}:sub${++subN}`;
    setTimeout(() => {
      office.upsertAgent(id, { kind: 'sub', parentId, roomId: parent.roomId, name: desc, agentType, status: 'working', lastTs: Date.now() });
      office.act(id, { kind: 'prompt', text: desc });
      let n = 0;
      const timer = setInterval(() => {
        if (!office.agents.has(id)) return clearInterval(timer);
        if (++n > 4) {
          clearInterval(timer);
          office.act(id, { kind: 'handback', text: 'Resultado entregue.' });
          return;
        }
        randomAct(id);
      }, 1800);
    }, 1200);
  };

  setInterval(() => {
    const id = pick(mains);
    const a = office.agents.get(id);
    if (!a) return;
    if (a.status === 'waiting') {
      if (Math.random() < 0.4) office.act(id, { kind: 'tool', tool: 'Bash', text: 'npm install' });
      return;
    }
    if (a.status === 'idle') {
      if (Math.random() < 0.3) office.act(id, { kind: 'prompt', text: 'Pode continuar com o próximo item?' });
      return;
    }
    const r = Math.random();
    if (r < 0.05) office.setStatus(id, 'waiting', { text: 'Permissão para rodar: npm install' });
    else if (r < 0.1) spawnSub(id);
    else if (r < 0.14) office.setStatus(id, 'idle');
    else if (r < 0.16) office.upsertAgent(id, { roomId: pick(rooms).id });
    else randomAct(id);
  }, 900);
}
