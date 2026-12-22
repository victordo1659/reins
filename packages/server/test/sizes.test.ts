// W59 T3: REINS_SIZES=1 tells what the first request of a chat is made of, in numbers and fixed words only; scripts/prompt-sizes.mjs prints just those lines.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loopTmp, rig, type Rig } from './loop-harness.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { findSkills } from '../src/skills.js';
import { loopEngine } from '../src/loop/engine.js';
import { openStore } from '../src/store.js';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { sizeLines } from '../src/loop/sizes.js';
import type { ToolSpec } from '../src/loop/types.js';

const script = () => import(pathToFileURL(fileURLToPath(new URL('../../../scripts/prompt-sizes.mjs', import.meta.url))).href) as Promise<{
  SIZE_LINE: RegExp;
  run(cli: string, io: { out(t: string): void; err(t: string): void }): number;
}>;

const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const tmp = (prefix: string) => {
  const d = loopTmp(prefix);
  dirs.push(d);
  return d;
};

/** One chat with a marker word in every place a person's text can be. */
async function world() {
  const r = await rig('openai-chat', { manifest: { id: 'p', instructions: ['zzfilename.md'] } });
  rigs.push(r);
  const store = openStore(':memory:');
  const cwd = tmp('zzfolder-');
  const home = tmp('reins-szh-');
  fs.writeFileSync(path.join(cwd, 'zzfilename.md'), 'zzfiletext: keep it small.\n## Project instructions (x)\nMCP tools: not a head.\n');
  const d = path.join(home, 'skills', 'zzskill');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: zzskill\ndescription: zzskilldesc about things\n---\nzzskillbody.\n');
  store.putSetting('loader.pinned', ['skill:zzskill']);
  const offered = { tools: [{ name: 'mcp__zzserver__zzmcptool', server: 'zzserver', tool: 'zzmcptool', description: 'zzmcpdesc does a thing.', inputSchema: { type: 'object' } }], notes: [], starting: [] };
  const deps: SessionDeps = {
    store, dir: home, env: () => ({}),
    makeEngine: (e) => loopEngine(r.p, r.wire, { ...r.host, ...e }, { sleep: async () => {}, random: () => 0 }),
    workRules: () => 'zzworkrules',
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined,
      guidance: () => 'zzguidance',
      mcpLabels: () => ['zzserver'], tools: () => [],
      templates: () => [{ id: 'zzplaybook', purpose: 'zzpurpose.', steps: 'zzsteps' }], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: (c) => findSkills({ home, cwd: c, sources: [] }),
      blocks: () => [],
    },
    mcp: { open: () => {}, starting: () => [], tools: () => offered, one: async () => offered, call: async () => ({ text: '', media: [] }), release: async () => {} } as unknown as NonNullable<SessionDeps['mcp']>,
    memoryFiles: { block: () => ({ skipped: [], text: '## About the user\nzzuser\n## This project\nzzmemory' }), move: async () => undefined, apply: async () => ({ answer: 'saved', changes: [] }) },
  };
  const s = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'p' }), true);
  return { r, s };
}

/** What went to stderr. */
function listen(): () => string[] {
  const got: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation(((t: unknown) => { got.push(String(t)); return true; }) as typeof process.stderr.write);
  return () => got.join('').split('\n').filter((l) => l.startsWith('size '));
}

const chars = (lines: string[], label: string): number => {
  const line = lines.find((l) => l.startsWith(`size ${label}: `));
  expect(line, label).toBeDefined();
  return Number(/: (\d+) (chars|bytes|tokens)/.exec(line!)![1]);
};

describe('REINS_SIZES=1', () => {
  it('tells the first call only, holds no text of the person, and the parts add up to what was sent', async () => {
    vi.stubEnv('REINS_SIZES', '1');
    const lines = listen();
    const { r, s } = await world();
    r.push({ text: 'hi', usage: { prompt_tokens: 100, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 30 } } }, { text: 'again' });
    s.message('zzmessage');
    await s.idle();
    const first = lines();
    s.message('zzsecond');
    await s.idle();
    expect(r.fake.requests).toHaveLength(2);
    expect(lines()).toEqual(first);   // one set of lines

    const body = r.fake.requests[0]!.body;
    const sent = JSON.stringify(body);
    for (const m of ['zzfolder', 'zzfiletext', 'zzfilename', 'zzuser', 'zzmemory', 'zzskill', 'zzskillbody', 'zzserver', 'zzmcptool', 'zzplaybook', 'zzguidance', 'zzworkrules', 'zzmessage']) {
      expect(sent, `${m} is in the request`).toContain(m);
    }
    expect(first.join('\n').toLowerCase()).not.toContain('zz');
    const { SIZE_LINE } = await script();
    for (const l of first) expect(l).toMatch(SIZE_LINE);

    // system + the blank line + tail is the one system message of this wire
    const system = String(body.messages[0].content);
    const parts = first.filter((l) => /^size (first line|work rules|guidance \d|project file \d|names [^:]+|pinned texts|memory block|joins|trust note):/.test(l));
    expect(parts.reduce((n, l) => n + Number(/: (\d+) chars/.exec(l)![1]), 0) + 2).toBe(system.length);
    expect(chars(first, 'names Playbooks')).toBe('Playbooks: zzplaybook\n'.length);
    expect(chars(first, 'names MCP tools')).toBe('MCP tools (put the prefix in front of the name):\nmcp__zzserver__: zzmcptool\n'.length);
    expect(first.find((l) => l.startsWith('size names MCP tools'))).toMatch(/, 1 names$/);
    expect(first.find((l) => l.startsWith('size names Playbooks'))).toMatch(/, 1 names$/);
    for (const label of ['names counts line', 'pinned texts', 'memory block', 'trust note', 'guidance 1', 'project file 1', 'tool Read', 'all tools', 'all messages']) expect(chars(first, label)).toBeGreaterThan(0);
    expect(chars(first, 'body sent')).toBe(Buffer.byteLength(sent));
    expect(chars(first, 'provider count')).toBe(100);
    // W60: our own tools go by name, sized as sent
    const find = body.tools.map((t: { function: { name: string; description: string; parameters: unknown } }) => t.function).find((t: { name: string }) => t.name === 'reins_find');
    expect(chars(first, 'tool reins_find')).toBe(JSON.stringify({ name: find.name, description: find.description, schema: find.parameters }).length);
  }, 60_000);

  it('numbers every tool that is not ours, and counts only what is sent', async () => {
    const own = AGENT_TOOL_SPECS.find((t) => t.name === 'reins_find')!;
    const sent = { name: own.name, description: own.description, schema: own.schema };
    const lines = sizeLines({ cwd: 'c', platform: 'win32', tools: [], nonce: 'n' }, {
      model: 'm', system: '', messages: [],
      tools: [
        { ...own, words: 'x'.repeat(500), readOnly: true } as ToolSpec,
        { name: 'zzmemtool', description: 'zzdesc', schema: {} },
        { name: 'mcp__zzserver__zzmcptool', description: 'zzdesc', schema: {} },
      ],
    });
    const { SIZE_LINE } = await script();
    for (const l of lines) expect(l).toMatch(SIZE_LINE);
    expect(chars(lines, 'tool reins_find')).toBe(JSON.stringify(sent).length);
    expect(chars(lines, 'all tools')).toBe(['tool reins_find', 'tool 1', 'tool 2'].reduce((n, l) => n + chars(lines, l), 0));
    expect(lines.join('\n')).not.toContain('zz');
  });

  it('writes nothing without the variable', async () => {
    vi.stubEnv('REINS_SIZES', '');
    const lines = listen();
    const { r, s } = await world();
    r.push({ text: 'hi' });
    s.message('yo');
    await s.idle();
    expect(r.fake.requests).toHaveLength(1);
    expect(lines()).toEqual([]);
  }, 60_000);
});

describe('scripts/prompt-sizes.mjs', () => {
  /** A fake CLI: `status` prints `status`; `ask` leaves a file and writes a reply and some lines. */
  const fakeCli = (status: string, askErr = '') => {
    const d = tmp('reins-szc-');
    const cli = path.join(d, 'cli.mjs');
    const ran = path.join(d, 'ran.json');
    fs.writeFileSync(cli, [
      "import fs from 'node:fs';",
      `if (process.argv[2] === 'status') { console.log(${JSON.stringify(status)}); process.exit(0); }`,
      `fs.writeFileSync(${JSON.stringify(ran)}, JSON.stringify({ args: process.argv.slice(2), sizes: process.env.REINS_SIZES }));`,
      "console.log('size stdout: 1 chars');",
      `process.stderr.write(${JSON.stringify(askErr)});`,
    ].join('\n'));
    return { cli, ran };
  };
  const go = async (cli: string) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = (await script()).run(cli, { out: (t) => out.push(t), err: (t) => err.push(t) });
    return { code, out, err: err.join('\n') };
  };

  it('stops when something runs, and never runs ask', async () => {
    const f = fakeCli('running    proj  a chat');
    const got = await go(f.cli);
    expect(got.code).toBe(1);
    expect(got.out).toEqual([]);
    expect(got.err).toContain('Close Reins');
    expect(fs.existsSync(f.ran)).toBe(false);
  });

  it('prints only the size lines of stderr', async () => {
    const f = fakeCli('Reins is not running, so nothing is running.', 'a warning\r\nsize first line: 10 chars, 3 chars/4\r\nsize my_secret: 1\nsize tool 1: 5 chars, 2 chars/4\n  size indented: 1\nsize of the reply is all plain words\n');
    const got = await go(f.cli);
    expect(got.code).toBe(0);
    expect(got.out).toEqual(['size first line: 10 chars, 3 chars/4', 'size tool 1: 5 chars, 2 chars/4']);
    expect(JSON.parse(fs.readFileSync(f.ran, 'utf8'))).toEqual({ args: ['ask', 'yo', '--no-review'], sizes: '1' });
  });

  it('says so and exits 1 when no line came', async () => {
    const got = await go(fakeCli('Reins is not running, so nothing is running.', 'oops\n').cli);
    expect(got.code).toBe(1);
    expect(got.out).toEqual([]);
    expect(got.err).toContain('No size lines');
  });
});
