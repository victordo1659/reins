// A scripted stand-in for `knowl serve`: newline-delimited JSON-RPC on stdio, answers from the table in the file named by FAKE_KNOWL:
// { version, tools, answers: { <tool>: [<content array> | { content, isError }, ...] }, exitAfter?: n, delayMs?: n }
// Each tools/call takes the next answer of its tool (the last one repeats). It exits on the exitAfter-th call WITHOUT answering it, and when stdin closes.
import fs from 'node:fs';
import readline from 'node:readline';

const cfg = JSON.parse(fs.readFileSync(process.env.FAKE_KNOWL, 'utf8'));
const taken = {};
let calls = 0;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  const reply = () => {
    if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-knowl', version: cfg.version } } });
    if (m.method === 'tools/list') return send({ id: m.id, result: { tools: cfg.tools } });
    if (m.method !== 'tools/call') return send({ id: m.id, error: { code: -32601, message: 'no such method' } });
    if (cfg.exitAfter !== undefined && ++calls >= cfg.exitAfter) process.exit(0);
    const list = cfg.answers?.[m.params.name] ?? [];
    const i = taken[m.params.name] ?? 0;
    taken[m.params.name] = i + 1;
    const a = list[Math.min(i, list.length - 1)];
    if (a === undefined) return send({ id: m.id, result: { content: [{ type: 'text', text: 'no scripted answer' }], isError: true } });
    send({ id: m.id, result: Array.isArray(a) ? { content: a } : a });
  };
  if (cfg.delayMs) setTimeout(reply, cfg.delayMs);
  else reply();
});
rl.on('close', () => process.exit(0));
