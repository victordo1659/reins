import { useState } from 'react';
import { ApiError, post } from './api.js';
import { emptyMcp, mcpBody, MCP_FIELDS, withHoles, type McpForm as Form, type McpTransport } from './mcpForm.js';
import { errorsByField } from './providerForm.js';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const problemsOf = (e: unknown): string[] => (e instanceof ApiError && Array.isArray(e.body?.problems) ? e.body.problems : [sayErr(e)]);

/** Add MCP server: a command Reins starts with a chat, or an address it connects to. A key is saved in the key store, never in the server's file. */
export function McpForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState(emptyMcp);
  const [server, setServer] = useState<{ byField: Record<string, string[]>; general: string[] }>({ byField: {}, general: [] });
  const [local, setLocal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Form>) => setF((o) => ({ ...o, ...p }));
  const keyAt = (i: number, p: Partial<Form['keys'][number]>) => set({ keys: f.keys.map((k, j) => (j === i ? { ...k, ...p } : k)) });
  const errs = (k: string) => [...(local[k] ? [local[k]!] : []), ...(server.byField[k] ?? [])];
  const Err = ({ k }: { k: string }) => <>{errs(k).map((t) => <span key={t} className="ferr" role="alert">{t}</span>)}</>;

  async function save() {
    const { body, errors } = mcpBody(f);
    setLocal(errors);
    setServer({ byField: {}, general: [] });
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      await post('/api/mods/mcp', body);
      onDone();
    } catch (e) {
      setServer(errorsByField(problemsOf(e), MCP_FIELDS));
    } finally {
      setBusy(false);
    }
  }
  const address = f.mode === 'address';
  const text = (k: 'label' | 'id' | 'command' | 'url' | 'timeout' | 'tools', name: string, ph: string) => (
    <label className="ffield">{name}
      <input value={f[k]} placeholder={ph} onChange={(e) => set({ [k]: e.target.value })} />
      <Err k={k} />
    </label>
  );
  return (
    <form className="pform" aria-label="Add MCP server" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <h3>Add MCP server</h3>
      {server.general.map((t) => <p key={t} className="ferr" role="alert">{t}</p>)}
      {text('label', 'Label', 'My server')}
      {text('id', 'Id', 'my-server')}
      <fieldset className="ffield"><legend>How Reins reaches it</legend>
        <label><input type="radio" name="mcp-mode" checked={!address} onChange={() => set({ mode: 'command' })} /> Command</label>
        <label><input type="radio" name="mcp-mode" checked={address} onChange={() => set({ mode: 'address' })} /> Address</label>
      </fieldset>
      {address ? (
        <>
          {text('url', 'Address', 'https://mcp.example.com/mcp')}
          <label className="ffield">Transport
            <select value={f.transport} onChange={(e) => set({ transport: e.target.value as McpTransport })}>
              <option value="auto">Auto</option>
              <option value="http">Streamable HTTP</option>
              <option value="sse">SSE</option>
            </select>
            <Err k="transport" />
          </label>
          <label className="ffield">Headers (optional, one Name: value per line; use {'${NAME}'} for a key)
            <textarea aria-label="Headers" rows={2} placeholder="Authorization: Bearer ${MY_SERVER_TOKEN}" value={f.headers}
              onChange={(e) => set({ headers: e.target.value, keys: withHoles(f.keys, e.target.value) })} />
            <Err k="headers" />
          </label>
        </>
      ) : text('command', 'Command', 'npx -y some-mcp-server')}
      <fieldset className="ffield"><legend>Keys (saved to Reins, not to the server file)</legend>
        {f.keys.map((k, i) => (
          <div className="mrow" key={i}>
            <input aria-label="Key variable" placeholder="MY_SERVER_TOKEN" value={k.env} onChange={(e) => keyAt(i, { env: e.target.value })} />
            <input aria-label="Key value" type="password" autoComplete="off" placeholder="key (leave empty to add it later)" value={k.value} onChange={(e) => keyAt(i, { value: e.target.value })} />
            <button type="button" aria-label="Remove key" onClick={() => set({ keys: f.keys.filter((_, j) => j !== i) })}>x</button>
          </div>
        ))}
        <button type="button" onClick={() => set({ keys: [...f.keys, { env: '', value: '' }] })}>Add key</button>
        <Err k="keys" />
      </fieldset>
      {!address && (
        <label className="ffield">Environment (optional, one NAME=value per line)
          <textarea aria-label="Environment" rows={2} value={f.env} onChange={(e) => set({ env: e.target.value })} />
          <Err k="env" />
        </label>
      )}
      {text('timeout', 'Timeout in seconds (optional)', 'no timer')}
      {text('tools', 'Only these tools (optional)', 'all tools')}
      <div className="pactions">
        <button type="submit" className="primary" disabled={busy}>Add server</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
