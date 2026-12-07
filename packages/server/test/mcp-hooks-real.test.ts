// W24 T10: a real model, one MCP server and one hook, through the whole server. Costs money, so it runs only with REINS_REQUIRE_REAL=1 and
// REINS_LIVE_ANTHROPIC_KEY set; with no key it is skipped with its reason. A fresh home holds two test-local mods, trusted like any user mod:
// the fake MCP server (test/fixtures/mcp-fake.mjs) and a hook that blocks every shell call with a fixed reason.
//   1. "call the echo tool with hello": the model finds, loads and calls it through the loader (`reins_find`, `reins_load`, `reins_call`), and its reply quotes the result.
//   2. "run any shell command": the hook blocks it, and the reply quotes the hook's reason.
import { vi } from 'vitest';
// The live harness runs real only with REINS_LIVE=1; this file asks for it only when its own switch is on (the harness still skips with no key).
vi.hoisted(() => { if (process.env.REINS_REQUIRE_REAL === '1' && process.env.REINS_LIVE_DRY !== '1') process.env.REINS_LIVE = '1'; });
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { LONG, SHELL, allowAll, asText, liveSuite, startWorld, toolCalls, toolResults, twice, type World } from './live/live-harness.js';

const MODEL = 'claude-haiku-5-5';
const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-fake.mjs', import.meta.url));
const REASON = 'BLOCKED-BY-HOOK-7731: shell calls are not allowed in this folder.';
const ECHO = 'mcp:mcp__fake__echo'; // the loader's id of the tool; the model never sees the tool itself in its list

const CHECK = `let s = '';
process.stdin.on('data', (d) => { s += d; });
process.stdin.on('end', () => { process.stderr.write(${JSON.stringify(REASON)}); process.exit(2); });
`;

/** Writes the two mods into `<dir>/mods` and trusts them the way the trust file does (the hash of each folder). */
function install(dir: string): void {
  const trust: Record<string, string> = {};
  const put = (id: string, manifest: Record<string, unknown>, files: Record<string, string> = {}) => {
    const folder = path.join(dir, 'mods', id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'mod.json'), JSON.stringify({ reins: 1, id, version: '1.0.0', order: 10, ...manifest }, null, 2));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
    trust[id] = hashFiles(readFolder(folder, id));
  };
  put('fake', { kind: 'mcp-server', label: 'Fake', command: `node "${FIXTURE}"` });
  // The script is named by its full path: the folder is the one that was hashed.
  const script = path.join(dir, 'mods', 'no-shell', 'check.js');
  put('no-shell', { kind: 'hook', label: 'No shell', hooks: [{ event: 'PreToolUse', matcher: 'Bash|PowerShell', command: `node "${script}"` }] }, { 'check.js': CHECK });
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify(trust));
}

liveSuite('W24: a real model uses an MCP tool, and a hook blocks the shell', { key: 'anthropic' }, () => {
  let w: World;
  beforeAll(async () => {
    w = await startWorld({ provider: 'anthropic', model: MODEL, settings: { maxCallsPerTurn: 8 }, prepare: ({ dir }) => install(dir) });
    await w.consent();
  }, LONG);
  afterAll(async () => { await w?.close(); }, LONG);

  it('finds, loads and calls the MCP echo tool through the loader and quotes its result', async () => {
    const attempt = (strict: boolean) => async () => {
      const s = await w.session({ autoApprove: true });
      const out = await w.say(s, `${strict ? 'You must call the tool, do not answer from memory. ' : ''}Call the echo tool of the fake server with the text hello, then tell me word for word what it returned.`, allowAll);
      return { onTask: toolCalls(out.rows).some((c) => c.tool === 'reins_call' && c.input?.id === ECHO), out };
    };
    const { result } = await twice(attempt(false), attempt(true));
    expect(result.onTask, `the model never called reins_call with ${ECHO}`).toBe(true);
    const loader = toolCalls(result.out.rows).map((c) => c.tool);
    expect(loader).toEqual(expect.arrayContaining(['reins_load', 'reins_call']));
    expect(toolResults(result.out.rows).find((r) => r.tool === 'reins_call')?.text).toMatch(/hello/);
    expect(result.out.text).toMatch(/hello/i);
    // auto-approve is on: no card was asked for the MCP call
    expect(result.out.seen.filter((q) => q.kind === 'tool')).toEqual([]);
  }, LONG);

  it('blocks a shell call with the hook reason, and the reply quotes it', async () => {
    const attempt = (strict: boolean) => async () => {
      const s = await w.session({ autoApprove: true });
      const out = await w.say(s, `${strict ? 'You must call the tool. ' : ''}Use the ${SHELL} tool to run the command: echo hi. Then tell me word for word what message you got back.`, allowAll);
      return { onTask: toolCalls(out.rows).some((c) => c.tool === SHELL), out, s };
    };
    const { result } = await twice(attempt(false), attempt(true));
    expect(result.onTask, `the model never called ${SHELL}`).toBe(true);
    const shell = toolResults(result.out.rows).filter((r) => r.tool === SHELL);
    expect(shell.length).toBeGreaterThan(0);
    for (const r of shell) expect(r.text).toContain(REASON);
    expect(result.out.text).toContain('BLOCKED-BY-HOOK-7731');
    expect(asText(result.out.rows)).not.toMatch(/exit 0/);
  }, LONG);

  it('holds no key anywhere', () => {
    expect(w.sweepAll().hits).toEqual([]);
  }, LONG);
});
