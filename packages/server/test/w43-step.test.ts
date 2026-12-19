// W43 T6: `block` and `card` are one mod kind, `step`. A step mod brings steps (`provides.steps`, a block `view`) or cards (`provides.cards`), not both.
// Old files (`kind: block`, `provides.kinds`, `kind: card`) keep loading, importing and sharing through the alias.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CARDS, NODES, compileProgram, parseWorkflow, validate } from '@reins/core';
import { startMods } from '../src/engines.js';
import { importPreview, modTrusted, setTrust, type ModEnv } from '../src/mods/actions.js';
import { kindIds } from '../src/mods/kinds.js';
import { hashFiles, loadMods, readFolder } from '../src/mods/loader.js';
import type { LoadedMod, Mods } from '../src/mods/types.js';
import { cleanup, bootLoop } from './http-helpers.js';
import { tempHome } from './mods-harness.js';

const homes: Array<ReturnType<typeof tempHome>> = [];
const live: Mods[] = [];
afterEach(async () => {
  for (const m of live.splice(0)) m.dispose();
  for (const h of homes.splice(0)) h.cleanup();
  await cleanup();
});
const home = () => { const h = tempHome(); homes.push(h); return h; };

const CODE = (kind: string) => `export default function activate(api) { api.registerBlock({ kind: '${kind}', attrs: [], ops: {}, count: {}, print: {} }); }\n`;
const CARD_CODE = (kind: string) => `export default function activate(api) { api.registerCard({ kind: '${kind}', delivery: 'now' }); }\n`;
const stepMod = (id: string, over: Record<string, unknown> = {}) => ({
  reins: 1, id, kind: 'step', version: '1.0.0', label: id, main: 'index.mjs', order: 150, provides: { steps: ['ping'] },
  view: { kind: 'ping', fields: [], line: ['ping'] }, ...over,
});
/** The same mod as an old file wrote it. */
const oldBlock = (id: string, over: Record<string, unknown> = {}) => ({ ...stepMod(id), kind: 'block', provides: { kinds: ['ping'] }, ...over });

const loadUser = async (h: ReturnType<typeof tempHome>, trusted = true) => {
  const m = await loadMods({ bundledDir: path.join(h.home, 'no-bundled'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => trusted, env: {} });
  live.push(m);
  return m;
};
const find = (m: Mods, id: string) => m.mods.find((x) => x.id === id) as LoadedMod;

describe('the kind ids', () => {
  it('there is no block and no card kind; there is step', () => {
    const ids = kindIds();
    expect(ids).toContain('step');
    expect(ids).not.toContain('block');
    expect(ids).not.toContain('card');
  });
});

describe('one step mod brings steps or cards, never both', () => {
  it('both lists are refused with words', async () => {
    const h = home();
    h.writeMod('both', stepMod('both', { provides: { steps: ['ping'], cards: ['zap'] } }), { 'index.mjs': CODE('ping') });
    const m = find(await loadUser(h), 'both');
    expect(m.problems).toEqual(['`both`: a step mod brings steps (`provides.steps`) or cards (`provides.cards`), not both.']);
  });

  it('a step mod and a card mod load as one kind', async () => {
    const h = home();
    h.writeMod('one', stepMod('one'), { 'index.mjs': CODE('ping') });
    h.writeMod('zap', { reins: 1, id: 'zap', kind: 'step', version: '1.0.0', label: 'Zap', main: 'index.mjs', order: 40, provides: { cards: ['zap'] } }, { 'index.mjs': CARD_CODE('zap') });
    const mods = await loadUser(h);
    expect(find(mods, 'one')).toMatchObject({ kind: 'step', problems: [], trusted: true });
    expect(find(mods, 'zap')).toMatchObject({ kind: 'step', problems: [], trusted: true });
    expect(NODES.has('ping')).toBe(true);
    expect(CARDS.has('zap')).toBe(true);
    expect(mods.registry.has('block-view', 'ping')).toBe(true);
    expect(mods.registry.has('block-view', 'zap')).toBe(false);
  });
});

describe('the three common checks for an old user file', () => {
  it('an old code block, trusted, loads as a step with its view and stays trusted', async () => {
    const h = home();
    h.writeMod('old', oldBlock('old'), { 'index.mjs': CODE('ping') });
    const mods = await loadUser(h, true);
    expect(find(mods, 'old')).toMatchObject({ kind: 'step', problems: [], trusted: true, hasCode: true });
    expect((find(mods, 'old').manifest as { provides: unknown }).provides).toEqual({ steps: ['ping'] });
    expect(mods.registry.has('block-view', 'ping')).toBe(true);
  });

  it('an old code block that was never trusted still waits for trust', async () => {
    const h = home();
    h.writeMod('old', oldBlock('old'), { 'index.mjs': CODE('ping') });
    const mods = await loadUser(h, false);
    expect(find(mods, 'old')).toMatchObject({ kind: 'step', trusted: false });
    expect(NODES.has('ping')).toBe(false);
    expect(mods.registry.has('block-view', 'ping')).toBe(true); // the view is known before trust
  });

  it('an old data block (turn) loads, with no code to trust', async () => {
    const h = home();
    const { main: _m, ...data } = oldBlock('turny', { turn: 'Say {topic}.', provides: { kinds: ['turny'], attrs: ['topic'] }, view: { kind: 'turny', fields: [], line: ['turny'] } });
    h.writeMod('turny', data);
    const mods = await loadUser(h, false);
    expect(find(mods, 'turny')).toMatchObject({ kind: 'step', problems: [], hasCode: false });
    expect(NODES.has('turny')).toBe(true);
  });

  it('an old card mod loads as a step mod', async () => {
    const h = home();
    h.writeMod('zap', { reins: 1, id: 'zap', kind: 'card', version: '1.0.0', label: 'Zap', main: 'index.mjs', order: 40, provides: { cards: ['zap'] } }, { 'index.mjs': CARD_CODE('zap') });
    const mods = await loadUser(h, true);
    expect(find(mods, 'zap')).toMatchObject({ kind: 'step', problems: [], trusted: true });
    expect(CARDS.has('zap')).toBe(true);
  });
});

describe('the default pack', () => {
  let h: ReturnType<typeof tempHome>;
  let mods: Mods;
  beforeAll(async () => { h = tempHome(); mods = await startMods({ dir: h.home, env: {} }); });
  afterAll(() => { mods.dispose(); h.cleanup(); });

  it('13 step mods bring steps and 3 bring cards, all of kind step, with no problem', () => {
    const steps = mods.mods.filter((m) => m.kind === 'step');
    const withSteps = steps.filter((m) => (m.manifest as { provides?: { steps?: unknown } }).provides?.steps !== undefined);
    const withCards = steps.filter((m) => (m.manifest as { provides?: { cards?: unknown } }).provides?.cards !== undefined);
    expect(withSteps.length).toBe(13);
    expect(withCards.length).toBe(3);
    for (const m of steps) expect(m.problems, m.id).toEqual([]);
  });

  it('a saved playbook naming every bundled step kind and a guard card has no diagnostic', () => {
    const kinds = [...NODES.keys()];
    expect(kinds.length).toBeGreaterThan(0);
    for (const k of ['say', 'run', 'gate', 'repeat', 'if', 'fork', 'end']) expect(kinds).toContain(k);
    const named = parseWorkflow(`---\nreins: 1\nname: all\nbudget: { turns: 5, minutes: 5 }\nalways: []\n---\n\n${kinds.map((k) => `## ${k}\n`).join('\n')}`);
    expect(named.diagnostics.filter((d) => d.message.startsWith('Unknown step kind'))).toEqual([]);
    const flow = fs.readFileSync(new URL('./fixtures/flow.reins.md', import.meta.url), 'utf8').replace('## phase wrap\n', '## phase wrap\nguard: src/**\n');
    const p = parseWorkflow(flow);
    expect(p.diagnostics).toEqual([]);
    expect(validate(p.workflow!).filter((d) => d.severity === 'error')).toEqual([]);
    expect(compileProgram(p.workflow!).length).toBeGreaterThan(0);
    expect(CARDS.has('guard')).toBe(true);
  });
});

describe('GET /api/kinds', () => {
  it('serves the same 13 step views and 3 cards', async () => {
    const w = await bootLoop();
    const r = (await w.api('GET', '/api/kinds')).json as { kinds: Array<{ kind: string }>; cards: Array<{ kind: string }> };
    expect(r.kinds.map((k) => k.kind)).toEqual(['phase', 'say', 'run', 'gate', 'repeat', 'if', 'verify', 'model', 'subagent', 'end', 'fork', 'playbook', 'job-rules']);
    expect([...CARDS.keys()].sort()).toEqual(['guard', 'now', 'stop']); // all 3 are in core; only guard has a card view to serve
    expect(r.cards.map((c) => c.kind)).toEqual(['guard']);
  });
});

describe('import and share: old files still say what they bring', () => {
  const j = (m: unknown) => JSON.stringify(m, null, 2);
  const envFor = async () => {
    const t = home();
    const mods = await startMods({ dir: t.home, env: {} });
    live.push(mods);
    const env = { home: t.home, catalogDir: path.join(t.home, 'no-catalog'), mods, consent: { has: () => false, grant: () => {}, revoke: () => {} }, send: async () => new Response(''), env: {}, redact: (x: string) => x, holdsSecret: () => false } as unknown as ModEnv;
    return { t, env, mods };
  };
  const files = (m: Record<string, unknown>) => ({ 'mod.json': j(m), 'index.mjs': CODE('ping') });
  const wf = '---\nreins: 1\nname: mine\nbudget: { turns: 5, minutes: 5 }\nalways: []\n---\n\n## ping\n';

  it('the import summary says "adds the step `ping`", for the new file and the old one', async () => {
    const { env } = await envFor();
    for (const m of [stepMod('ping-mod'), oldBlock('ping-mod')]) {
      const r = importPreview(env, { reinsMod: 1, files: files(m) });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect((r.body as { summary: Record<string, unknown> }).summary).toMatchObject({ kind: 'step', adds: expect.arrayContaining(['adds the step `ping`']) });
    }
  });

  it('an old share file (a playbook and an old block mod) still says the mod brings the step', async () => {
    const { env } = await envFor();
    const r = importPreview(env, { reinsMods: 1, mods: { 'ping-mod': files(oldBlock('ping-mod')) }, workflow: { name: 'mine', text: wf } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const s = (r.body as { summary: { workflow: { diagnostics: string[] }; adds: string[] } }).summary;
    expect(s.workflow.diagnostics).toEqual(['Unknown step kind "ping": the mod ping-mod brings it']);
    expect(s.adds).toContain('ping-mod: adds the step `ping`');
  });

  it('two old mods that bring the same step are refused', async () => {
    const { env } = await envFor();
    const r = importPreview(env, { reinsMods: 1, mods: { 'one-mod': files(oldBlock('one-mod')), 'two-mod': files(oldBlock('two-mod')) } });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('Two mods in the file bring the step `ping`: `one-mod` and `two-mod`.');
  });
});

describe('trust on an old code block kept through the loader', () => {
  it('trusted by hash before and after the in-memory upgrade (the folder is not rewritten)', async () => {
    const h = home();
    h.writeMod('old', oldBlock('old'), { 'index.mjs': CODE('ping') });
    setTrust(h.home, 'old', hashFiles(readFolder(path.join(h.modsDir, 'old'), 'old')));
    const m = await loadMods({ bundledDir: path.join(h.home, 'no-bundled'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: (id, hash) => modTrusted(h.home, id, hash), env: {} });
    live.push(m);
    expect(find(m, 'old')).toMatchObject({ kind: 'step', trusted: true, problems: [] });
  });
});
