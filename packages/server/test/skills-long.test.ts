// A long skill reaches the model whole: its own limit is far over the one of the project's instruction files, and no later limit cuts it again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runOptions } from '../src/drive.js';
import { clearOldResults, lostRulesText, tokensOf, type LoadInfo } from '../src/loop/compact.js';
import type { Msg } from '../src/loop/types.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { findSkills, readSkill } from '../src/skills.js';
import { openStore } from '../src/store.js';
import { loopTmp, rig, toolResults, type Rig } from './loop-harness.js';
import { usePack } from './pack-helper.js';

usePack();
vi.setConfig({ testTimeout: 60_000 });

const tmps: string[] = [];
const rigs: Rig[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-long-'))); tmps.push(d); return d; };
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const LAST = (name: string) => `The very last rule of ${name}: LAST-LINE-7731.`;
/** A skill body of about `chars` characters of numbered rules under headings, with a last line of its own. */
function long(name: string, chars: number): string {
  const lines = [`# ${name}`];
  let size = 0;
  for (let i = 1; size < chars; i++) {
    const l = i % 100 === 0 ? `## Part ${i / 100}` : `${i}. A rule of ${name} that the agent has to follow in its work.`;
    lines.push(l);
    size += l.length + 1;
  }
  return [...lines, LAST(name)].join('\n');
}
const save = (home: string, name: string, body: string) => {
  const dir = path.join(home, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: A long test skill\n---\n${body}\n`);
};
const get = (home: string, name: string) => findSkills({ home, cwd: home, sources: [] }).find((s) => s.name === name)!;

/** A real session on the real loop engine; only the provider is a fake one, so `requests` holds what a model would get. */
async function chat(skills: Record<string, number>, pinned: string[] = []) {
  const home = tmp();
  for (const [n, chars] of Object.entries(skills)) save(home, n, long(n, chars));
  const r = await rig('anthropic-messages', { strictPairs: true, manifest: { models: [{ id: 'm', context: 1_000_000, maxOutput: 100 }] } });
  rigs.push(r);
  const store = openStore(':memory:');
  const agentTools: NonNullable<SessionDeps['agentTools']> = {
    repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
    stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined, templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
    skills: (cwd) => findSkills({ home, cwd, sources: [] }), mcpLabels: () => [], blocks: () => [],
  };
  const deps: SessionDeps = { store, dir: tmp(), agentTools, makeEngine: ({ onApprove }) => ({ ...r.engine, open: (o) => r.open({ ...o, onApprove }) }) };
  store.putSetting('autoApprove', true);
  if (pinned.length) store.putSetting('loader.pinned', pinned);
  const s = openSession(deps, store.createSession({ id: 's1', cwd: loopTmp('reins-long-'), engine: 'claude-sub' }), true);
  tmps.push(s.info().cwd);
  return { r, s, home };
}
const load = (id: string) => ({ toolCalls: [{ id: 'a', name: 'reins_load', args: JSON.stringify({ id }) }] });

describe('a skill of 100,000 characters', () => {
  it('loaded by the agent: the request holds its last line, with nothing cut out', async () => {
    const x = await chat({ big: 100_000 });
    x.r.push(load('skill:big'), { text: 'done' });
    x.s.message('go');
    await x.s.idle();
    const got = toolResults(x.r.fake.requests[1]!.body)[0]!.content;
    expect(got).toContain(LAST('big'));
    expect(got).toContain(long('big', 100_000));
    expect(got).not.toContain('are not shown here');
    expect(got).not.toContain('[cut');
  });

  it('attached to a message: the request holds its last line', async () => {
    const x = await chat({ big: 100_000 });
    x.r.push({ text: 'done' });
    x.s.message('go', [], undefined, ['big']);
    await x.s.idle();
    expect(JSON.stringify(x.r.fake.requests[0]!.body)).toContain(LAST('big'));
  });

  it('several attached at once share the room, so a message cannot fill the window', async () => {
    const x = await chat({ one: 100_000, two: 100_000, three: 100_000, four: 100_000 });
    x.r.push({ text: 'done' });
    x.s.message('go', [], undefined, ['one', 'two', 'three', 'four']);
    await x.s.idle();
    const sent = JSON.stringify(x.r.fake.requests[0]!.body);
    expect(sent).toContain(LAST('one'));
    expect(sent.length).toBeLessThan(230_000);
    expect(sent.match(/\[cut: /g)).toHaveLength(3);
  });

  it('pinned: it sits in every request, so it keeps the small limit', async () => {
    const x = await chat({ big: 100_000 }, ['skill:big']);
    x.r.push({ text: 'done' });
    x.s.message('go');
    await x.s.idle();
    const system = JSON.stringify(x.r.fake.requests[0]!.body);
    expect(system).toContain('[skill big begins]');
    expect(system).not.toContain(LAST('big'));
    expect(system).toContain('[cut: ');
    expect(system.length).toBeLessThan(60_000);
  });

  it('named by a step: whole, and a second long one in the same step gets what room is left', async () => {
    const home = tmp();
    save(home, 'big', long('big', 100_000));
    const o = runOptions({ say: () => {} } as never, { workflow: {} as never, engine: {} as never, cwd: home, resolveBlock: () => undefined, onEvent: () => {}, skills: { find: () => findSkills({ home, cwd: home, sources: [] }) } });
    expect(await o.skillText!('big', 0)).toContain(LAST('big'));
    const second = (await o.skillText!('big', 100_000))!;
    expect(second).not.toContain(LAST('big'));
    expect(second.length).toBeLessThan(26_000);
  });
});

describe('a skill over its limit', () => {
  it('ends with how much is missing and where: the headings of that part with the line each stands on', async () => {
    const home = tmp();
    const body = long('huge', 150_000).replace('## Part 22\n', '## Part 22\n```sh\n## not a heading\n```\n');
    save(home, 'huge', body);
    const got = (await readSkill(get(home, 'huge'))).text;
    const file = path.join(home, 'skills', 'huge', 'SKILL.md');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const m = /\[cut: about ([\d,]+) more characters, from line (\d+) of ([\d,]+), are in (.+?)\. Read that file/.exec(got)!;
    expect(m).not.toBeNull();
    expect(m[4]).toBe(fs.realpathSync(file));
    expect(Number(m[1]!.replace(/,/g, ''))).toBeGreaterThan(30_000);
    const from = Number(m[2]);
    expect(got).toContain(lines[from - 2]!);       // the line before is there whole
    const listed = [...got.matchAll(/^line (\d+): (.+)$/gm)].map((x) => [Number(x[1]), x[2]] as const);
    expect(listed.length).toBeGreaterThan(2);
    for (const [n, text] of listed) { expect(lines[n - 1]).toBe(text); expect(n).toBeGreaterThanOrEqual(from); }
    expect(listed.map((x) => x[1])).toEqual(lines.slice(from - 1).filter((l) => l.startsWith('## Part')));
  });

  it('lists at most 40 headings, each short and with secrets hidden', async () => {
    const home = tmp();
    save(home, 'heads', `${'x'.repeat(121_000)}\n${Array.from({ length: 60 }, (_, i) => `## H${i} SECRET ${'y'.repeat(300)}`).join('\n')}`);
    const got = (await readSkill(get(home, 'heads'), undefined, { redact: (t, max) => t.replace(/SECRET/g, '[key]').slice(0, max) })).text;
    expect(got.match(/^line \d+: /gm)).toHaveLength(40);
    expect(got).toContain('(and 20 more)');
    expect(got).not.toContain('SECRET');
    expect(got.length).toBeLessThan(127_000);
  });
});

describe('a long chat', () => {
  const info = new Map<string, LoadInfo>([['l', { id: 'skill:big', load: true, unloadable: false }]]);
  const round = (id: string, name: string, args: unknown, chars: number): Msg[] => [
    { role: 'assistant', blocks: [{ type: 'tool_call', id, name, args }] },
    { role: 'user', blocks: [{ type: 'tool_result', id, content: 'r'.repeat(chars) }] },
  ];
  const history = (reads: number): Msg[] => [{ role: 'user', blocks: [{ type: 'text', text: 'Q' }] }, ...round('l', 'reins_load', { id: 'skill:big' }, 100_000), ...Array.from({ length: reads }, (_, n) => round(`c${n}`, 'Read', { file_path: `f${n}` }, 40_000)).flat()];
  const of = (m: Msg[], id: string) => m.flatMap((x) => x.blocks).find((b) => b.type === 'tool_result' && b.id === id) as { content: string };

  it('a long loaded skill stays when old results are cleared', () => {
    expect(of(clearOldResults(history(16), 150_000, undefined, false, info), 'l').content).toHaveLength(100_000);
  });

  it('on a small window it goes, and the agent is told by name that its rules hold and how to get them back', () => {
    const out = clearOldResults(history(12), 60_000, undefined, false, info);
    expect(of(out, 'l').content).toBe(lostRulesText('skill:big', 100_000));
    expect(of(out, 'l').content).toMatch(/skill:big.*reins_load/s);
    expect(tokensOf(out)).toBeLessThan(60_000);
  });
});
