import readline from 'node:readline';

const input = readline.createInterface({ input: process.stdin });
const schema = {
  type: 'object', additionalProperties: false, required: ['agentId', 'text'],
  properties: { agentId: { type: 'string' }, text: { type: 'string', maxLength: 4000 } },
};
const tools = [
  { name: 'listar_colegas', description: 'Lista os demais agentes gerenciados pelo escritório.', inputSchema: { type: 'object', properties: {} } },
  { name: 'enviar_mensagem', description: 'Prepara uma mensagem para um colega. O usuário decide se ela será entregue.', inputSchema: schema },
  { name: 'pedir_revisao', description: 'Prepara um pedido de revisão para um colega. Inclua os arquivos ou commits relevantes. O usuário decide se será entregue.', inputSchema: schema },
];
const send = (data) => process.stdout.write(JSON.stringify(data) + '\n');
async function call(params) {
  try {
    const response = await fetch(process.env.CLAUDE_OFFICE_MCP_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.CLAUDE_OFFICE_MCP_KEY },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(5000),
    });
    const data = await response.json();
    return { isError: !response.ok, content: [{ type: 'text', text: JSON.stringify(data) }] };
  } catch {
    return { isError: true, content: [{ type: 'text', text: 'Não foi possível contatar o Claude Office.' }] };
  }
}
input.on('line', async (line) => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (!request || !Object.hasOwn(request, 'id')) return;
  const { id, method, params } = request;
  let result;
  switch (method) {
    case 'initialize':
      result = { protocolVersion: '2024-11-05', serverInfo: { name: 'claude-office', version: '0.1.0' }, capabilities: { tools: {} } };
      break;
    case 'ping': result = {}; break;
    case 'tools/list': result = { tools }; break;
    case 'tools/call': result = await call(params); break;
    default: send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Método desconhecido' } }); return;
  }
  send({ jsonrpc: '2.0', id, result });
});
