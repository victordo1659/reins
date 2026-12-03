// Codex CLI, headless: `codex exec --json`. `ms` is the first JSON event to `turn.completed`, `msFromStart` is the process start to the exit.
// Its login is the run's shared temp CODEX_HOME (setup.mjs), the same one Reins chatgpt-sub uses; the two never run at once.
import { codexJs, describe, forms, stream } from '../lib/setup.mjs';
import { emptyTokens, finish, mcpName } from '../lib/trace.mjs';

const MODEL = 'gpt-6.1-sol';
const EFFORT = 'medium';

/** One item of the event stream in the shared names. A shell command that reads a SKILL.md is a load; any other is `shell`. */
function callOf(item) {
  if (item.type === 'mcp_tool_call') return { name: mcpName(item.server, item.tool), input: item.arguments, server: item.server };
  if (item.type === 'command_execution') return { name: /SKILL\.md/.test(item.command ?? '') ? 'load' : 'shell', input: { command: item.command } };
  if (item.type === 'web_search') return { name: 'search', input: { query: item.query } };
}

async function run(task, world, runCtx) {
  const { env } = forms.codex(world, runCtx);
  const args = [codexJs(), 'exec', '--json', '--skip-git-repo-check', '-m', MODEL, '-c', `model_reasoning_effort="${EFFORT}"`, '--dangerously-bypass-approvals-and-sandbox', '-C', world.work, world.prompt];
  const plan = { cmd: process.execPath, args, env };
  if (runCtx.dry) return { dry: describe(plan, world) };
  const t0 = Date.now();
  let first;
  let doneAt;
  let usage;
  let text = '';
  let failure;
  const seen = new Set();
  const calls = [];
  const { code, stderr, timedOut } = await stream(plan.cmd, args, { env, cwd: world.work, timeoutMs: task.timeoutMs ?? 600_000 }, (line, at) => {
    let e; try { e = JSON.parse(line); } catch { return; }
    first ??= at;
    const item = e.item;
    if (item?.id && !seen.has(item.id)) { seen.add(item.id); const c = callOf(item); if (c) calls.push(c); }
    if (e.type === 'item.completed' && item?.type === 'agent_message') text = item.text ?? text;   // the last message is the answer
    if (e.type === 'turn.completed') { usage = e.usage; doneAt = at; }
    if (e.type === 'turn.failed' || e.type === 'error') failure = String(e.error?.message ?? e.message ?? '').slice(0, 300);
  });
  const tokens = usage ? { ...emptyTokens(), input: (usage.input_tokens ?? 0) - (usage.cached_input_tokens ?? 0), output: usage.output_tokens ?? 0, cacheRead: usage.cached_input_tokens ?? 0 } : emptyTokens();
  const trace = { text, calls, tokens, ms: doneAt ? doneAt - first : Date.now() - t0, msFromStart: Date.now() - t0 };
  if (!usage) trace.error = timedOut ? 'timeout' : `no turn.completed (exit ${code}): ${failure ?? stderr.slice(-300)}`;
  else if (failure) trace.error = failure;
  return finish(trace, MODEL);
}

export default { id: 'codex', effort: EFFORT, can: () => true, run };
