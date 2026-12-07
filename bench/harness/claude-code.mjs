// Claude Code, headless: `claude -p` with stream-json. `ms` is the first stream event to the `result` event, `msFromStart` is the process start to `result`.
import { claudeExe, describe, forms, stream } from '../lib/setup.mjs';
import { emptyTokens, finish, unprefix } from '../lib/trace.mjs';

const MODEL = 'claude-sonnet-5-5';
const EFFORT = 'medium';

/** Its own tool names in the shared ones: an MCP tool is mcp__<server>__<tool>, a skill is the Skill tool, a tool search is ToolSearch. */
const nameOf = (tool) => unprefix(tool) ?? (tool === 'Skill' ? 'load' : tool === 'ToolSearch' ? 'search' : tool);

async function run(task, world, runCtx) {
  const { env, mcp } = forms['claude-code'](world, runCtx);
  const args = ['-p', world.prompt, '--model', MODEL, '--effort', EFFORT, '--dangerously-skip-permissions', '--output-format', 'stream-json', '--verbose', '--mcp-config', mcp, '--strict-mcp-config'];
  const plan = { cmd: claudeExe(), args, env };
  if (runCtx.dry) return { dry: describe(plan, world) };
  const t0 = Date.now();
  let first;
  let result;
  let resultAt;
  const calls = [];
  const { code, stderr, timedOut } = await stream(plan.cmd, args, { env, cwd: world.work, timeoutMs: task.timeoutMs ?? 600_000 }, (line, at) => {
    let e; try { e = JSON.parse(line); } catch { return; }
    first ??= at;
    if (e.type === 'assistant') for (const b of e.message?.content ?? []) if (b.type === 'tool_use') { const name = nameOf(b.name); calls.push({ name, input: b.input, ...(name.startsWith('mcp:') ? { server: name.split(':')[1] } : {}) }); }
    if (e.type === 'result') { result = e; resultAt = at; }
  });
  const u = result?.usage ?? {};
  const tokens = result ? { ...emptyTokens(), input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 } : emptyTokens();
  const trace = { text: String(result?.result ?? ''), calls, tokens, ms: result ? resultAt - first : Date.now() - t0, ...(result ? { msFromStart: resultAt - t0 } : {}) };
  if (!result) trace.error = timedOut ? 'timeout' : `no result event (exit ${code}): ${stderr.slice(-300)}`;
  else if (result.is_error) trace.error = `is_error: ${String(result.result).slice(0, 300)}`;
  return finish(trace, MODEL, result?.total_cost_usd);
}

export default { id: 'claude-code', effort: EFFORT, can: () => true, run };
