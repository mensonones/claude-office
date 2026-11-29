// Papéis especiais de agente, deduzidos do tipo do subagente (ex.: argus:argus-security) ou do nome.
const SECURITY = /(^|[^a-z])(security|seguran[cç]a|appsec|pentest|vulnerab)/i;

export const isSecurityAgent = (data) => !!data && SECURITY.test(`${data.agentType || ''} ${data.name || ''}`);
