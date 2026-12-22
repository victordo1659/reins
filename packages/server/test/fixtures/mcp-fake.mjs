// A tiny stdio MCP server for tests; `node:` modules only.
// Tools: echo (says back its input and the value of MCP_FAKE_KEY), slow (answers only when cancelled), spawn (starts a sleeping grandchild, prints its pid),
// fail (isError), big (one 5 MB line), data (structuredContent only). Flags: --shot (adds the tool shot: text and a 64x64 blue PNG), --crash, --ignore-stdin, --ping, --unknown (asks `roots/list`), --pages, --odd, --hang-init, --many N (N more tools, extra_1 to extra_N, each with a description), --slow-init S (answers initialize after S seconds).
// MCP_FAKE_FILE: gets "cancelled" when `slow` is cancelled. MCP_FAKE_LOG: gets the method of every message this server receives, one per line.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';

const flags = new Set(process.argv.slice(2));
if (flags.has('--crash')) { process.stderr.write('fake server crashed on purpose\n'); process.exit(1); }
if (!flags.has('--ignore-stdin')) process.stdin.on('end', () => process.exit(0));
else process.stdin.resume();

// --exit-in S: dies by itself after S seconds, with a last line (W58).
if (flags.has('--exit-in')) setTimeout(() => process.stderr.write('fake server gave up\n', () => process.exit(3)), Number(process.argv[process.argv.indexOf('--exit-in') + 1]) * 1000);

const tool = (name, props = {}, type = 'object') => ({ name, description: `The ${name} tool.`, inputSchema: { type, properties: props } });
const TOOLS = [tool('echo', { text: { type: 'string' } }), tool('slow'), tool('spawn'), tool('fail'), tool('big'), tool('data')];
if (flags.has('--die')) TOOLS.push(tool('die'));
if (flags.has('--shot')) TOOLS.push(tool('shot'));
if (flags.has('--odd')) TOOLS.push(tool('odd', {}, 'string'));
const argOf = (f) => Number(process.argv[process.argv.indexOf(f) + 1]);
if (flags.has('--many')) for (let n = 1; n <= argOf('--many'); n++) TOOLS.push({ ...tool(`extra_${n}`, { text: { type: 'string' } }), description: `Extra tool number ${n} of this server: it does nothing useful.` });

// A solid blue 64x64 PNG, made here so no binary file is in the repo.
const BLUE_PNG = (() => {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const h = Buffer.alloc(8); h.writeUInt32BE(d.length); h.write(t, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([h.subarray(4), d]))); return Buffer.concat([h, d, tail]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 64 }, () => [0, 0, 255]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(64).fill(row)))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
})();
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
  if (name === 'die') { process.stderr.write('fake server died mid-call\n', () => process.exit(3)); return; }
  if (name === 'spawn') {
    const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    return reply(id, text(String(g.pid)));
  }
  if (name === 'fail') return reply(id, text('it failed', { isError: true }));
  if (name === 'big') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: text('x'.repeat(5 * 1024 * 1024)) }) + '\n'); return; }
  if (name === 'data') return reply(id, { content: [], structuredContent: { n: 7 } });
  if (name === 'shot') return reply(id, { content: [{ type: 'text', text: 'a blue square' }, { type: 'image', mimeType: 'image/png', data: BLUE_PNG }] });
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
    if (m.method === 'initialize') { if (!flags.has('--hang-init')) { const init = () => reply(m.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } }); if (flags.has('--slow-init')) setTimeout(init, argOf('--slow-init') * 1000); else init(); } }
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
