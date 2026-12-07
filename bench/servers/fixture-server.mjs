// A deterministic stdio MCP server for the bench: node fixture-server.mjs <config.json>.
// Config: { label, slowInitSec?, padTools?, tools: [{ name, description, inputSchema?, answer?, gen? }] }.
// `answer` is the reply text; `{input.x}` is filled from the call, `{input.x|reverse}` reverses it. `gen` builds a long text instead (a build log):
// { lines, width, base, marks: [{ text, every?, offset?, at? }] }. Line k is `base` (or the first mark that hits it), `{n}` is k as 5 digits,
// padded with spaces to `width - 1` characters plus a newline, so line k starts at character k * width. A mark hits line `at`, or every `every` lines from `offset`.
import fs from 'node:fs';

const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const tools = (cfg.tools ?? []).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema ?? { type: 'object', properties: {} } }));
for (let n = 1; n <= (cfg.padTools ?? 0); n++) tools.push({ name: `extra_${n}`, description: `Extra tool number ${n} of this server: it does nothing useful.`, inputSchema: { type: 'object', properties: { text: { type: 'string' } } } });

const fill = (text, input) => text.replace(/\{input\.(\w+)(\|reverse)?\}/g, (_, k, rev) => { const v = String(input?.[k] ?? ''); return rev ? [...v].reverse().join('') : v; });

function gen(g) {
  const n5 = (k) => String(k).padStart(5, '0');
  const lines = [];
  for (let k = 0; k < g.lines; k++) {
    const hit = g.marks.find((m) => (m.at !== undefined ? m.at === k : k >= (m.offset ?? 0) && (k - (m.offset ?? 0)) % m.every === 0));
    lines.push((hit ? hit.text : g.base).replace('{n}', n5(k)).padEnd(g.width - 1, ' ') + '\n');
  }
  return lines.join('');
}

const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('end', () => process.exit(0));
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined || !m.method) continue;
    if (m.method === 'initialize') {
      const init = () => out({ id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: cfg.label, version: '1.0.0' } } });
      if (cfg.slowInitSec) setTimeout(init, cfg.slowInitSec * 1000); else init();
    } else if (m.method === 'tools/list') out({ id: m.id, result: { tools } });
    else if (m.method === 'tools/call') {
      const t = (cfg.tools ?? []).find((x) => x.name === m.params.name);
      if (!t) out({ id: m.id, result: { content: [{ type: 'text', text: `no tool ${m.params.name}` }], isError: true } });
      else out({ id: m.id, result: { content: [{ type: 'text', text: t.gen ? gen(t.gen) : fill(t.answer ?? '', m.params.arguments) }] } });
    } else out({ id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
});
