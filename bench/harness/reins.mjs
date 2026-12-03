// Reins on its own loop, driven over HTTP the way the app does: a fresh `serve` per task with its own REINS_HOME, one chat, Auto-approve on.
// Two harnesses from one file: reins-claude (claude-sub, Sonnet) and reins-chatgpt (chatgpt-sub). Times come from log rows: `ms` is the `message` row to the
// `turn_ended` row, `msFromStart` is the `serve` start to `turn_ended`. Tokens come from the conversation file (as loader-real.test.ts does).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, forms, REINS_CLI } from '../lib/setup.mjs';
import { emptyTokens, finish, unprefix } from '../lib/trace.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SUBS = [
  { id: 'reins-claude', sub: 'claude-sub', model: 'claude-sonnet-5-5', effort: 'medium' },
  { id: 'reins-chatgpt', sub: 'chatgpt-sub', model: 'gpt-6.1-sol', effort: 'medium' },
];

/** The agent's tool calls of one chat from its log rows, in the shared names. */
export function callsOf(rows) {
  const results = new Map();
  for (const r of rows) if (r.type === 'engine' && r.data?.type === 'tool_result' && r.data.id) results.set(r.data.id, r.data);
  const out = [];
  for (const r of rows) {
    if (r.type !== 'engine' || r.data?.type !== 'tool_call') continue;
    const { tool, input, id } = r.data;
    const res = id ? results.get(id) : undefined;
    const fail = res?.error ? { error: true } : {};
    const bare = unprefix(tool);
    if (tool === 'reins_find') out.push({ name: 'search', input, ...(String(res?.output ?? '').startsWith('No item matches') ? { empty: true } : {}) });
    else if (tool === 'reins_load') out.push({ name: 'load', input, ...fail });
    else if (tool === 'reins_call') {
      const inner = String(input?.id ?? '').replace(/^mcp:/, '');
      const name = unprefix(inner) ?? `call:${inner}`;
      out.push({ name, input: input?.input, ...(name.startsWith('mcp:') ? { server: name.split(':')[1] } : {}), ...fail });
    } else if (bare) out.push({ name: bare, input, server: bare.split(':')[1], bare: true, ...fail });
    else out.push({ name: tool, input, ...fail });
  }
  return out;
}

/** Tokens of every model call of the chat, from `<home>/conversations/*.jsonl` (a line is `{t:'usage',...}` or holds `usage`). */
function tokensOf(home) {
  const dir = path.join(home, 'conversations');
  const t = emptyTokens();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')) : []) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      let l; try { l = JSON.parse(line); } catch { continue; }
      const u = l?.t === 'usage' ? l : l?.usage;
      if (!u) continue;
      t.input += u.input ?? 0; t.output += u.output ?? 0; t.cacheRead += u.cacheRead ?? 0; t.cacheWrite += u.cacheWrite ?? 0;
    }
  }
  return t;
}

async function drive(h, task, world, run) {
  const { env, home } = await forms.reins(world, run, h.sub);
  const plan = { cmd: process.execPath, args: [REINS_CLI, 'serve', '--port', '0'], env, session: { engine: h.sub, model: h.model, effort: h.effort, autoApprove: true } };
  if (run.dry) return { dry: describe(plan, world) };
  if (!fs.existsSync(REINS_CLI)) throw new Error(`Reins is not built: ${REINS_CLI} is missing (npm run build).`);
  const lock = path.join(home, 'serve.lock');
  const t0 = Date.now();
  const srv = spawn(plan.cmd, plan.args, { env, stdio: ['ignore', 'ignore', 'ignore'] });
  try {
    let info;
    for (let i = 0; i < 240 && !info; i++) {
      await sleep(250);
      try { info = JSON.parse(fs.readFileSync(lock, 'utf8')); } catch { /* not yet */ }
    }
    if (!info) throw new Error('the server wrote no serve.lock');
    const api = async (method, p, body) => {
      const r = await fetch(`http://127.0.0.1:${info.port}${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const text = await r.text();
      if (!r.ok) throw new Error(`${method} ${p} ${r.status} ${text.slice(0, 200)}`);
      return text ? JSON.parse(text) : {};
    };
    const { id } = await api('POST', '/api/sessions', { cwd: world.work, engine: h.sub, model: h.model, effort: h.effort });
    await api('POST', `/api/sessions/${id}/settings`, { autoApprove: true, capUsd: 50 });
    if (task.delayMs) await sleep(task.delayMs);   // the ask goes out this long after the chat opens (and so starts the servers)
    await api('POST', `/api/sessions/${id}/message`, { text: world.prompt });
    const deadline = Date.now() + (task.timeoutMs ?? 600_000);
    let rows = [];
    let end;
    while (!end && Date.now() < deadline) {
      await sleep(500);
      rows = (await api('GET', `/api/sessions/${id}/log`)).rows;
      const sent = rows.findLast((r) => r.type === 'message');
      const me = (await api('GET', '/api/state')).sessions.find((s) => s.id === id);
      // A playbook the agent starts runs after its turn ends, so the task ends when the chat is idle again, at its last turn end.
      end = sent && me?.status === 'idle' ? rows.findLast((r) => r.seq > sent.seq && (r.type === 'turn_ended' || r.type === 'turn_failed')) : undefined;
      for (const q of me?.open ?? []) await api('POST', `/api/sessions/${id}/answer`, { questionId: q.id, answer: q.kind === 'usd' ? 'allow $100 more' : 'y' }).catch(() => {});
    }
    const sent = rows.findLast((r) => r.type === 'message');
    const mine = rows.filter((r) => r.seq > (sent?.seq ?? 0));
    const text = mine.filter((r) => r.type === 'engine' && r.data?.type === 'text').map((r) => r.data.text).join('');
    let tokens = tokensOf(home);
    if (!tokens.output) { await sleep(1000); tokens = tokensOf(home); }
    const own = mine.reduce((n, r) => n + (r.type === 'turn_ended' ? Number(r.data?.cost) || 0 : 0), 0);
    const trace = { text, calls: callsOf(mine), tokens, ms: end ? end.ts - sent.ts : Date.now() - t0, ...(end ? { msFromStart: end.ts - t0 } : {}) };
    if (!end) trace.error = 'timeout';
    else if (end.type === 'turn_failed') trace.error = `turn failed: ${JSON.stringify(end.data).slice(0, 300)}`;
    else if (end.type === 'turn_failed') trace.error = `turn_failed: ${JSON.stringify(end.data).slice(0, 300)}`;
    return finish(trace, h.model, own);
  } finally {
    srv.kill();
    await sleep(300);
  }
}

export default SUBS.map((h) => ({ id: h.id, effort: h.effort, reins: true, can: () => true, run: (task, world, run) => drive(h, task, world, run) }));
