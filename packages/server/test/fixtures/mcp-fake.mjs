// A tiny stdio MCP server for tests; `node:` modules only.
// Tools: echo (says back its input and the value of MCP_FAKE_KEY), slow (answers only when cancelled), spawn (starts a sleeping grandchild, prints its pid),
// fail (isError), big (one 5 MB line), data (structuredContent only). Flags: --crash, --ignore-stdin, --ping, --unknown (asks `roots/list`), --pages, --odd, --hang-init.
// MCP_FAKE_FILE: gets "cancelled" when `slow` is cancelled. MCP_FAKE_LOG: gets the method of every message this server receives, one per line.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const flags = new Set(process.argv.slice(2));
if (flags.has('--crash')) { process.stderr.write('fake server crashed on purpose\n'); process.exit(1); }
if (!flags.has('--ignore-stdin')) process.stdin.on('end', () => process.exit(0));
else process.stdin.resume();

const tool = (name, props = {}, type = 'object') => ({ name, description: `The ${name} tool.`, inputSchema: { type, properties: props } });
const TOOLS = [tool('echo', { text: { type: 'string' } }), tool('slow'), tool('spawn'), tool('fail'), tool('big'), tool('data')];
if (flags.has('--odd')) TOOLS.push(tool('odd', {}, 'string'));

const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const text = (t, extra = {}) => ({ content: [{ type: 'text', text: t }], ...extra });
const slow = new Map();
let pings = 0;
const reply = (id, result) => {
  if (flags.has('--ping')) out({ jsonrpc: '2.0', id: `ping-${++pings}`, method: 'ping' });
  if (flags.has('--unknown')) out({ jsonrpc: '2.0', id: 'unknown-1', method: 'roots/list' });
  out({ jsonrpc: '2.0', id, result });
};

function call(id, name, args) {
  if (name === 'echo') return reply(id, text(`echo ${JSON.stringify(args ?? {})} key=${process.env.MCP_FAKE_KEY ?? ''}`));
  if (name === 'slow') { slow.set(id, true); return; }
  if (name === 'spawn') {
    const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    return reply(id, text(String(g.pid)));
  }
  if (name === 'fail') return reply(id, text('it failed', { isError: true }));
  if (name === 'big') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: text('x'.repeat(5 * 1024 * 1024)) }) + '\n'); return; }
  if (name === 'data') return reply(id, { content: [], structuredContent: { n: 7 } });
  out({ jsonrpc: '2.0', id, error: { code: -32602, message: `no tool ${name}` } });
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (process.env.MCP_FAKE_LOG && m.method) fs.appendFileSync(process.env.MCP_FAKE_LOG, m.method + '\n');
    if (m.method === 'initialize') { if (!flags.has('--hang-init')) reply(m.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } }); }
    else if (m.method === 'tools/list') {
      if (!flags.has('--pages')) reply(m.id, { tools: TOOLS });
      else if (!m.params?.cursor) reply(m.id, { tools: TOOLS.slice(0, 2), nextCursor: 'p2' });
      else reply(m.id, { tools: TOOLS.slice(2) });
    } else if (m.method === 'tools/call') call(m.id, m.params.name, m.params.arguments);
    else if (m.method === 'notifications/cancelled') {
      if (slow.delete(m.params.requestId) && process.env.MCP_FAKE_FILE) fs.writeFileSync(process.env.MCP_FAKE_FILE, 'cancelled');
    } else if (m.id !== undefined && m.method === undefined) { if (process.env.MCP_FAKE_LOG) fs.appendFileSync(process.env.MCP_FAKE_LOG, 'answer ' + JSON.stringify(m) + '\n'); }
    else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
});
