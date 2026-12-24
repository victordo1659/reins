// The MCP pool against the fake stdio server (fixtures/mcp-fake.mjs), started under the real holder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerParts, createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { spawnHeld } from '../src/proc.js';
import { alive, until } from './helpers.js';
import type { Media } from '@reins/core';

const FAKE = path.join(import.meta.dirname, 'fixtures', 'mcp-fake.mjs');
let dir: string;
let folder: string;
let held: Array<ReturnType<typeof spawnHeld>> = [];
let keys: Record<string, string> = {};
let stored: Array<{ buf: Buffer; name: string }> = [];
const pools: Array<ReturnType<typeof createMcpPool>> = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-pool-'));
  folder = path.join(dir, 'proj');
  fs.mkdirSync(folder);
  held = [];
  keys = {};
  stored = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  for (const h of held) h.link.destroy();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let died: Array<[string, string, string]> = [];
const pool = () => {
  died = [];
  const p = createMcpPool({
    onDied: (cwd, id, words) => { died.push([cwd, id, words]); },
    env: () => ({ ...process.env, MCP_FAKE_FILE: path.join(dir, 'cancelled.txt') }),
    key: (id, name) => keys[`${id}:${name}`],
    redact: (s) => s.replaceAll('sk-fake-123', '[hidden]'),
    putMedia: async (buf, name) => { stored.push({ buf, name }); return { kind: 'image', mime: 'image/png', name, size: buf.length, sha: 'a'.repeat(64), tokens: 1600 }; },
    spawn: (cmd, o) => { const h = spawnHeld(cmd, o); held.push(h); return h; },
  });
  pools.push(p);
  return p;
};
const node = (...args: string[]) => `"${process.execPath}" ${args.map((a) => `"${a}"`).join(' ')}`;
const fake = (flags: string[] = [], over: Partial<McpServer> = {}): McpServer => ({ id: 'fake', label: 'Fake', command: node(FAKE, ...flags), ...over });
/** A server of its own with exactly this tool list; `onCall` is the code a call runs. */
const small = (tools: unknown[], onCall = ''): McpServer => {
  const f = path.join(dir, 'small.mjs');
  fs.writeFileSync(f, `import { spawn } from 'node:child_process'; import fs from 'node:fs'; import readline from 'node:readline';
const out = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  if (m.method === 'initialize') out(m.id, { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } });
  if (m.method === 'tools/list') out(m.id, { tools: ${JSON.stringify(tools)} });
  if (m.method === 'tools/call') { ${onCall} }
}).on('close', () => process.exit(0));`);
  return { id: 'fake', label: 'Fake', command: node(f) };
};
const live = () => new AbortController().signal;
/** Waits for one server alone (the test servers are mostly "fake"), as the loader does. */
const ready = (p: ReturnType<typeof createMcpPool>, cwd: string, signal: AbortSignal, id = 'fake') => p.one(cwd, id, signal);
const names = (r: { tools: Array<{ name: string }> }) => r.tools.map((t) => t.name);

describe('the MCP pool', () => {
  it('1 a chat opening starts the server; two chats share one process; the names are mcp__id__tool', async () => {
    const p = pool();
    await p.sync([fake()]);
    p.open(folder);
    p.open(folder);
    const r = await ready(p, folder, live());
    expect(held).toHaveLength(1);
    expect(names(r)).toEqual(['mcp__fake__echo', 'mcp__fake__slow', 'mcp__fake__spawn', 'mcp__fake__fail', 'mcp__fake__big', 'mcp__fake__data']);
    expect(r.notes).toEqual([]);
    expect(p.describe('mcp__fake__echo')).toBe('The echo tool.');
    expect(await p.call(folder, 'mcp__fake__echo', { text: 'hi' }, live())).toEqual({ text: 'echo {"text":"hi"} key=', media: [] });
    expect(p.status('fake')).toMatchObject({ state: 'running', tools: 6, offered: 6 });
    // A second folder is its own process.
    const other = path.join(dir, 'other');
    fs.mkdirSync(other);
    await ready(p, other, live());
    expect(held).toHaveLength(2);
  });

  it('2 a bad name, the user list and --odd give "not offered" lines; nothing is cut silently', async () => {
    const p = pool();
    await p.sync([fake(['--odd'], { tools: ['echo', 'odd', 'data'] })]);
    const r = await ready(p, folder, live());
    expect(names(r)).toEqual(['mcp__fake__echo', 'mcp__fake__data']);
    const s = p.status('fake');
    expect(s.tools).toBe(7);
    expect(s.notOffered).toEqual(expect.arrayContaining([
      { tool: 'odd', why: 'input is not an object' }, { tool: 'slow', why: 'not in your list' }]));
    expect(s.tokens).toBeGreaterThan(0);
    // A name over 64 characters, and one a model API refuses.
    const long = pool();
    await long.sync([fake([], { id: 'a'.repeat(60) })]);
    await ready(long, folder, live(), 'a'.repeat(60));
    expect(long.status('a'.repeat(60)).notOffered).toContainEqual({ tool: 'echo', why: 'name too long' });
    const odd = pool();
    await odd.sync([fake([], { id: 'bad.id' })]);
    await ready(odd, folder, live(), 'bad.id');
    expect(odd.status('bad.id').notOffered).toContainEqual({ tool: 'echo', why: 'name has characters a model cannot take' });
  });

  it('2b a broken entry in the tool list (null, no name) is left out; the good tools stay', async () => {
    const p = pool();
    await p.sync([small([{ name: 'good', inputSchema: { type: 'object' } }, null, { inputSchema: { type: 'object' } }, 'x', { name: 7 }, { name: 'also', inputSchema: { type: 'object' } }])]);
    const r = await ready(p, folder, live());
    expect(r.notes).toEqual([]);
    expect(names(r)).toEqual(['mcp__fake__good', 'mcp__fake__also']);
    expect(p.status('fake')).toMatchObject({ state: 'running', tools: 2 });
  });

  it('2c a server that dies in a call and leaves a child with its pipes open ends the call, and a stop does not wait for that child', async () => {
    const p = pool();
    const pidFile = path.join(dir, 'pid.txt');
    // The child holds the server's stdout and stderr, as a browser or a daemon started with inherited pipes does.
    await p.sync([small([{ name: 'die', inputSchema: { type: 'object' } }], `const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: ${JSON.stringify(os.tmpdir())}, stdio: ['ignore', 'inherit', 'inherit'], detached: true, windowsHide: true });
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
      process.stderr.write('gone\\n', () => process.exit(3));`)]);
    await ready(p, folder, live());
    try {
      const late = <T>(x: Promise<T>) => Promise.race([x.catch((e: Error) => e.message), new Promise<string>((ok) => { setTimeout(() => ok('STUCK'), 10_000); })]);
      expect(await late(p.call(folder, 'mcp__fake__die', {}, live()))).toContain('MCP server Fake');
      expect(await late(p.stopAll())).toBeUndefined();
    } finally {
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      if (alive(pid)) process.kill(pid);
      await until(() => !alive(pid), 15_000); // it holds the test's folder until it is gone
    }
  }, 60_000);

  it('3 a clean stop: the server exits within 3 s of stdin end; stopAll resolves only after the exit', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    const t = Date.now();
    await p.stopAll();
    expect(Date.now() - t).toBeLessThan(3000);
    expect(held[0]!.child.exitCode).not.toBeNull();
  });

  it('4a no orphan: the life link closed ends the server and its grandchild', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    const grand = Number((await p.call(folder, 'mcp__fake__spawn', {}, live())).text);
    expect(alive(grand)).toBe(true);
    held[0]!.link.destroy();
    await until(() => !alive(grand), 15_000);
    await until(() => held[0]!.child.exitCode !== null || held[0]!.child.signalCode !== null, 15_000);   // on Linux the holder ends its own group with SIGKILL: an exit by signal
  });

  it('4b no orphan: a server that ignores stdin end is killed after 3 s, its grandchild too', async () => {
    const p = pool();
    await p.sync([fake(['--ignore-stdin'])]);
    await ready(p, folder, live());
    const grand = Number((await p.call(folder, 'mcp__fake__spawn', {}, live())).text);
    expect(alive(grand)).toBe(true);
    const t = Date.now();
    await p.stopAll();
    expect(Date.now() - t).toBeGreaterThanOrEqual(2900);
    await until(() => !alive(grand), 15_000);
    expect(held[0]!.child.exitCode !== null || held[0]!.child.signalCode !== null).toBe(true);
  });

  it('W58 a server that dies while idle is told once, starts again at the next use, and the first result says so', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    held[0]!.link.destroy();   // no call is open
    await until(() => died.length === 1, 15_000);
    expect(died[0]).toEqual([folder, 'fake', expect.stringMatching(/^MCP server Fake stopped\..* Reins starts it again with the next message\.$/)]);
    expect(p.status('fake')).toMatchObject({ state: 'failed', ran: true });
    // No tools() first: the call itself starts it and waits.
    const first = await p.call(folder, 'mcp__fake__echo', { text: 'a' }, live());
    expect(first.text).toBe('[Reins: MCP server Fake had stopped and was started again. What it held in memory is gone.]\necho {"text":"a"} key=');
    expect((await p.call(folder, 'mcp__fake__echo', { text: 'b' }, live())).text).toBe('echo {"text":"b"} key=');
    expect(held).toHaveLength(2);
    expect(died).toHaveLength(1);
  });

  it('W58 a death under a call is told by the call alone', async () => {
    const p = pool();
    await p.sync([fake(['--die'])]);
    await ready(p, folder, live());
    await expect(p.call(folder, 'mcp__fake__die', {}, live())).rejects.toThrow(/MCP server Fake stopped/);
    await until(() => p.status('fake').state === 'failed', 15_000);
    expect(died).toEqual([]);
  });

  it('W58 F1 a restart that fails says why, to the agent and in one row', async () => {
    // Runs the fake server the first time; once the flag file is there, it ends at once with a line.
    const flag = path.join(dir, 'broken');
    const script = path.join(dir, 'once.mjs');
    fs.writeFileSync(script, `import { spawn } from 'node:child_process';\nimport fs from 'node:fs';\nif (fs.existsSync(${JSON.stringify(flag)})) { process.stderr.write('the port is taken\\n'); process.exit(1); }\nspawn(process.execPath, [${JSON.stringify(FAKE)}], { stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 1));\n`);
    const p = pool();
    await p.sync([{ id: 'fake', label: 'Fake', command: node(script) }]);
    await ready(p, folder, live());
    fs.writeFileSync(flag, '');
    held[0]!.link.destroy();
    await until(() => died.length === 1, 15_000);
    await expect(p.call(folder, 'mcp__fake__echo', {}, live())).rejects.toThrow('The MCP tool mcp__fake__echo is not available. MCP server Fake did not start: the port is taken.');
    await expect(p.call(folder, 'mcp__fake__echo', {}, live())).rejects.toThrow('did not start: the port is taken.');
    expect(died.slice(1)).toEqual([[folder, 'fake', 'MCP server Fake could not be started again: the port is taken. Its tools are not in this chat.']]);
    expect(held).toHaveLength(2);
  });

  it('W58 F1 the row of a server that stops while idle ends its last line with a full stop', async () => {
    const p = pool();
    await p.sync([fake(['--exit-in', '1'])]);
    await ready(p, folder, live());
    await until(() => died.length === 1, 15_000);
    expect(died[0]![2]).toBe('MCP server Fake stopped. Its last line was: fake server gave up. Reins starts it again with the next message.');
  });

  const GAVE_UP = 'Reins does not start it again for now: it stopped 3 times in 10 minutes.';

  it('W58 F1 a server that dies three times in 10 minutes is left alone, and it is said once; later it starts again', async () => {
    const p = pool();
    await p.sync([fake()]);
    for (let i = 0; i < 3; i++) {
      await ready(p, folder, live());
      expect(held).toHaveLength(i + 1);
      held[i]!.link.destroy();
      await until(() => died.length === i + 1, 15_000);
    }
    expect(died.map((d) => d[2].includes(GAVE_UP))).toEqual([false, false, true]);
    expect(died[2]![2]).not.toContain('with the next message');
    p.tools(folder);
    p.open(folder);
    await expect(p.call(folder, 'mcp__fake__echo', {}, live())).rejects.toThrow(GAVE_UP);
    expect((await ready(p, folder, live())).notes).toEqual([`MCP server Fake stopped. ${GAVE_UP} Its tools are not in this chat.`]);
    expect(held).toHaveLength(3);
    expect(died).toHaveLength(3);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    p.open(folder);
    expect(held).toHaveLength(4);
  }, 60_000);

  it('W58 F1 three deaths under a call: the third says so, and no restart follows', async () => {
    const p = pool();
    await p.sync([fake(['--die'])]);
    await ready(p, folder, live());
    const words: string[] = [];
    for (let i = 0; i < 3; i++) {
      await p.call(folder, 'mcp__fake__die', {}, live()).catch((e: Error) => words.push(e.message));
      await until(() => p.status('fake').state === 'failed', 15_000);
    }
    expect(words.map((w) => w.includes(GAVE_UP))).toEqual([false, false, true]);
    await expect(p.call(folder, 'mcp__fake__die', {}, live())).rejects.toThrow('not available');
    expect(held).toHaveLength(3);
    expect(died).toEqual([]);
  }, 60_000);

  it('5 --crash is failed with its stderr line, a note in the chat, and a chat opening tries again', async () => {
    const p = pool();
    await p.sync([fake(['--crash'])]);
    const r = await ready(p, folder, live());
    expect(r.tools).toEqual([]);
    expect(r.notes).toEqual(['MCP server Fake did not start: fake server crashed on purpose. Its tools are not in this chat.']);
    expect(p.status('fake')).toMatchObject({ state: 'failed', words: 'fake server crashed on purpose' });
    // Not a loop: a turn does not start it again, a chat opening does.
    await ready(p, folder, live());
    expect(held).toHaveLength(1);
    p.open(folder);
    await ready(p, folder, live());
    expect(held).toHaveLength(2);
  });

  it('6 a missing key: "Needs a key", not started; adding it starts the server with the key in its env', async () => {
    const p = pool();
    const server = fake([], { keys: ['MCP_FAKE_KEY'] });
    await p.sync([server]);
    const r = await ready(p, folder, live());
    expect(held).toHaveLength(0);
    expect(r.tools).toEqual([]);
    expect(r.notes).toEqual(['MCP server Fake needs its key MCP_FAKE_KEY, so its tools are not in this chat. Add it in Mods.']);
    expect(p.status('fake').state).toBe('needs-key');
    keys['fake:MCP_FAKE_KEY'] = 'sk-fake-123';
    await p.sync([server]);
    expect(p.status('fake').state).toBe('waiting');
    const again = await ready(p, folder, live());
    expect(held).toHaveLength(1);
    expect(again.notes).toEqual([]);
    // The server says its real key back; the pool hides it.
    expect(await p.call(folder, 'mcp__fake__echo', {}, live())).toEqual({ text: 'echo {} key=[hidden]', media: [] });
  });

  it('7 one chat\'s abort during the start ends its wait only; the start goes on for the other', async () => {
    const delay = path.join(dir, 'delay.mjs');
    fs.writeFileSync(delay, `import { spawn } from 'node:child_process';\nsetTimeout(() => spawn(process.execPath, [${JSON.stringify(FAKE)}], { stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 1)), 1500);\n`);
    const p = pool();
    await p.sync([{ id: 'fake', label: 'Fake', command: node(delay) }]);
    p.open(folder);
    expect(p.starting(folder)).toEqual(['Fake']);
    const ac = new AbortController();
    const first = ready(p, folder, ac.signal);
    const second = ready(p, folder, live());
    setTimeout(() => ac.abort(), 100);
    const t = Date.now();
    expect((await first).tools).toEqual([]);
    expect(Date.now() - t).toBeLessThan(1000);
    expect(names(await second)).toContain('mcp__fake__echo');
    expect(held).toHaveLength(1);
    // A signal that is already aborted never waits and never throws.
    const quick = pool();
    await quick.sync([{ id: 'fake', label: 'Fake', command: node(delay) }]);
    const stopped = new AbortController();
    stopped.abort();
    expect((await ready(quick, folder, stopped.signal)).tools).toEqual([]);
  });

  it('8a timeout set: the start and a call end with words', async () => {
    const p = pool();
    await p.sync([fake(['--hang-init'], { timeout: 1 })]);
    const r = await ready(p, folder, live());
    expect(r.notes).toEqual(['MCP server Fake did not start: no answer within 1 s. Its tools are not in this chat.']);
    const q = pool();
    await q.sync([fake([], { timeout: 1 })]);
    await ready(q, folder, live());
    await expect(q.call(folder, 'mcp__fake__slow', {}, live())).rejects.toThrow('MCP server Fake did not answer within 1 s.');
    // The fake writes the file when the cancel arrives, which can land after the rejection.
    await until(() => fs.existsSync(path.join(dir, 'cancelled.txt')));
    expect(fs.readFileSync(path.join(dir, 'cancelled.txt'), 'utf8')).toBe('cancelled');
  });

  it('8b none set: no timer at all; Stop ends a call at once', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    // The start has its own bound (START_SECS); a call has none.
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const ac = new AbortController();
    const call = p.call(folder, 'mcp__fake__slow', {}, ac.signal);
    setTimeout(() => ac.abort(new Error('Stopped.')), 50);
    await expect(call).rejects.toThrow('Stopped.');
    // Only the test's own 50 ms timer ran.
    expect(timers.mock.calls.filter((c) => c[1] !== 50)).toEqual([]);
    await until(() => fs.existsSync(path.join(dir, 'cancelled.txt')));
    // The process stays for the other chats.
    expect((await p.call(folder, 'mcp__fake__echo', {}, live())).text).toContain('echo');
  });

  it('9 sync stops a removed or changed server; release stops a folder; a server added later is started by the next turn', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    await p.sync([fake([], { tools: ['echo'] })]);
    expect(held[0]!.child.exitCode).not.toBeNull();
    expect(names(await ready(p, folder, live()))).toEqual(['mcp__fake__echo']);
    await p.sync([]);
    expect(names(await ready(p, folder, live()))).toEqual([]);
    expect(held[1]!.child.exitCode).not.toBeNull();
    await p.sync([fake()]);
    await ready(p, folder, live());
    expect(held).toHaveLength(3);
    await p.release(folder);
    expect(held[2]!.child.exitCode).not.toBeNull();
    expect(p.status('fake').state).toBe('waiting');
  });

  it('10 a server that dies by itself is failed with its stderr line; a call to a tool not offered throws', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    await expect(p.call(folder, 'mcp__fake__nope', {}, live())).rejects.toThrow('not available');
    held[0]!.link.destroy();
    await until(() => p.status('fake').state === 'failed', 15_000);
    expect(p.status('fake').words).toContain('stopped');
  });

  it('11 the answer in parts: text joined, structuredContent, isError, a tool answer with no text', async () => {
    const put = async (buf: Buffer, name: string) => ({ kind: 'image', mime: 'image/png', name, size: buf.length, sha: 'b'.repeat(64), tokens: 1600 }) as Media;
    expect(await answerParts({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }, put)).toEqual({ text: 'a\nb', media: [] });
    expect(await answerParts({ content: [], structuredContent: { n: 7 } }, put)).toEqual({ text: '{"n":7}', media: [] });
    expect((await answerParts({ content: [{ type: 'text', text: 'it failed' }], isError: true }, put)).text).toBe('The tool reported an error: it failed');
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    expect(await p.call(folder, 'mcp__fake__data', {}, live())).toEqual({ text: '{"n":7}', media: [] });
    expect((await p.call(folder, 'mcp__fake__fail', {}, live())).text).toBe('The tool reported an error: it failed');
  });

  it('12 image, audio and resource blob blocks become media through put; resource text and a link join the text', async () => {
    const png = Buffer.from('iVBORw0KGgo=', 'base64');
    const made: Array<{ n: number; name: string }> = [];
    const put = async (buf: Buffer, name: string) => { made.push({ n: buf.length, name }); return { kind: 'image', mime: 'image/png', name, size: buf.length, sha: 'c'.repeat(64), tokens: 1600 } as Media; };
    const r = await answerParts({ content: [
      { type: 'text', text: 'hello' },
      { type: 'image', mimeType: 'image/png', data: png.toString('base64') },
      { type: 'audio', mimeType: 'audio/wav', data: png.toString('base64') },
      { type: 'resource', resource: { uri: 'file:///a/doc.pdf', mimeType: 'application/pdf', blob: png.toString('base64') } },
      { type: 'resource', resource: { uri: 'file:///a/n.txt', text: 'from a resource' } },
      { type: 'resource_link', uri: 'https://x.test/y' },
    ] }, put);
    expect(r.text).toBe('hello\nfrom a resource\nhttps://x.test/y');
    expect(r.media).toHaveLength(3);
    expect(made).toEqual([{ n: 8, name: 'image.png' }, { n: 8, name: 'audio.wav' }, { n: 8, name: 'doc.pdf' }]);
    // An image alone: no text at all, so no empty text part is invented here.
    expect((await answerParts({ content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }] }, put)).text).toBe('');
  });

  it('13 the shot tool (--shot): the pool stores the image and hands back its ref', async () => {
    const p = pool();
    await p.sync([fake(['--shot'])]);
    await ready(p, folder, live());
    const r = await p.call(folder, 'mcp__fake__shot', {}, live());
    expect(r.text).toBe('a blue square');
    expect(r.media).toHaveLength(1);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.buf.subarray(0, 4).toString('hex')).toBe('89504e47');
  });

  it('14 an answer over 4 MB now passes', async () => {
    const p = pool();
    await p.sync([fake()]);
    await ready(p, folder, live());
    expect((await p.call(folder, 'mcp__fake__big', {}, live())).text).toHaveLength(5 * 1024 * 1024);
  });

  it('15 tools() returns at once while one server hangs, and names it as starting', async () => {
    const p = pool();
    await p.sync([fake(['--hang-init'], { id: 'hang', label: 'Hang' }), fake([], { id: 'good', label: 'Good', triggers: ['echo it'] })]);
    p.open(folder);
    await until(() => p.status('good').state === 'running', 15_000);
    const t = Date.now();
    const r = p.tools(folder);
    expect(Date.now() - t).toBeLessThan(200);
    expect(r.starting).toEqual(['Hang']);
    expect(r.startingIds).toEqual(['hang']);
    expect(r.notes).toEqual([]);
    expect(r.tools.every((o) => o.server === 'good')).toBe(true);
    // Each offered tool carries its server's triggers.
    expect(r.tools[0]!.triggers).toEqual(['echo it']);
  });

  it('16 tools() starts a server switched on after the first call', async () => {
    const p = pool();
    await p.sync([fake()]);
    expect(p.tools(folder).tools).toEqual([]);
    expect(held).toHaveLength(1);
    await p.sync([fake(), fake([], { id: 'late', label: 'Late' })]);
    expect(p.tools(folder).starting).toContain('Late');
    expect(held).toHaveLength(2);
    await until(() => p.status('late').state === 'running', 15_000);
    expect(names(p.tools(folder))).toContain('mcp__late__echo');
  });

  it('17 one() waits for its server only, and a Stop ends it', async () => {
    const p = pool();
    await p.sync([fake(['--hang-init'], { id: 'hang', label: 'Hang' }), fake(['--slow-init', '1'], { id: 'slow', label: 'Slow' })]);
    const t = Date.now();
    const r = await p.one(folder, 'slow', live());
    expect(Date.now() - t).toBeLessThan(10_000);
    expect(names(r)).toContain('mcp__slow__echo');
    expect(r.starting).toEqual([]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const s = Date.now();
    const stopped = await p.one(folder, 'hang', ac.signal);
    expect(Date.now() - s).toBeLessThan(1500);
    expect(stopped).toEqual({ tools: [], notes: [], starting: ['Hang'], startingIds: ['hang'] });
  });

  it('18 a hanging start fails at the start bound with words (the mod timeout stands in for START_SECS)', async () => {
    const p = pool();
    await p.sync([fake(['--hang-init'], { timeout: 1 })]);
    const r = await p.one(folder, 'fake', live());
    expect(r.notes).toEqual(['MCP server Fake did not start: no answer within 1 s. Its tools are not in this chat.']);
    expect(r.starting).toEqual([]);
  });

  it('18b a server with no timeout still gets the 60 s start bound', async () => {
    const p = pool();
    await p.sync([fake()]);
    const timers = vi.spyOn(globalThis, 'setTimeout');
    await p.one(folder, 'fake', live());
    expect(timers.mock.calls.some((c) => c[1] === 60_000)).toBe(true);
  });
  it('19 --many N adds N described tools', async () => {
    const p = pool();
    await p.sync([fake(['--many', '40'])]);
    const r = await p.one(folder, 'fake', live());
    expect(r.tools).toHaveLength(46);
    expect(r.tools.at(-1)).toMatchObject({ name: 'mcp__fake__extra_40', description: expect.stringContaining('40') });
  });
});