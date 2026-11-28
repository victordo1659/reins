// The Add MCP server form as plain data: form -> the body of `POST /api/mods/mcp`, and the server's words mapped to the field they are about.
// A key value is a form field only: the server moves it to the key store, it never goes into the mod file.
export interface McpKeyLine { env: string; value: string }
export interface McpForm { label: string; id: string; command: string; keys: McpKeyLine[]; env: string; timeout: string; tools: string }
type Obj = Record<string, unknown>;

export const emptyMcp = (): McpForm => ({ label: '', id: '', command: '', keys: [], env: '', timeout: '', tools: '' });

/** The fields of the add body, for `errorsByField`: a server word that names one of these belongs to that form field. */
export const MCP_FIELDS: Record<string, string> = { label: 'label', id: 'id', command: 'command', env: 'env', keys: 'keys', timeout: 'timeout', tools: 'tools' };

export function mcpBody(f: McpForm): { body: Obj; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!f.id.trim()) errors.id = 'Give the server an id.';
  if (!f.command.trim()) errors.command = 'Give the command that starts the server.';
  const body: Obj = { id: f.id.trim(), ...(f.label.trim() ? { label: f.label.trim() } : {}), command: f.command.trim() };
  const keys = f.keys.filter((k) => k.env.trim()).map((k) => ({ env: k.env.trim(), ...(k.value ? { value: k.value } : {}) }));
  if (keys.length) body.keys = keys;
  const env: Record<string, string> = {};
  for (const line of f.env.split('\n').filter((l) => l.trim())) {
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
