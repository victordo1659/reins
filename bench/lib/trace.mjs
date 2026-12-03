// The normalized trace, its price, and the names the harnesses share. Every harness turns its own output into this shape, so one grader (lib/grade.mjs)
// and one price table (prices.json) serve all.
//   Trace: { text, calls: [{ name, input, server?, empty?, bare?, error? }], tokens: { input, output, cacheRead, cacheWrite }, usd, usdOwn?, model, ms, msFromStart?, error? }
//   name: an MCP call is `mcp:<server>:<tool>` on every harness; a search is `search`; a load is `load`; anything else keeps the harness's own tool name.
//   tokens.input is the uncached part only (Codex reports it with the cached part inside: its adapter subtracts).
//   `empty`: a search that found nothing. `bare`: an MCP tool called by its real name (Reins). `error`: the call came back as an error.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const PRICES = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../prices.json', import.meta.url)), 'utf8'));

export const slug = (label) => String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
export const mcpName = (server, tool) => `mcp:${server}:${tool}`;
/** `mcp__ledger__balance` -> `mcp:ledger:balance`; anything else is undefined. */
export const unprefix = (name) => { const m = /^mcp__(.+?)__(.+)$/.exec(String(name)); return m ? mcpName(m[1], m[2]) : undefined; };

export const emptyTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

/** The one place `usd` is set, from the tokens and the one price table. `own` is the harness's own figure, kept for the record. A model with no price row costs 0 and the trace says `unpriced`. */
export function finish(trace, model, own) {
  const p = PRICES[model];
  const t = trace.tokens;
  const usd = p ? (t.input * p.input + t.cacheRead * p.cachedInput + t.cacheWrite * p.cacheWrite + t.output * p.output) / 1e6 : 0;
  return { ...trace, model, usd, ...(p ? {} : { unpriced: true }), ...(own !== undefined ? { usdOwn: own } : {}) };
}
