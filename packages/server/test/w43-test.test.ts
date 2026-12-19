// W43 T4: `condition` and `check` are one kind, `test`: code with `provides.conditions` (a test for playbooks) or data with `detect` (how to find
// the test command). Not both. Old files of either kind still load.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CONDS, parseWorkflow, validate } from '@reins/core';
import { checkModsOf } from '../src/templates.js';
import { detectCheck } from '../src/check.js';
import { kindVersions } from '../src/drive.js';
import { startMods } from '../src/engines.js';
import { importPreview, type ModEnv } from '../src/mods/actions.js';
import { servedKinds } from '../src/mods/kinds-view.js';
import { kindIds, kindOf } from '../src/mods/kinds.js';
import { hashFiles, loadMods, readFolder } from '../src/mods/loader.js';
import { Registry } from '../src/mods/registry.js';
import type { Mods } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

const COND_ORDER = ['approve', 'tests', 'cmd', 'llm', 'review', 'done', 'diff', 'touches', 'attempts', 'same', 'drift'];
// The 13 step mods, 11 condition mods and 3 card mods the pack ships: what a saved run pins. Version edits or a lost id would pause saved runs.
const PINNED = ['card-guard', 'card-now', 'card-stop', 'cond-approve', 'cond-attempts', 'cond-cmd', 'cond-diff', 'cond-done', 'cond-drift', 'cond-llm', 'cond-review', 'cond-same', 'cond-tests', 'cond-touches', 'end', 'fork', 'gate', 'if', 'job-rules', 'model', 'phase', 'playbook', 'repeat', 'run', 'say', 'subagent', 'verify'];
const CODE = { 'index.js': "export default function activate(api) { api.registerCondition({ t: 'ping', parse(s) { if (!s.src.startsWith('ping', s.idx)) return null; s.idx += 4; return { t: 'ping' }; }, print: () => 'ping', judge: 'agent', evalSync: () => true }); }\n" };
const cond = (kind = 'test', over: Record<string, unknown> = {}) => ({ reins: 1, id: 'ping', kind, version: '1.0.0', label: 'ping', main: 'index.js', order: 500, provides: { conditions: ['ping'] }, view: { ping: { label: 'pings', fresh: { t: 'ping' } } }, ...over });
const detect = [{ file: 'package.json', json: 'scripts.test', not: 'no test specified', command: 'npm test', why: 'package.json has a test script' }];
const data = (kind = 'test', over: Record<string, unknown> = {}) => ({ reins: 1, id: 'my-check', kind, version: '1.0.0', label: 'my check', order: 5, detect, ...over });
const check = (raw: Record<string, unknown>) => kindOf('test')!.validate({ kind: 'test', ...raw }, { id: 'x', registry: new Registry(), source: 'user' });

const dirs: string[] = [];
const opened: Mods[] = [];
afterEach(() => {
  for (const m of opened.splice(0)) m.dispose();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  CONDS.delete('ping');
});
const home = () => { const h = tempHome(); dirs.push(h.home); return h; };
async function open(setup?: (h: ReturnType<typeof tempHome>) => void): Promise<Mods> {
  const h = home();
  setup?.(h);
  const m = await startMods({ dir: h.home, env: {} });
  opened.push(m);
  return m;
}
const load = async (h: ReturnType<typeof tempHome>, trusted: (id: string, hash: string) => boolean = () => false) => {
  const m = await loadMods({ bundledDir: path.join(h.home, 'none'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted, env: {} });
  opened.push(m);
  return m;
};

describe('the kind', () => {
  it('kindIds has no condition and no check; test is one', () => {
    expect(kindIds()).not.toContain('condition');
    expect(kindIds()).not.toContain('check');
    expect(kindIds()).toContain('test');
  });

  it('the bundled conditions and checks load as test with no problem', async () => {
    const m = await open();
    const tests = m.mods.filter((x) => x.kind === 'test');
    expect(tests.filter((x) => x.id.startsWith('cond-'))).toHaveLength(11);
    expect(tests.filter((x) => x.id.startsWith('check-'))).toHaveLength(4);
    for (const t of tests) expect(t, t.id).toMatchObject({ source: 'bundled', problems: [] });
    expect(m.problems).toEqual([]);
  });

  it('the bundled files are in the new form, with the same version', () => {
    const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..', 'src', 'mods');
    const ids = fs.readdirSync(dir).filter((d) => /^(cond|check)-/.test(d));
    expect(ids).toHaveLength(15);
    for (const id of ids) {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, id, 'mod.json'), 'utf8')) as { kind: string; version: string; provides?: unknown };
      expect(raw.kind, id).toBe('test');
      expect(raw.version, id).toBe('1.0.0');
    }
  });
});

describe('code or data, not both', () => {
  it('a test with both `detect` and `main` is refused in words', () => {
    const p = check({ ...cond(), detect }).join(' ');
    expect(p).toContain('detect');
    expect(p).toMatch(/not both|either/);
  });

  it('a test with neither is refused', () => expect(check({ order: 1, label: 'x' })).not.toEqual([]));

  it('each shape keeps its own checks', () => {
    expect(check(cond())).toEqual([]);
    expect(check(data())).toEqual([]);
    expect(check({ ...data(), detect: [] }).join(' ')).toContain('`detect` must be a list of 1 to 20 rules');
    expect(check({ ...cond(), view: { ping: { fresh: { t: 'ping' } } } }).join(' ')).toContain('needs a `label`');
  });
});

describe('what the screens and the runs read', () => {
  it('/api/kinds serves the same 11 conditions with the same views', async () => {
    const m = await open();
    const served = servedKinds(m).conds;
    expect(served.map((c) => c.t)).toEqual(COND_ORDER);
    for (const c of served) expect(c, c.t).toMatchObject({ label: expect.any(String), fresh: { t: c.t } });
    expect(served.find((c) => c.t === 'tests')).toMatchObject({ label: 'tests pass', menu: { label: 'Tests pass', top: true } });
  });

  it('`reins check` finds `npm test` in a package.json project, from the bundled test mods', async () => {
    const m = await open();
    const mods = checkModsOf(m);
    expect(mods.length).toBe(4); // data mods only: a code test has no `detect`
    const proj = home().home;
    fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
    expect(detectCheck(proj, mods)?.command).toBe('npm test');
  });

  it('a saved playbook using `until tests pass`, `approve` and `attempts` compiles with no diagnostic', async () => {
    await open();
    const text = '---\nreins: 1\nname: t\nbudget: { turns: 10, minutes: 5 }\nalways: []\n---\n\n## phase work\n> go\n\n## repeat\nmax: 3\nuntil: tests pass\n\n### phase fix\n> fix\n\n## whenever attempts > 2\nnow: look\n\n## repeat\nmax: 2\nuntil: you approve\n\n### phase more\n> more\n';
    const p = parseWorkflow(text);
    expect(p.diagnostics).toEqual([]);
    expect(validate(p.workflow!).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('kindVersions of the bundled set is the same 27 ids as before', async () => {
    const m = await open();
    expect(Object.keys(kindVersions(m)).sort()).toEqual(PINNED);
    expect(Object.keys(kindVersions(m))).not.toContain('check-npm');
  });
});

describe('an old `condition` or `check` still works', () => {
  it('(a) an old condition folder loads as a test with no problem; an old check loads and finds its command', async () => {
    const h = home();
    h.writeMod('ping', cond('condition'), CODE);
    h.writeMod('my-check', data('check'));
    const { mods } = await load(h, () => true);
    expect(mods.find((m) => m.id === 'ping')).toMatchObject({ kind: 'test', problems: [] });
    expect(mods.find((m) => m.id === 'my-check')).toMatchObject({ kind: 'test', problems: [] });
  });

  it('(a) an old check with `main` is refused, like a new one', async () => {
    const h = home();
    h.writeMod('my-check', data('check', { main: 'index.js' }), CODE);
    const { mods } = await load(h, () => true);
    expect(mods.find((m) => m.id === 'my-check')!.problems.length).toBeGreaterThan(0);
  });

  it('(b) an old export envelope of each previews with no problem', async () => {
    const m = await open();
    const env = (): ModEnv => ({ home: home().home, catalogDir: '', mods: m, consent: { has: () => false, grant: () => {}, revoke: () => {} }, send: async () => new Response(''), env: {}, redact: (t: string) => t, holdsSecret: () => false });
    const a = importPreview(env(), { reinsMod: 1, files: { 'mod.json': JSON.stringify(data('check')) } });
    expect(a.body).toMatchObject({ ok: true });
    const b = importPreview(env(), { reinsMod: 1, files: { 'mod.json': JSON.stringify(cond('condition')), ...CODE } });
    expect(b.body).toMatchObject({ ok: true });
  });

  it('(c) an old condition trusted under its hash stays trusted; untrusted still needs trust', async () => {
    const h = home();
    h.writeMod('ping', cond('condition'), CODE);
    const first = await load(h);
    const row = first.mods.find((m) => m.id === 'ping')!;
    expect(row.problems.join(' ')).toMatch(/needs trust/);
    first.dispose();
    opened.pop();
    const hash = hashFiles(readFolder(path.join(h.modsDir, 'ping'), 'ping'));
    expect(row.hash).toBe(hash);
    const second = await load(h, (id, got) => id === 'ping' && got === hash);
    expect(second.mods.find((m) => m.id === 'ping')).toMatchObject({ kind: 'test', trusted: true, problems: [] });
    expect(CONDS.has('ping')).toBe(true);
  });
});
