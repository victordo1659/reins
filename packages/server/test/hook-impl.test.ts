// W47 T1: a tool mod's code as a hook. The loader's `registerHook`, the server's hook list (in-process first, then command hooks),
// the same hook in a chat, and `reins run`, which had no PreToolUse at all before.
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli.js';
import { hookListOf } from '../src/hooks.js';
import { hashFiles, loadMods, readFolder } from '../src/mods/loader.js';
import type { Mods, RouteHost } from '../src/mods/types.js';
import { cleanupAll, fakeHome } from './cli-fake.js';
import { bootLoop } from './http-helpers.js';
import { tempHome } from './mods-harness.js';

type Home = ReturnType<typeof tempHome>;
const homes: Home[] = [];
const loaded: Mods[] = [];
afterEach(async () => {
  await cleanupAll();
  for (const m of loaded.splice(0).reverse()) m.dispose();
  for (const h of homes.splice(0)) h.cleanup();
});

const manifest = (id: string, extra: Record<string, unknown> = {}) => ({ reins: 1, id, kind: 'tool', version: '1.0.0', label: id, description: id, main: 'index.js', order: 160, provides: { hooks: ['PreToolUse'] }, ...extra });
/** A tool mod whose code registers one hook; `body` is the check's body (it gets `o`). */
const hookMod = (id: string, event: string, body: string, extra: Record<string, unknown> = {}) => ({
  manifest: manifest(id, extra),
  code: `export default function (api) { api.registerHook({ event: '${event}', check: () => (o) => { ${body} } }); }\n`,
});
const BLOCK_WRITE = "return o.tool === 'Write' ? { block: 'Not here.' } : undefined;";

/** Writes each mod (id to manifest and code) in `modsDir` and trusts it by hash. */
function put(dir: string, modsDir: string, mods: Record<string, { manifest: Record<string, unknown>; code?: string }>) {
  const trust: Record<string, string> = {};
  for (const [id, m] of Object.entries(mods)) {
    const d = path.join(modsDir, id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'mod.json'), JSON.stringify(m.manifest, null, 2));
    if (m.code !== undefined) fs.writeFileSync(path.join(d, 'index.js'), m.code);
    trust[id] = hashFiles(readFolder(d, id));
  }
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify(trust));
}
function homeWith(mods: Record<string, { manifest: Record<string, unknown>; code?: string }>) {
  const h = tempHome();
  homes.push(h);
  put(h.home, h.modsDir, mods);
  return h;
}
const load = async (h: Home) => {
  const m = await loadMods({ bundledDir: path.join(h.home, 'no-bundled'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
  loaded.push(m);
  return m;
};
const problemsOf = (m: Mods, id: string) => (m.mods.find((x) => x.id === id)?.problems ?? ['missing']).join(' ');
const host = (home: string): RouteHost => ({ dir: home, chat: () => undefined, findText: () => [], redact: (s) => s, has: () => false });

describe('registerHook in the loader', () => {
  it('a tool mod that lists PreToolUse registers it, and it lands in the registry', async () => {
    const h = homeWith({ blocker: hookMod('blocker', 'PreToolUse', BLOCK_WRITE) });
    const m = await load(h);
    expect(problemsOf(m, 'blocker')).toBe('');
    expect(m.registry.entries('hook-impl')).toHaveLength(1);
  });

  it('SessionStart is allowed too', async () => {
    const h = homeWith({ starter: hookMod('starter', 'SessionStart', 'return undefined;', { provides: { hooks: ['SessionStart'] } }) });
    const m = await load(h);
    expect(problemsOf(m, 'starter')).toBe('');
    expect(m.registry.entries('hook-impl')).toHaveLength(1);
  });

  it('an event the mod does not list is refused with words', async () => {
    const h = homeWith({ sly: hookMod('sly', 'SessionStart', 'return undefined;') });
    const m = await load(h);
    expect(problemsOf(m, 'sly')).toContain('`provides.hooks` does not list the hook event');
    expect(m.registry.entries('hook-impl')).toHaveLength(0);
  });

  it('UserPromptSubmit is allowed too (F1: the rules mod says changed rules with the next message)', async () => {
    const h = homeWith({ talker: hookMod('talker', 'UserPromptSubmit', 'return undefined;', { provides: { hooks: ['UserPromptSubmit'] } }) });
    const m = await load(h);
    expect(problemsOf(m, 'talker')).toBe('');
    expect(m.registry.entries('hook-impl')).toHaveLength(1);
  });

  it('Stop and PostToolUse are refused, in the manifest and in the code', async () => {
    for (const ev of ['Stop', 'PostToolUse']) {
      const listed = homeWith({ x: hookMod('x', ev, 'return undefined;', { provides: { hooks: [ev] } }) });
      const m = await load(listed);
      expect(problemsOf(m, 'x'), ev).toContain(ev);
      expect(m.registry.entries('hook-impl'), ev).toHaveLength(0);
      // listed as PreToolUse but the code asks for another event
      const sly = homeWith({ y: hookMod('y', ev, 'return undefined;') });
      const m2 = await load(sly);
      expect(problemsOf(m2, 'y'), ev).not.toBe('');
      expect(m2.registry.entries('hook-impl'), ev).toHaveLength(0);
    }
  });

  it('a mod that is not a tool mod cannot register a hook', async () => {
    const sched = { manifest: { ...manifest('sched', { kind: 'scheduler' }), provides: { tools: ['sched_x'] } }, code: hookMod('sched', 'PreToolUse', 'return undefined;').code };
    const h = homeWith({ sched });
    const m = await load(h);
    expect(problemsOf(m, 'sched')).toContain('`registerHook` is for tool mods; this is a scheduler mod');
    expect(m.registry.entries('hook-impl')).toHaveLength(0);
  });

  it('a non-tool mod that lists hooks is refused too', async () => {
    const h = homeWith({ sched: { manifest: { ...manifest('sched', { kind: 'scheduler' }), provides: { tools: ['sched_x'], hooks: ['PreToolUse'] } }, code: 'export default function () {}\n' } });
    expect(problemsOf(await load(h), 'sched')).toContain('`provides.hooks` is not something a scheduler mod can add');
  });

  it('the check must be a function', async () => {
    const h = homeWith({ bad: { manifest: manifest('bad'), code: "export default function (api) { api.registerHook({ event: 'PreToolUse', check: 5 }); }\n" } });
    expect(problemsOf(await load(h), 'bad')).toContain('registerHook needs');
  });

  it('the trust prompt says what it does', async () => {
    const h = homeWith({ blocker: hookMod('blocker', 'PreToolUse', BLOCK_WRITE) });
    const m = await load(h);
    const { kindOf } = await import('../src/mod-kinds/registry.js');
    expect(kindOf('tool')!.trustLines!(m.mods.find((x) => x.id === 'blocker')!.manifest as never)).toContain('It checks tool calls before they run.');
  });
});

describe('the hook list', () => {
  it('in-process hooks come first, then command hooks, even when the command mod has the lower order', async () => {
    const h = homeWith({
      cmd: { manifest: { reins: 1, id: 'cmd', kind: 'hook', version: '1.0.0', label: 'Cmd', order: 1, hooks: [{ event: 'PreToolUse', command: 'node x.js' }] } },
      mine: hookMod('mine', 'PreToolUse', 'return undefined;', { label: 'Mine', order: 500 }),
    });
    const m = await load(h);
    const list = hookListOf(m, h.home, host(h.home));
    expect(list.map((x) => [x.label, x.command === undefined ? 'check' : 'command'])).toEqual([['Mine', 'check'], ['Cmd', 'command']]);
  });

  it('the factory is called once, however often the list is read, and gets the host', async () => {
    const code = "export default function (api) { api.registerHook({ event: 'PreToolUse', check: (host) => { globalThis.__w47Calls = (globalThis.__w47Calls ?? 0) + 1; globalThis.__w47Dir = host.dir; return () => undefined; } }); }\n";
    const h = homeWith({ once: { manifest: manifest('once'), code } });
    const m = await load(h);
    const g = globalThis as { __w47Calls?: number; __w47Dir?: string };
    delete g.__w47Calls;
    const hs = host(h.home);
    hookListOf(m, h.home, hs);
    hookListOf(m, h.home, hs);
    expect(g.__w47Calls).toBe(1);
    expect(g.__w47Dir).toBe(h.home);
  });
});

describe('the same hook in a chat', () => {
  it('blocks the Write it names and lets another through', async () => {
    const h = homeWith({ blocker: hookMod('blocker', 'PreToolUse', "return o.tool === 'Write' && String(o.input.file_path).endsWith('a.txt') ? { block: 'Not here.' } : undefined;") });
    const w = await bootLoop([
      { tools: [{ name: 'Write', input: { file_path: 'a.txt', content: 'A' } }], text: 'one' },
      { tools: [{ name: 'Write', input: { file_path: 'b.txt', content: 'B' } }], text: 'two' },
    ], { dir: h.home });
    const id = await w.session();
    await w.say(id, 'first');
    await w.settled(id, 1);
    await w.say(id, 'second');
    await w.settled(id, 2);
    expect(fs.existsSync(path.join(w.cwd, 'a.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(w.cwd, 'b.txt'), 'utf8')).toBe('B');
  });
});

describe('reins run', () => {
  const run = async (hooked: boolean) => {
    const f = await fakeHome();
    const target = path.join(f.cwd, 'made.txt');
    f.fake.push(...(await import('./helpers.js')).repliesOf({ tools: [{ name: 'Write', input: { file_path: target, content: 'X' } }], text: 'Done.' }));
    if (hooked) put(f.dir, path.join(f.dir, 'mods'), { blocker: hookMod('blocker', 'PreToolUse', BLOCK_WRITE) });
    const wf = path.join(f.cwd, 'wf.reins.md');
    fs.writeFileSync(wf, ['---', 'reins: 1', 'name: hooked', 'budget: { turns: 30, minutes: 30 }', 'always: []', '---', '', '## phase go', '> Make the file.', ''].join('\n'));
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let out = '';
    stdout.on('data', (d) => (out += d));
    stderr.on('data', (d) => (out += d));
    const code = await Promise.race([
      main(['run', wf, '--yes'], { stdout, stderr, stdin: new PassThrough(), env: f.env, cwd: f.cwd }),
      new Promise<number>((_, no) => setTimeout(() => no(new Error(`reins run did not end. Output so far:\n${out}`)), 15_000)),
    ]);
    return { code, out, made: fs.existsSync(target), f };
  };

  it('without the hook the file is made (control)', async () => {
    const r = await run(false);
    expect(r.made, r.out).toBe(true);
  });

  it('a PreToolUse hook mod blocks the call in `reins run`: the file is not made', async () => {
    const r = await run(true);
    expect(r.made, r.out).toBe(false);
    expect(r.out).toContain('Not here.');
  });
});
