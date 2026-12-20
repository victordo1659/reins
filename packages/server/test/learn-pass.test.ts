import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Item } from '../src/finder.js';
import { appendLine } from '../src/learn-log.js';
import { checkLearnSave, lessonInput, nearSkill, parseActions, parseFlags, passRoom, pickModel, toWriterArgs, type CheckCtx, type LearnAction } from '../src/learn-pass.js';
import { createCatalog } from '../src/catalog.js';
import { dayCapLine, DAY_LIMIT, NO_CHEAP } from '../src/learn-words.js';

const item = (n: number, owner = 'x') => ({ n, owner, tail: 't' });

describe('parseFlags', () => {
  const items = [item(3), item(7)];
  it('reads the flags, fenced or not', () => {
    expect(parseFlags('{"flag":[3,7]}', items)).toEqual([3, 7]);
    expect(parseFlags('```json\n{"flag":[7]}\n```', items)).toEqual([7]);
    expect(parseFlags('{"flag":[]}', items)).toEqual([]);
  });
  it.each(['Sure, flagged 3', '{"flag":[3]}{"flag":[7]}', '{"flag":[99]}', '{"flag":"3"}', '{"flag":[3]} done', 'null', '[3]'])('refuses %s', (text) => {
    expect(parseFlags(text, items)).toHaveProperty('bad');
  });
});

const rule: LearnAction = { do: 'rule', target: 'user', op: 'add', text: 'Use pnpm, not npm.', why_seq: [1] };
const replace: LearnAction = { do: 'rule', target: 'project', op: 'replace', old_text: 'old', text: 'new', why_seq: [1] };
const patch: LearnAction = { do: 'patch', skill: 'release-notes', file: 'SKILL.md', old_text: 'a', text: 'b', why_seq: [1] };
const create: LearnAction = { do: 'create', kind: 'skill', name: 'knockback', description: 'How hits work', text: 'body', why_seq: [1, 2] };

describe('parseActions', () => {
  const wrap = (...a: unknown[]) => JSON.stringify({ actions: a });
  it('reads each form', () => {
    for (const a of [rule, replace, patch, create]) expect(parseActions(wrap(a))).toEqual([a]);
    expect(parseActions('```json\n{"actions":[]}\n```')).toEqual([]);
  });
  it('keeps the first 3', () => {
    expect(parseActions(wrap(rule, replace, patch, create))).toEqual([rule, replace, patch]);
  });
  it.each([
    ['unknown do', wrap({ ...rule, do: 'delete' })],
    ['no why_seq', wrap({ ...rule, why_seq: undefined })],
    ['why_seq not integers', wrap({ ...rule, why_seq: ['1'] })],
    ['why_seq not a list', wrap({ ...rule, why_seq: 1 })],
    ['replace with no old_text', wrap({ ...replace, old_text: undefined })],
    ['patch of another file', wrap({ ...patch, file: 'scripts/a.sh' })],
    ['no text', wrap({ ...create, text: undefined })],
    ['malformed', '{"actions":['],
    ['not a list', '{"actions":{}}'],
  ])('refuses: %s', (_name, text) => {
    expect(parseActions(text)).toHaveProperty('bad');
  });
});

describe('checkLearnSave', () => {
  const ctx = (over: Partial<CheckCtx> = {}): CheckCtx => ({
    flagged: [item(1, 'no man, pnpm not npm'), item(2, 'music doesnt fit, we need dedicated music for each part')],
    similar: () => undefined, dayCount: 0, dayMax: 5, ...over,
  });
  const refused = (a: LearnAction, c = ctx()) => checkLearnSave(a, c)?.refused;

  it('passes a rule from the quotes', () => {
    expect(refused(rule)).toBeUndefined();
    expect(refused({ ...rule, text: 'Each part of the game gets its own music.', why_seq: [2] })).toBeUndefined();
    expect(refused(create)).toBeUndefined();
    expect(refused(patch)).toBeUndefined();
  });
  it('refuses a why_seq that is not flagged, or empty', () => {
    const words = "Not saved: say which of the owner's words this comes from (why_seq).";
    expect(refused({ ...rule, why_seq: [9] })).toBe(words);
    expect(refused({ ...patch, why_seq: [1, 9] })).toBe(words);
    expect(refused({ ...rule, why_seq: [] })).toBe(words);
  });
  it('passes a Vietnamese rule that shares a short marked word with its quote', () => {
    const c = ctx({ flagged: [item(4, 'đừng dùng npm nữa')] });
    expect(refused({ ...rule, text: 'Dùng pnpm.', why_seq: [4] }, c)).toBeUndefined();
    expect(refused({ ...rule, text: 'Ok go.', why_seq: [4] }, c)).toBe("Not saved: the rule must come from the owner's words.");
  });
  it('refuses a rule with no word from its quotes', () => {
    expect(refused({ ...rule, text: 'Write shorter replies.' })).toBe("Not saved: the rule must come from the owner's words.");
  });
  it('refuses a rule that shares only a common word', () => {
    const c = ctx({ flagged: [item(1, 'no, that is wrong')] });
    expect(refused({ ...rule, text: 'Keep that short.' }, c)).toBe("Not saved: the rule must come from the owner's words.");
  });
  it('caps the sizes', () => {
    expect(refused({ ...rule, text: `pnpm ${'x'.repeat(296)}` })).toBeDefined();
    expect(refused({ ...rule, text: `pnpm ${'x'.repeat(295)}` })).toBeUndefined();
    expect(refused({ ...rule, text: 'Use pnpm.\nNot npm.' })).toBeDefined();
    expect(refused({ ...patch, text: 'x'.repeat(4001) })).toBeDefined();
    expect(refused({ ...create, text: 'x'.repeat(8001) })).toBeDefined();
  });
  it('needs two moments to create', () => {
    expect(refused({ ...create, why_seq: [1] })).toBeDefined();
    expect(refused({ ...create, why_seq: [1, 1] })).toBeDefined();
  });
  it('refuses a create like a home skill', () => {
    expect(refused(create, ctx({ similar: () => 'hits' }))).toBe('A skill like this exists: hits. Patch it instead.');
  });
  it('refuses at the day cap', () => {
    expect(checkLearnSave(rule, ctx({ dayCount: 5 }))).toEqual({ refused: dayCapLine(5), cap: true });
  });
});

describe('toWriterArgs', () => {
  it('builds the writer calls with no why_seq', () => {
    expect(toWriterArgs(rule)).toEqual({ tool: 'reins_memory', input: { ops: [{ op: 'add', target: 'user', text: 'Use pnpm, not npm.' }] } });
    expect(toWriterArgs(replace)).toEqual({ tool: 'reins_memory', input: { ops: [{ op: 'replace', target: 'project', text: 'new', old_text: 'old' }] } });
    expect(toWriterArgs(patch)).toEqual({ tool: 'reins_skill', input: { action: 'patch', name: 'release-notes', file: 'SKILL.md', old_text: 'a', text: 'b' } });
    expect(toWriterArgs(create)).toEqual({ tool: 'reins_skill', input: { action: 'create', name: 'knockback', description: 'How hits work', text: 'body' } });
    expect(toWriterArgs({ ...create, kind: 'playbook' }).input).toMatchObject({ action: 'playbook' });
  });
});

describe('lessonInput', () => {
  const skill = (name: string) => ({ name, description: `about ${name}` });
  const base = {
    flagged: [{ ...item(1, 'SECRET owner'), signal: 'rule', rows: 'nope' }],
    inUse: [skill('a'), skill('b'), skill('c')],
    skillText: (name: string): string | undefined => `text of ${name} SECRET`,
    suggested: [skill('a'), skill('d'), skill('e'), skill('f')],
    memory: 'memory SECRET', undone: ['SECRET quote'],
    redact: (s: string) => s.replaceAll('SECRET', '[hidden]'),
  };
  it('holds only the fields given, redacted, with 2 and 2 skill texts', () => {
    const got = lessonInput({ ...base, extra: 'ROWS' } as never);
    expect(Object.keys(got).sort()).toEqual(['flagged', 'memory', 'skills', 'undone']);
    expect(got.flagged).toEqual([{ n: 1, owner: '[hidden] owner', tail: 't', signal: 'rule' }]);
    expect(got.skills.map((s) => [s.name, s.text !== undefined])).toEqual([['a', true], ['b', true], ['c', false], ['d', true], ['e', true]]);
    expect(JSON.stringify(got)).not.toContain('SECRET');
  });
  it('stays within 16,000 chars and 6,000 a skill text', () => {
    const big = lessonInput({ ...base, skillText: () => 'x'.repeat(20_000), memory: 'm'.repeat(1000) });
    expect(JSON.stringify(big).length).toBeLessThanOrEqual(16_000);
    expect(big.skills[0]!.text).toHaveLength(6000);
    const flood = lessonInput({ ...base, flagged: Array.from({ length: 50 }, (_, i) => item(i + 1, '"\n'.repeat(250))), memory: 'm'.repeat(40_000) });
    expect(JSON.stringify(flood).length).toBeLessThanOrEqual(16_000);
  });
});

describe('nearSkill', () => {
  const home = (name: string, line: string): Item => ({ id: `skill:${name}`, kind: 'skill', name, line, words: `${name} ${line}` });
  const list = [home('release-notes', 'Write the release notes for a version'), home('knockback', 'How hits and knockback work in this game')];
  it('names the skill that is a strong hit', () => {
    expect(nearSkill('hit-knockback', 'How hits and knockback work', list)).toBe('knockback');
    expect(nearSkill('tax-report', 'File the yearly taxes', list)).toBeUndefined();
  });
});

describe('pickModel', () => {
  const role = { provider: 'p', model: 'm' };
  const m = (id: string, input: number, output: number, more: object = {}) => ({ id, label: id, context: 100_000, price: { input, output }, ...more });
  const catalog = [
    m('big', 3, 15), m('no-price', 0, 0, { price: undefined }), m('picture-only', 0, 0.01, { noText: true }), m('short', 0, 0.01, { context: 8000 }),
    m('text-embedding', 0, 0.01), m('cheap', 0.1, 0.4), m('mid', 1, 5),
  ];
  const chat = { input: 3, output: 15 };
  it('takes the role, then small, then the cheapest usable catalog model, then a free chat model, else skips', () => {
    expect(pickModel({ roleModel: role, small: 's', catalog, chat })).toEqual({ role });
    expect(pickModel({ small: 's', catalog, chat })).toEqual({ small: 's' });
    expect(pickModel({ catalog, chat })).toEqual({ model: 'cheap' });
    expect(pickModel({ catalog: [], chat: { input: 0, output: 0 } })).toEqual({ chat: true });
    expect(pickModel({ catalog: [], chat })).toEqual({ skip: NO_CHEAP });
    expect(pickModel({ catalog: [] })).toEqual({ skip: NO_CHEAP });
  });
  it('never takes a model priced over the chat one', () => {
    expect(pickModel({ catalog: [m('dear', 1, 1)], chat: { input: 0.5, output: 0.5 } })).toEqual({ skip: NO_CHEAP });
    expect(pickModel({ catalog: [m('dear', 1, 1)], chat: { input: 0, output: 0 } })).toEqual({ chat: true });
  });
});

describe('the catalog marks a model that does not answer in text', () => {
  it('reads modalities.output', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-cat-')), 'c.json');
    fs.writeFileSync(file, JSON.stringify({ p: { models: { a: { modalities: { output: ['audio'] } }, b: { modalities: { output: ['text'] } } } } }));
    expect(createCatalog({ file }).models('p').map((x) => x.noText)).toEqual([true, undefined]);
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
});

describe('passRoom', () => {
  let home: string;
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-pass-')); });
  afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });
  const now = new Date(2026, 11, 17, 12).getTime();
  const pass = (spent: number, at = now) => appendLine(home, { v: 1, pass: true, rows: 1, flagged: 0, spent, unknown: false, at, session: 's' });

  it('gives the two limits, the second cut to what is left today', () => {
    expect(passRoom(home, { dayPasses: 20, dayUsd: 0.5 }, now)).toEqual({ maxUsd1: 0.02, maxUsd2: 0.05 });
    pass(0.47);
    const r = passRoom(home, { dayPasses: 20, dayUsd: 0.5 }, now) as { maxUsd2: number };
    expect(r.maxUsd2).toBeCloseTo(0.03);
  });
  it('stops at the pass or spend limit', () => {
    pass(0.3); pass(0.2);
    expect(passRoom(home, { dayPasses: 2, dayUsd: 5 }, now)).toEqual({ stop: DAY_LIMIT });
    expect(passRoom(home, { dayPasses: 20, dayUsd: 0.5 }, now)).toEqual({ stop: DAY_LIMIT });
  });
  it('0 is no limit: many passes and dollars spent, still room, full per-call caps', () => {
    for (let i = 0; i < 50; i++) pass(1);
    expect(passRoom(home, { dayPasses: 0, dayUsd: 0 }, now)).toEqual({ maxUsd1: 0.02, maxUsd2: 0.05 });
  });
  it('does not count yesterday', () => {
    pass(1, now - 86_400_000);
    expect(passRoom(home, { dayPasses: 1, dayUsd: 0.5 }, now)).toHaveProperty('maxUsd1');
  });
});
