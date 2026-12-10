// The Add MCP server form as plain data: form -> the body of `POST /api/mods/mcp`, and the server's words mapped to the field they are about.
// A key value is a form field only: the server moves it to the key store, it never goes into the mod file.
export interface McpKeyLine { env: string; value: string }
export type McpTransport = 'auto' | 'http' | 'sse';
export interface McpForm {
  label: string; id: string; command: string; keys: McpKeyLine[]; env: string; timeout: string; tools: string;
  /** Command: Reins starts it. Address: Reins connects to a url. */
  mode: 'command' | 'address'; url: string; transport: McpTransport; headers: string;
}
type Obj = Record<string, unknown>;

export const emptyMcp = (): McpForm => ({ label: '', id: '', command: '', keys: [], env: '', timeout: '', tools: '', mode: 'command', url: '', transport: 'auto', headers: '' });

/** The fields of the add body, for `errorsByField`: a server word that names one of these belongs to that form field. */
export const MCP_FIELDS: Record<string, string> = { label: 'label', id: 'id', command: 'command', env: 'env', keys: 'keys', timeout: 'timeout', tools: 'tools', url: 'url', transport: 'transport', headers: 'headers' };

/** The lines of the headers box as name and value; a line with no colon comes back with `bad`. */
function headerLines(text: string): { headers: Record<string, string>; bad?: string } {
  const headers: Record<string, string> = {};
  let bad: string | undefined;
  for (const line of text.split('\n').filter((l) => l.trim())) {
    const at = line.indexOf(':');
    if (at < 1) bad ??= line.trim().slice(0, 20);
    else headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { headers, ...(bad !== undefined ? { bad } : {}) };
}

/** The `${VAR}` names in the header values, once each. */
export const holesOf = (text: string): string[] => [...new Set([...text.matchAll(/\$\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]!))];

/** The key lines, plus one name-only line for each `${VAR}` in the headers that has none yet. */
export const withHoles = (keys: McpKeyLine[], headers: string): McpKeyLine[] => {
  const have = new Set(keys.map((k) => k.env.trim()));
  return [...keys, ...holesOf(headers).filter((v) => !have.has(v)).map((env) => ({ env, value: '' }))];
};

export function mcpBody(f: McpForm): { body: Obj; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!f.id.trim()) errors.id = 'Give the server an id.';
  const address = f.mode === 'address';
  if (address ? !f.url.trim() : !f.command.trim()) errors[address ? 'url' : 'command'] = address ? 'Give the address of the server.' : 'Give the command that starts the server.';
  const body: Obj = { id: f.id.trim(), ...(f.label.trim() ? { label: f.label.trim() } : {}), ...(address ? { url: f.url.trim() } : { command: f.command.trim() }) };
  let lines = f.keys;
  if (address) {
    if (f.transport !== 'auto') body.transport = f.transport;
    const { headers, bad } = headerLines(f.headers);
    if (bad !== undefined) errors.headers = `Write each header as Name: value (got "${bad}").`;
    if (Object.keys(headers).length) body.headers = headers;
    lines = withHoles(f.keys, f.headers);
  }
  const keys = lines.filter((k) => k.env.trim()).map((k) => ({ env: k.env.trim(), ...(k.value ? { value: k.value } : {}) }));
  if (keys.length) body.keys = keys;
  const env: Record<string, string> = {};
  for (const line of address ? [] : f.env.split('\n').filter((l) => l.trim())) { // an address has no child to give variables to
    const at = line.indexOf('=');
    if (at < 1) errors.env ??= `Write each variable as NAME=value (got "${line.trim().slice(0, 20)}").`;
    else env[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  if (Object.keys(env).length) body.env = env;
  if (f.timeout.trim()) {
    const n = Number(f.timeout);
    if (!Number.isFinite(n)) errors.timeout = `The timeout must be a number of seconds (got "${f.timeout.trim().slice(0, 20)}").`;
    else if (n <= 0) errors.timeout = 'The timeout must be more than 0 seconds.';
    else body.timeout = n;
  }
  const tools = f.tools.split(/[\s,]+/).filter(Boolean);
  if (tools.length) body.tools = tools;
  return { body, errors };
}
