// W24 T5: hooks.ts, on real commands (small node scripts): matching, the payload, the answer, failure, order, `{dir}`, Stop.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { matches, runHooks, tag, type Hook, type HookCall, type HookEvent } from '../src/hooks.js';

const KEY = 'sk-test-SECRET-1234567890';
let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins hooks-')); }); // a space in the path, on purpose
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A hook whose command is `node <file>`; the script body is plain JS (`input` is the parsed stdin). */
let n = 0;
const hook = (body: string, o: Partial<Hook> = {}): Hook => {
  const file = path.join(dir, `h${n++}.js`);
  fs.writeFileSync(file, `const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));\n${body}\n`);
  return { event: 'PreToolUse', label: 'x', command: `"${process.execPath}" "${file}"`, ...o };
};
const call = (event: HookEvent, o: Partial<HookCall> = {}): HookCall => ({
  event, sessionId: 's1', cwd: dir, env: () => process.env, redactAll: (t) => t.replaceAll(KEY, '[hidden]'), signal: new AbortController().signal, ...o,
});
const run = (hooks: Hook[], event: HookEvent, o: Partial<HookCall> = {}) => runHooks(hooks, call(event, o));

describe('matches', () => {
  const h = (matcher?: string): Hook => ({ event: 'PreToolUse', label: 'x', command: 'c', ...(matcher === undefined ? {} : { matcher }) });
  it('a regex on the whole tool name', () => {
    expect(matches(h('Bash|PowerShell'), 'PreToolUse', 'Bash')).toBe(true);
    expect(matches(h('Bash|PowerShell'), 'PreToolUse', 'PowerShell')).toBe(true);
    expect(matches(h('Bash'), 'PreToolUse', 'BashOutput')).toBe(false);
    expect(matches(h('mcp__fake__.*'), 'PreToolUse', 'mcp__fake__echo')).toBe(true);
    expect(matches(h('mcp__fake__.*'), 'PreToolUse', 'mcp__other__echo')).toBe(false);
  });
  it('"*", "" and none match every tool', () => {
    for (const m of ['*', '', undefined]) expect(matches(h(m), 'PreToolUse', 'Anything')).toBe(true);
  });
  it('another event does not match; a matcher means nothing for the events with no tool', () => {
    expect(matches(h(), 'PostToolUse', 'Bash')).toBe(false);
    expect(matches({ event: 'UserPromptSubmit', label: 'x', command: 'c', matcher: 'zzz' }, 'UserPromptSubmit')).toBe(true);
  });
  it('a matcher that is not a regex matches nothing', () => {
    expect(matches(h('('), 'PreToolUse', 'Bash')).toBe(false);
  });
});

describe('the payload', () => {
  it('is Claude Code shaped, and every string in it is redacted', async () => {
    const out = path.join(dir, 'seen.json');
    const h = hook(`require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(input));`);
    await run([h], 'PreToolUse', { tool: 'Bash', input: { command: `echo ${KEY}`, nested: [KEY] }, sessionId: 'sess' });
    expect(JSON.parse(fs.readFileSync(out, 'utf8'))).toEqual({ hook_event_name: 'PreToolUse', session_id: 'sess', cwd: dir, tool_name: 'Bash', tool_input: { command: 'echo [hidden]', nested: ['[hidden]'] } });
  });
  it('PostToolUse has tool_response; UserPromptSubmit has prompt; SessionStart has source', async () => {
    const out = path.join(dir, 'seen.json');
    const save = `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(input));`;
    const seen = () => JSON.parse(fs.readFileSync(out, 'utf8'));
    await run([hook(save, { event: 'PostToolUse' })], 'PostToolUse', { tool: 'Read', input: {}, output: `got ${KEY}` });
    expect(seen()).toMatchObject({ hook_event_name: 'PostToolUse', tool_response: 'got [hidden]' });
    await run([hook(save, { event: 'UserPromptSubmit' })], 'UserPromptSubmit', { prompt: 'hello' });
    expect(seen()).toMatchObject({ prompt: 'hello' });
    await run([hook(save, { event: 'SessionStart' })], 'SessionStart', { source: 'startup' });
    expect(seen().source).toBe('startup');
    await run([hook(save, { event: 'SessionStart' })], 'SessionStart', { source: 'resume' });
    expect(seen().source).toBe('resume');
  });
  it('the hook runs in the project folder', async () => {
    const h = hook(`process.stdout.write(JSON.stringify({ decision: 'block', reason: process.cwd() }));`);
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe(fs.realpathSync(dir));
  });
});

describe('the answer', () => {
  it('exit 0 and no output: pass', async () => {
    expect(await run([hook('')], 'PreToolUse', { tool: 'Bash' })).toEqual({ notes: [] });
  });
  it('pretty JSON over many lines blocks, with its reason', async () => {
    const h = hook(`console.log(JSON.stringify({ decision: 'block', reason: 'no rm' }, null, 2));`);
    expect(await run([h], 'PreToolUse', { tool: 'Bash' })).toMatchObject({ block: 'no rm', by: 'x' });
  });
  it('the last line is read when the whole output is not JSON', async () => {
    const h = hook(`console.log('some log line'); console.log(JSON.stringify({ decision: 'block', reason: 'late' }));`);
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe('late');
  });
  it('permissionDecision "deny" with permissionDecisionReason blocks', async () => {
    const h = hook(`console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'denied here' } }));`);
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe('denied here');
  });
  it('allow, ask and continue are ignored', async () => {
    for (const out of [{ decision: 'approve' }, { hookSpecificOutput: { permissionDecision: 'allow' } }, { hookSpecificOutput: { permissionDecision: 'ask' } }, { continue: false, stopReason: 'x' }]) {
      const h = hook(`console.log(${JSON.stringify(JSON.stringify(out))});`);
      expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBeUndefined();
    }
  });
  it('exit 2 blocks with stderr as the reason', async () => {
    const h = hook(`console.error('stay out'); process.exit(2);`);
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe('stay out');
  });
  it('additionalContext is the added text; plain stdout is the fallback for the prompt and start events', async () => {
    const json = hook(`console.log(JSON.stringify({ hookSpecificOutput: { additionalContext: 'from json' } }));`, { event: 'UserPromptSubmit' });
    expect((await run([json], 'UserPromptSubmit', { prompt: 'p' })).context).toBe('from json');
    const plain = hook(`console.log('from stdout');`, { event: 'SessionStart' });
    expect((await run([plain], 'SessionStart', { source: 'startup' })).context).toBe('from stdout');
    const post = hook(`console.log(JSON.stringify({ hookSpecificOutput: { additionalContext: 'after' } }));`, { event: 'PostToolUse' });
    expect((await run([post], 'PostToolUse', { tool: 'Read', output: 'o' })).context).toBe('after');
    // plain stdout means nothing for a tool event
    const quiet = hook(`console.log('chatter');`);
    expect(await run([quiet], 'PreToolUse', { tool: 'Bash' })).toEqual({ notes: [] });
  });
  it('a key in the hook output is hidden', async () => {
    const h = hook(`console.error('leak ${KEY}'); process.exit(2);`);
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe('leak [hidden]');
    const ctx = hook(`console.log('ctx ${KEY}');`, { event: 'UserPromptSubmit' });
    expect((await run([ctx], 'UserPromptSubmit', { prompt: 'p' })).context).toBe('ctx [hidden]');
  });
  it('tag puts the hook name before the words', () => {
    expect(tag('No rm', 'stop')).toBe('[hook No rm] stop');
  });
});

describe('a hook that fails', () => {
  it('exit 1 on PreToolUse blocks, with words that name the hook and its first line', async () => {
    const h = hook(`console.error('bad thing'); console.error('second'); process.exit(1);`, { label: 'No rm -rf' });
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe('The hook No rm -rf failed (exit 1): bad thing.');
  });
  it('a command that cannot start blocks PreToolUse too', async () => {
    const h: Hook = { event: 'PreToolUse', label: 'gone', command: 'no-such-command-zzz-reins' };
    const a = await run([h], 'PreToolUse', { tool: 'Bash' });
    expect(a.block).toMatch(/^The hook gone failed \(exit \d+\)/);
  });
  it('on Stop it is a note, nothing blocked', async () => {
    const h = hook(`process.exit(3);`, { event: 'Stop', label: 'sound' });
    expect(await run([h], 'Stop')).toEqual({ notes: ['The hook sound failed (exit 3).'] });
  });
  it('on PostToolUse it is a note and the result stands', async () => {
    const h = hook(`process.exit(1);`, { event: 'PostToolUse' });
    const a = await run([h], 'PostToolUse', { tool: 'Read', output: 'o' });
    expect(a.block).toBeUndefined();
    expect(a.notes).toHaveLength(1);
  });
  it('a block on Stop or SessionStart is ignored (the owner chose run only)', async () => {
    for (const event of ['Stop', 'SessionStart'] as const) {
      const h = hook(`console.error('no'); process.exit(2);`, { event });
      expect((await run([h], event)).block).toBeUndefined();
    }
  });
  it('the timeout (seconds) ends a slow hook; PreToolUse then blocks', async () => {
    const h = hook(`setTimeout(() => {}, 60000);`, { timeout: 1 });
    const a = await run([h], 'PreToolUse', { tool: 'Bash' });
    expect(a.block).toMatch(/^The hook x failed \(exit 1\)/);
  }, 20_000);
});

describe('several hooks, {dir}, Stop', () => {
  it('run in the order given; the first block wins and the rest do not run', async () => {
    const trail = path.join(dir, 'trail.txt');
    const mark = (s: string) => `require('fs').appendFileSync(${JSON.stringify(trail)}, '${s}');`;
    const hooks = [hook(mark('1')), hook(`${mark('2')} console.error('two says no'); process.exit(2);`, { label: 'two' }), hook(mark('3'))];
    const a = await run(hooks, 'PreToolUse', { tool: 'Bash' });
    expect(fs.readFileSync(trail, 'utf8')).toBe('12');
    expect(a).toMatchObject({ block: 'two says no', by: 'two' });
  });
  it('a hook for another tool or event does not run', async () => {
    const trail = path.join(dir, 'trail.txt');
    const mark = `require('fs').appendFileSync(${JSON.stringify(trail)}, 'x');`;
    await run([hook(mark, { matcher: 'Write' }), hook(mark, { event: 'Stop' })], 'PreToolUse', { tool: 'Bash' });
    expect(fs.existsSync(trail)).toBe(false);
  });
  it('contexts of several hooks are joined', async () => {
    const hooks = [hook(`console.log('one');`, { event: 'SessionStart' }), hook(`console.log('two');`, { event: 'SessionStart' })];
    expect((await run(hooks, 'SessionStart', { source: 'startup' })).context).toBe('one\ntwo');
  });
  it('{dir} is the published copy of the mod folder, quoted (a path with a space)', async () => {
    const mod = path.join(dir, 'pub copy');
    fs.mkdirSync(mod);
    fs.writeFileSync(path.join(mod, 'check.js'), `process.stderr.write('ran from the copy'); process.exit(2);`);
    const h: Hook = { event: 'PreToolUse', label: 'x', command: `"${process.execPath}" {dir}/check.js`, dir: mod };
    expect((await run([h], 'PreToolUse', { tool: 'Bash' })).block).toBe('ran from the copy');
  });
  it('Stop kills a sleeping hook at once and drops its answer', async () => {
    const ac = new AbortController();
    const h = hook(`setTimeout(() => {}, 60000);`);
    const started = Date.now();
    setTimeout(() => ac.abort(), 300);
    const a = await run([h], 'PreToolUse', { tool: 'Bash', signal: ac.signal });
    expect(Date.now() - started).toBeLessThan(6000);
    expect(a).toEqual({ notes: [] });
  }, 20_000);
  it('already stopped: nothing starts', async () => {
    const trail = path.join(dir, 'trail.txt');
    const ac = new AbortController();
    ac.abort();
    await run([hook(`require('fs').writeFileSync(${JSON.stringify(trail)}, 'x');`)], 'PreToolUse', { tool: 'Bash', signal: ac.signal });
    expect(fs.existsSync(trail)).toBe(false);
  });
});
