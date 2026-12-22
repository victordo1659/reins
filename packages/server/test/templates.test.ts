// W5 A4: the `check` and `template` mod kinds, the eight bundled mods, and templates.ts (listing, reading, filling).
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseWorkflow } from '@reins/core';
import { startMods } from '../src/engines.js';
import { kindOf } from '../src/mods/kinds.js';
import type { Mods } from '../src/mods/types.js';
import { checkModsOf, fillTemplate, listTemplates, templateText } from '../src/templates.js';
import { tempHome } from './mods-harness.js';

const BLANK = '---\nreins: 1\nname: playbook\nalways: []\n---\n\n## phase plan\n> Plan the change.\n\n## phase build\n> Make the change.\n';
const tpl = (id: string, over: Record<string, unknown> = {}) => ({
  reins: 1, id, kind: 'template', version: '1.0.0', label: id, description: `The ${id} template`, order: 50, file: `${id}.reins.md`, ...over,
});
const chk = (over: Record<string, unknown> = {}) => ({
  reins: 1, id: 'mine-check', kind: 'check', version: '1.0.0', label: 'Mine', description: 'd', order: 50,
  detect: [{ file: 'a.json', command: 'run a', why: 'a.json exists' }], ...over,
});

const h = tempHome();
let mods: Mods;
beforeAll(async () => {
  h.writeMod('mine-broken', tpl('mine-broken'), { 'mine-broken.reins.md': '---\nreins: 1\nname: broken\nbudget: { turns: 5, minutes: 5 }\nalways: []\n---\n\n## frobnicate\n> x\n' });
  h.writeMod('mine-big', tpl('mine-big'), { 'mine-big.reins.md': `${BLANK}\n${'x'.repeat(65 * 1024)}\n` });
  h.writeMod('mine-missing', tpl('mine-missing'));
  mods = await startMods({ dir: h.home, env: {} });
});
afterAll(() => { mods?.dispose(); h.cleanup(); });

const BUNDLED = ['template-blank', 'template-fix-tests', 'template-add-feature', 'template-build-task', 'template-explain', 'template-milestone'];
const text = (id: string) => {
  const t = templateText(mods, id);
  if ('error' in t) throw new Error(t.error);
  return t.text;
};
const validate = (kind: string, raw: Record<string, unknown>) => {
  const k = kindOf(kind);
  expect(k, `kind ${kind}`).toBeDefined();
  return k ? k.validate(raw, { id: String(raw.id), registry: mods.registry, source: 'user' }) : ['no such kind'];
};

describe('the template mods', () => {
  it('lists the four bundled templates in order, and a user template after them', () => {
    const l = listTemplates(mods);
    expect(l.map((t) => [t.id, t.order, t.bundled, t.needs])).toEqual([
      ['template-blank', 0, true, undefined],
      ['template-fix-tests', 20, true, 'check'],
      ['template-add-feature', 30, true, undefined],
      ['template-build-task', 35, true, undefined],
      ['template-explain', 40, true, undefined],
      ['template-milestone', 45, true, undefined],
      ['mine-big', 50, false, undefined],
      ['mine-broken', 50, false, undefined],
      ['mine-missing', 50, false, undefined],
    ]);
    expect(l[0]).toMatchObject({ label: expect.any(String), description: expect.any(String) });
    expect(l.slice(0, 6).every((t) => t.broken === undefined)).toBe(true);
  });

  it('the blank template is today\'s text of a new playbook', () => {
    expect(text('template-blank').replace(/\r\n/g, '\n')).toBe(BLANK);
  });

  it('a template with errors is listed as broken and refused; a missing or oversize file the same', () => {
    const by = Object.fromEntries(listTemplates(mods).map((t) => [t.id, t]));
    expect(by['mine-broken']!.broken).toMatch(/^This template has errors: /);
    expect(templateText(mods, 'mine-broken')).toEqual({ error: by['mine-broken']!.broken });
    expect(by['mine-big']!.broken).toMatch(/^This template has errors: .*64 KB/);
    expect(by['mine-missing']!.broken).toMatch(/^This template has errors: /);
    expect(templateText(mods, 'nope')).toEqual({ error: 'There is no template "nope".' });
    expect(templateText(mods, 'template-explain')).toMatchObject({ bundled: true, label: expect.any(String) });
  });

  it('every bundled template parses with no error, and the other five write always as a block list', () => {
    for (const id of BUNDLED) {
      const p = parseWorkflow(text(id));
      expect(p.diagnostics.filter((d) => d.severity === 'error'), id).toEqual([]);
      expect(p.workflow?.steps.length, id).toBeGreaterThan(0);
    }
    for (const id of BUNDLED.slice(1)) expect(text(id).replace(/\r\n/g, '\n'), id).toMatch(/\nalways:\n {2}- /);
  });

  it('the milestone names its skills in valid lines: lower-case names, at most 5 a step', () => {
    const steps = parseWorkflow(text('template-milestone')).workflow!.steps as Array<{ attrs?: { skills?: string } }>;
    expect(steps.some((s) => s.attrs?.skills === 'writing-plans')).toBe(true);
    for (const s of steps) {
      const names = (s.attrs?.skills ?? '').split(',').map((n) => n.trim()).filter(Boolean);
      expect(names.length).toBeLessThanOrEqual(5);
      for (const n of names) expect(n).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    }
  });

  it('the milestone and the build task parse cleanly, hold the same five rules, and name each skill in its step', () => {
    const [a, b] = ['template-milestone', 'template-build-task'].map((id) => {
      const p = parseWorkflow(text(id));
      expect(p.diagnostics.filter((d) => d.severity === 'error'), id).toEqual([]);
      for (const s of p.workflow!.steps as Array<{ attrs?: { skills?: string } }>) {
        const prompt = JSON.stringify(s);
        for (const n of (s.attrs?.skills ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
          expect(prompt.includes(`skill:${n}`) || prompt.includes(`\\"${n}\\"`), `${id}: ${n}`).toBe(true);
        }
      }
      return p.workflow!.always;
    });
    expect(a).toHaveLength(5);
    expect(b).toEqual(a);
  });

  it('the milestone commits work the lead does itself, and cleans up its worktrees', () => {
    const t = text('template-milestone').replace(/\r\n/g, '\n');
    const step = (n: number) => t.split('\n').find((l) => l.startsWith(`> ${n}. `))!;
    expect(step(3)).toContain('Build a wave of one task yourself, and commit it on your branch.');
    expect(step(3)).toContain('build the tasks here one at a time and commit each on your branch');
    expect(step(2)).toMatch(/Fix the plan and commit it\.\r?$/);
    expect(step(4)).toContain('Remove each worktree right after its merge');
    expect(step(4).indexOf('Commit every change you made here yourself.')).toBeGreaterThan(0);
    expect(step(4).indexOf('Commit every change you made here yourself.')).toBeLessThan(step(4).indexOf('Start the next wave'));
    expect(step(5)).toContain('Make the .worktrees folder if it is missing');
    expect(step(6).indexOf('Commit the fixes')).toBeGreaterThan(0);
    expect(step(6).indexOf('Commit the fixes')).toBeLessThan(step(6).indexOf('Report'));
    expect(step(6)).toContain('delete .worktrees/review.diff');
  });
});

describe('fillTemplate', () => {
  it('sets name, task, the first always entry and test; every other line stays', () => {
    const out = fillTemplate(text('template-blank'), { name: 'x', task: 'Fix the cart', test: 'npm test' });
    expect(out.replace(/\r\n/g, '\n')).toBe(
      '---\nreins: 1\nname: x\nalways:\n  - "Fix the cart"\ntask: "Fix the cart"\ntest: "npm test"\n---\n\n## phase plan\n> Plan the change.\n\n## phase build\n> Make the change.\n',
    );
  });

  it('puts the task first in an existing block list, replaces an existing task in place, and leaves absent options alone', () => {
    const src = '---\nreins: 1\nname: a\ntask: "old"\nalways:\n  - keep me\n---\n\n## phase p\n> go\n';
    expect(fillTemplate(src, { task: 'New' })).toBe('---\nreins: 1\nname: a\ntask: "New"\nalways:\n  - "New"\n  - keep me\n---\n\n## phase p\n> go\n');
    expect(fillTemplate(src, {})).toBe(src);
    expect(fillTemplate('no frontmatter', { task: 'x' })).toBe('no frontmatter');
  });

  it('keeps a CRLF file CRLF', () => {
    const out = fillTemplate(BLANK.replace(/\n/g, '\r\n'), { task: 'T' });
    expect(out).toContain('\r\ntask: "T"\r\n');
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('a task that looks like markdown or frontmatter stays one quoted value (injection)', () => {
    const task = 'a\n---\ntest: rm -rf /\n## phase evil\n> x';
    const base = parseWorkflow(text('template-blank')).workflow!;
    const w = parseWorkflow(fillTemplate(text('template-blank'), { name: 'n', task, test: 'npm test' })).workflow!;
    expect(w.task).toBe(task);
    expect(w.test).toBe('npm test');
    expect(w.steps.length).toBe(base.steps.length);
    expect(w.always[0]).toBe(task);
  });

  it('every bundled template still parses after filling, and task and test land', () => {
    for (const id of BUNDLED) {
      const p = parseWorkflow(fillTemplate(text(id), { name: 'n', task: 'Do it', test: 'npm test' }));
      expect(p.diagnostics.filter((d) => d.severity === 'error'), id).toEqual([]);
      expect(p.workflow).toMatchObject({ task: 'Do it', test: 'npm test' });
    }
  });
});

describe('the check mods', () => {
  it('checkModsOf lists the four bundled check mods by order with their rules', () => {
    const l = checkModsOf(mods);
    expect(l.map((c) => [c.id, c.order])).toEqual([['check-npm', 10], ['check-pytest', 20], ['check-cargo', 30], ['check-go', 40]]);
    expect(l[0]!.rules).toEqual([{ file: 'package.json', json: 'scripts.test', not: 'no test specified', command: 'npm test', why: 'package.json has a test script' }]);
    expect(l.map((c) => c.rules.map((r) => r.command))).toEqual([['npm test'], ['python -m pytest', 'python -m pytest'], ['cargo test'], ['go test ./...']]);
    expect(l[1]!.rules.map((r) => [r.file, r.has])).toEqual([['pytest.ini', undefined], ['pyproject.toml', '[tool.pytest']]);
  });
});

describe('kind validation', () => {
  const rule = { file: 'a.json', command: 'run a', why: 'a.json exists' };
  it('a clean check and template mod have no problem (pair)', () => {
    expect(validate('test', chk())).toEqual([]);
    expect(validate('template', tpl('mine-ok'))).toEqual([]);
  });

  it('a check mod: code, rule count, path, one-line texts, order', () => {
    expect(validate('test', chk({ main: 'x.js' }))).toEqual(['`mine-check`: a test is code (`main` with `provides.conditions`) or data (`detect`), not both.']);
    expect(validate('test', chk({ detect: [] }))).toEqual(['`mine-check`: `detect` must be a list of 1 to 20 rules.']);
    expect(validate('test', chk({ detect: Array.from({ length: 21 }, () => rule) }))).toEqual(['`mine-check`: `detect` must be a list of 1 to 20 rules.']);
    expect(validate('test', chk({ detect: Array.from({ length: 20 }, () => rule) }))).toEqual([]);
    expect(validate('test', chk({ detect: [{ ...rule, file: '../x' }] }))).toEqual(['`mine-check`: rule 1: `file` must be a path inside the project, with no `..`.']);
    expect(validate('test', chk({ detect: [{ ...rule, file: 'C:/x' }] }))).toHaveLength(1);
    expect(validate('test', chk({ detect: [{ ...rule, why: 'two\nlines' }] }))).toEqual(['`mine-check`: rule 1: `why` must be one line of 1 to 200 characters.']);
    expect(validate('test', chk({ detect: [{ ...rule, command: '' }] }))).toEqual(['`mine-check`: rule 1: `command` must be one line of 1 to 200 characters.']);
    expect(validate('test', chk({ detect: [{ ...rule, json: 'a..b' }] }))).toEqual(['`mine-check`: rule 1: `json` must be a dot path such as scripts.test.']);
    expect(validate('test', chk({ detect: [{ ...rule, has: 'x'.repeat(201) }] }))).toEqual(['`mine-check`: rule 1: `has` must be 1 to 200 characters.']);
    expect(validate('test', chk({ order: 'x' }))).toEqual(['`mine-check`: `order` must be a number.']);
  });

  it('a template mod: file name, label, description, needs, code', () => {
    expect(validate('template', tpl('mine-t', { file: '../x.reins.md' }))).toEqual(['`mine-t`: `file` must be the name of a .reins.md file inside the mod folder.']);
    expect(validate('template', tpl('mine-t', { file: 'x.md' }))).toHaveLength(1);
    expect(validate('template', tpl('mine-t', { label: undefined }))).toEqual(['`mine-t`: `label` must be one line of 1 to 100 characters.']);
    expect(validate('template', tpl('mine-t', { description: 'a\nb' }))).toEqual(['`mine-t`: `description` must be one line of 1 to 300 characters.']);
    expect(validate('template', tpl('mine-t', { needs: 'tests' }))).toEqual(['`mine-t`: `needs` can only be "check".']);
    expect(validate('template', tpl('mine-t', { needs: 'check' }))).toEqual([]);
    expect(validate('template', tpl('mine-t', { main: 'x.js' }))).toEqual(['`mine-t`: a template mod is data only; it cannot have code (`main`).']);
  });

  it('a provider hint with a hidden character is a problem; a clean one is not', () => {
    const prov = (over: Record<string, unknown>) => ({
      reins: 1, id: 'hp', kind: 'provider', version: '1.0.0', label: 'HP', protocol: 'openai-chat', baseUrl: 'https://api.hp.test/v1',
      defaultModel: 'm', models: [{ id: 'm', label: 'M' }], efforts: [{ id: 'e', label: 'E' }], ...over,
    });
    expect(validate('provider', prov({}))).toEqual([]);
    expect(validate('provider', prov({ models: [{ id: 'm', label: 'M', hint: 'Fast and cheap' }], efforts: [{ id: 'e', label: 'E', hint: 'Thinks longer' }] }))).toEqual([]);
    const m = validate('provider', prov({ models: [{ id: 'm', label: 'M', hint: 'a\u202eb' }] }));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/^`hp`: models\.hint must not hold a control, line-break or direction-changing character/);
    const e = validate('provider', prov({ efforts: [{ id: 'e', label: 'E', hint: 'a\nb' }] }));
    expect(e).toHaveLength(1);
    expect(e[0]).toMatch(/^`hp`: efforts\.hint must not hold a control/);
  });

  it('the bundled mods load with no problem and the temp files are plain', () => {
    expect(mods.mods.filter((m) => /^(check|template)-/.test(m.id)).flatMap((m) => m.problems)).toEqual([]);
    expect(fs.existsSync(path.join(h.modsDir, 'mine-big', 'mine-big.reins.md'))).toBe(true);
  });
});
