import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AGENT_TOOL_SPECS, FIXED_TOOLS, TEMPLATE_NAME, checkTasks, usableSkills, contextOf, costLine, playbookLookup, playbookFile, saveCheck, stepsIn, skillsIn,
  HELPERS_LIMITS, PARALLEL_LIMITS, NEEDS_CHECK_WORDS, capWords, countWords, noFilesWords, overlapWords, unknownPlaybookWords,
  roleSpecs, type Playbook,
} from '../src/agent-tools.js';
import { parseWorkflow } from '@reins/core';
import { SOURCES } from '../src/finder.js';
import { specFromLines, specFromTasks } from '../src/parallel-plain.js';
import { globWords } from '../src/job-files.js';
import { startMods } from '../src/engines.js';
import type { Mods } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';
import { fillWords } from '../src/tool-words.js';
import type { Skill } from '../src/skills.js';
import { KEY_IN_WORKFLOW } from '../src/secrets.js';

const REPO = process.platform === 'win32' ? 'E:\\proj' : '/proj';
const at = { repo: REPO, cwd: REPO };
const task = (name: string, files: string[], prompt = `do ${name}`) => ({ name, prompt, files });
const three = (...files: string[][]) => files.map((f, i) => task(`t${i + 1}`, f));
const ok = (r: ReturnType<typeof checkTasks>) => { if ('refused' in r) throw new Error(r.refused); return r.tasks; };

describe('checkTasks', () => {
  it('refuses overlapping files, bare folders and a folder with its glob', () => {
    expect(checkTasks(three(['app/**'], ['app/main.ts'], ['lib/**']), at)).toEqual({ refused: overlapWords('t1', 't2', 'app/**', 'app/main.ts') });
    expect(checkTasks(three(['toml'], ['toml/parser.ts'], ['lib/**']), at)).toEqual({ refused: overlapWords('t1', 't2', 'toml', 'toml/parser.ts') });
    expect(checkTasks(three(['lib/'], ['lib/**'], ['x/**']), at)).toHaveProperty('refused');
  });

  it('lets separate folders through, files unchanged but for the trailing slash', () => {
    expect(ok(checkTasks(three(['a/'], ['b/**'], ['c']), at)).map((t) => t.files)).toEqual([['a'], ['b/**'], ['c']]);
  });

  it('refuses three ** in one entry', () => {
    const r = checkTasks(three(['a/**/b/**/c/**'], ['b/**'], ['c/**']), at);
    expect(r).toEqual({ refused: 'Not started: "a/**/b/**/c/**" has more than two **. Name the folders, like lib/**.' });
  });

  it('takes 3 to 8 tasks', () => {
    expect(checkTasks(three(['a/**'], ['b/**']), at)).toEqual({ refused: countWords(2) });
    const nine = Array.from({ length: 9 }, (_, i) => task(`t${i}`, [`d${i}/**`]));
    expect(checkTasks(nine, at)).toEqual({ refused: countWords(9) });
    expect(checkTasks('nope', at)).toEqual({ refused: countWords(0) });
    expect(checkTasks(nine.slice(0, 8), at)).toHaveProperty('tasks');
  });

  it('helpers: 2 to 6 tasks, files optional, overlap still refused', () => {
    const h = (r: unknown) => checkTasks(r, at, HELPERS_LIMITS);
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `h${i}`, prompt: `do ${i}` }));
    expect(ok(h(mk(2)))[0]!.files).toEqual([]);
    expect(h(mk(1))).toEqual({ refused: countWords(1, HELPERS_LIMITS) });
    expect(countWords(1, HELPERS_LIMITS)).toContain('2 to 6');
    expect(h(mk(7))).toEqual({ refused: countWords(7, HELPERS_LIMITS) });
    expect(h(mk(6))).toHaveProperty('tasks');
    expect(h([task('a', ['x/**']), { name: 'b', prompt: 'p' }, task('c', ['y/**'])])).toHaveProperty('tasks');
    expect(h([task('a', ['x/**']), task('b', ['x/f.rs'])])).toEqual({ refused: overlapWords('a', 'b', 'x/**', 'x/f.rs') });
    expect(h([task('a', []), { name: 'b', prompt: 'p' }])).toEqual({ refused: noFilesWords('a') });
  });

  it('keeps a helper task\'s skills, without a leading skill: and without doubles; refuses them for parallel and when not a list of texts', () => {
    const two = (skills: unknown) => [{ name: 'a', prompt: 'p', skills }, { name: 'b', prompt: 'p' }];
    const h = (s: unknown, roles?: string[]) => checkTasks(two(s), at, HELPERS_LIMITS, roles);
    const kept = ok(h(['skill:test-driven-development', 'test-driven-development', ' x ']));
    expect(kept[0]!.skills).toEqual(['test-driven-development', 'x']);
    expect(kept[1]).not.toHaveProperty('skills');
    expect(ok(h(['x'], ['plan']))[0]!.skills).toEqual(['x']);
    for (const bad of ['x', [1], [''], {}]) expect(h(bad), JSON.stringify(bad)).toEqual({ refused: 'Not started: "a" has skills that are not a list of names.' });
    expect(checkTasks([{ ...task('a', ['a/**']), skills: ['x'] }, task('b', ['b/**']), task('c', ['c/**'])], at)).toEqual({ refused: expect.stringContaining('"skills" is not a task field') });
  });

  it('parallel keeps 3 to 8 and needs files', () => {
    expect(checkTasks(three(['a/**'], ['b/**']), at, PARALLEL_LIMITS)).toEqual({ refused: countWords(2) });
    expect(countWords(2)).toContain('parallel takes 3 to 8');
  });

  it('refuses a task with no files', () => {
    expect(checkTasks(three(['a/**'], [], ['c/**']), at)).toEqual({ refused: noFilesWords('t2') });
    expect(checkTasks([task('t1', ['a/**']), task('t2', ['b/**']), { name: 't3', prompt: 'x' }], at)).toEqual({ refused: noFilesWords('t3') });
  });

  it('refuses an unknown field', () => {
    const t = three(['a/**'], ['b/**'], ['c/**']);
    expect(checkTasks([t[0], { ...t[1], needs: 't1' }, t[2]], at)).toEqual({ refused: 'Not started: "needs" is not a task field. Use name, prompt and files.' });
  });

  it('turns an absolute path under the repo into a relative one, and refuses one outside', () => {
    const inside = process.platform === 'win32' ? 'E:\\proj\\toml\\**' : '/proj/toml/**';
    const outside = process.platform === 'win32' ? 'E:\\other\\toml\\**' : '/other/toml/**';
    expect(ok(checkTasks(three([inside], ['b/**'], ['c/**']), at))[0]!.files).toEqual(['toml/**']);
    expect(checkTasks(three([outside], ['b/**'], ['c/**']), at)).toHaveProperty('refused');
  });

  it('reads a backslash as a slash and refuses a bad glob in the globWords words', () => {
    expect(ok(checkTasks(three(['a\\b\\**'], ['b/**'], ['c/**']), at))[0]!.files).toEqual(['a/b/**']);
    expect(checkTasks(three(['a/[x]'], ['b/**'], ['c/**']), at)).toEqual({ refused: globWords('a/[x]') });
  });

  it('a chat in a subfolder prefixes the entries and the prompts', () => {
    const cwd = process.platform === 'win32' ? 'E:\\proj\\web' : '/proj/web';
    const r = ok(checkTasks(three(['a/**'], ['b/**'], ['c/**']), { repo: REPO, cwd }));
    expect(r[0]!.files).toEqual(['web/a/**']);
    expect(r[0]!.prompt).toBe('Work in the folder web.\ndo t1');
    expect(ok(checkTasks(three(['a/**'], ['b/**'], ['c/**']), at))[0]!.prompt).toBe('do t1');
  });
});

describe('contextOf', () => {
  const msg = (text: string, by?: string, role = 'user') => ({ type: 'message', data: { role, text, ...(by ? { by } : {}) } });
  it('keeps the user messages only, oldest first, and is not just the last one', () => {
    const rows = [msg('build five libraries'), msg('ok', undefined, 'assistant'), { type: 'note', data: { text: 'x' } }, msg('from reins', 'reins'), msg('yes')];
    expect(contextOf(rows, (s) => s)).toBe('build five libraries\n\nyes');
  });
  it('redacts and keeps the newest 4,000 characters', () => {
    expect(contextOf([msg('my key sk-1')], (s) => s.replace('sk-1', '[hidden]'))).toBe('my key [hidden]');
    const out = contextOf([msg('a'.repeat(3000)), msg('b'.repeat(3000))], (s) => s);
    expect(out).toHaveLength(4000);
    expect(out.endsWith('b'.repeat(3000))).toBe(true);
  });
});

describe('costLine', () => {
  it('says the cap and the spend, or that there is no limit', () => {
    expect(costLine(5, 0.38)).toBe(' Up to $5 in all. This chat has spent $0.38 so far.');
    expect(costLine(undefined, 1)).toBe(' This run has no limit. This chat has spent $1 so far.');
    expect(costLine(5, undefined)).toBe(' Up to $5 in all.');
  });
});

describe('specFromTasks and specFromLines', () => {
  it('the tool spec is always fenced, has no cap and no files', () => {
    const s = specFromTasks([{ name: 'a', prompt: 'pa' }, { name: 'b', prompt: 'pb' }], { check: 'npm test', install: 'npm ci' });
    expect(s).toEqual({
      title: '2 tasks at once', approve: 'fence', gate: 'npm test', install: 'npm ci',
      tasks: [{ name: 'a', prompt: 'pa', files: [] }, { name: 'b', prompt: 'pb', files: [] }],
    });
    expect(s).not.toHaveProperty('capUsd');
    expect(specFromTasks([{ name: 'a', prompt: 'p' }], {}).approve).toBe('fence');
  });

  // a copy of what specFromLines returned before the shared mapping
  const before = (text: string, o: { check?: string; install?: string; capUsd?: number; fence: boolean }) => {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    return {
      title: `${lines.length} tasks at once`,
      tasks: lines.map((line, i) => ({ name: `${i + 1}. ${line}`.slice(0, 60), prompt: line, files: [] as [] })),
      ...(o.fence ? { approve: 'fence' as const } : {}),
      ...(o.check !== undefined ? { gate: o.check } : {}),
      ...(o.install !== undefined ? { install: o.install } : {}),
      ...(o.capUsd !== undefined ? { capUsd: o.capUsd } : {}),
    };
  };
  const text = ' fix the nav \n\nadd a footer\n' + 'x'.repeat(80);
  it('specFromLines is unchanged for fence on, fence off and a cap', () => {
    expect(specFromLines(text, { fence: true })).toEqual(before(text, { fence: true }));
    expect(specFromLines(text, { fence: false, check: 'c' })).toEqual(before(text, { fence: false, check: 'c' }));
    expect(specFromLines(text, { fence: true, capUsd: 7, install: 'i' })).toEqual(before(text, { fence: true, capUsd: 7, install: 'i' }));
  });
});

describe('fillWords', () => {
  it('fills an array of tasks as their names joined', () => {
    expect(fillWords('Start: {tasks}.', { tasks: [{ name: 'a', x: 1 }, { name: 'sk-1' }, { nope: 1 }, 'str'] }, (s) => s.replace('sk-1', '[hidden]'))).toBe('Start: a, [hidden].');
    expect(fillWords('Start: {tasks}.', {})).toBe('Start: .');
  });
});

describe('playbooks', () => {
  const t = (id: string, over: Partial<Playbook> = {}): Playbook => ({ id, label: id, ...over });
  const templates = [t('template-fix-tests', { needs: 'check' }), t('template-broken', { broken: 'This template has errors: x' }), t('template-big', { usd: 6 }), t('template-small', { usd: 1 })];
  const saved = [t('mine'), t('mine-big', { usd: 6 })];

  const o = { templates, workflows: saved, chatLeft: 2 as number | undefined, hasCheck: true };
  it('finds a template or a saved playbook', () => {
    expect(playbookLookup('template-small', o)).toEqual({ entry: templates[3] });
    expect(playbookLookup('mine', o)).toEqual({ entry: saved[0] });
  });
  it('refuses an unknown name and points at reins_find, with no id list', () => {
    expect(playbookLookup('nope', o)).toEqual({ refused: unknownPlaybookWords('nope') });
    expect(unknownPlaybookWords('nope')).toBe('There is no playbook "nope". Find one with reins_find, kind playbook.');
  });
  it('refuses a broken one with its words, and one that needs a check', () => {
    expect(playbookLookup('template-broken', o)).toEqual({ refused: 'This template has errors: x' });
    expect(playbookLookup('template-fix-tests', { ...o, hasCheck: false })).toEqual({ refused: NEEDS_CHECK_WORDS });
  });
  it('refuses a budget over the money left, and not when there is no cap', () => {
    expect(playbookLookup('template-big', o)).toEqual({ refused: capWords(2, 6) });
    expect(playbookLookup('template-big', { ...o, chatLeft: undefined })).toEqual({ entry: templates[2] });
  });
});

describe('saveCheck', () => {
  // the step kinds a playbook is checked against come from the mods
  const h = tempHome();
  let mods: Mods;
  beforeAll(async () => { mods = await startMods({ dir: h.home, env: {} }); });
  afterAll(() => { mods?.dispose(); h.cleanup(); });
  const good = '---\nreins: 1\nname: x\n---\n\n## phase go\n> Say hello.\n';
  const redactor = { has: (s: string) => s.includes('sk-secret') };
  it('names are 1 to 64 lowercase letters, digits and dashes', () => {
    expect(TEMPLATE_NAME.test('fix-it-2')).toBe(true);
    expect(TEMPLATE_NAME.test('-x')).toBe(false);
    expect(TEMPLATE_NAME.test('a'.repeat(65))).toBe(false);
    expect(TEMPLATE_NAME.test('Upper')).toBe(false);
  });
  it('refuses a bad name, a key, and text with an error, and passes good text', () => {
    expect(saveCheck('Bad Name', good, redactor)).toHaveProperty('refused');
    expect(saveCheck('ok', good + 'sk-secret', redactor)).toEqual({ refused: KEY_IN_WORKFLOW });
    expect(saveCheck('sk-secret', good, redactor)).toEqual({ refused: KEY_IN_WORKFLOW });
    const bad = saveCheck('ok', 'not a playbook at all', redactor);
    expect(bad).toHaveProperty('refused');
    expect((bad as { refused: string }).refused.startsWith('Not saved: ')).toBe(true);
    expect(saveCheck('ok', good, redactor)).toEqual({});
  });
  const steps = (file: string) => {
    expect(saveCheck('x', file, { has: () => false })).toEqual({});
    return parseWorkflow(file).workflow!;
  };
  it('playbookFile makes a block of each numbered step, and a loop of a last "Repeat from step N"', () => {
    const w = steps(playbookFile('factory', 'Queue: jobs/QUEUE.md.\n\nRules for every step:\n- Never post: "ask" first.\n\n1. Setup. Read the queue.\n2. Pick. role: easy. Take a row.\n   1. nested stays\n```\n3. in a fence stays\n```\n3. Pick. The same title again.\n4. Repeat from step 2 until the queue is empty.'));
    expect(w.always).toEqual(['Queue: jobs/QUEUE.md.', 'Never post: "ask" first.']);
    expect(w.steps.map((s) => [s.kind, s.title ?? ''])).toEqual([['phase', 'Setup'], ['repeat', '']]);
    expect(w.steps[1]!.cond).toEqual({ t: 'done' });
    expect(w.steps[1]!.kids!.map((s) => s.title)).toEqual(['Pick', 'Pick', 'go again or stop']);
    expect(w.steps[1]!.kids![0]!.prompt).toContain('nested stays\n```\n3. in a fence stays');
    expect(w.steps[1]!.kids![2]!.prompt).toContain('until the queue is empty');
  });
  it('playbookFile reads numbered headings and "Step 1:", with a list of their own inside', () => {
    expect(steps(playbookFile('x', '## 1. Plan\n1. a\n2. b\n\n## 2. Build\nGo.')).steps.map((s) => s.title)).toEqual(['Plan', 'Build']);
    expect(steps(playbookFile('x', '**Step 1:** Plan it\n\n**Step 2:** Build it')).steps.map((s) => s.title)).toEqual(['Plan it', 'Build it']);
  });
  it('playbookFile makes one phase of text with no numbered list, and keeps a whole file as it is', () => {
    const text = 'Add a REST endpoint.\n\nRun npm test.';
    const file = playbookFile('add-endpoint', text);
    expect(file).toBe('---\nreins: 1\nname: add-endpoint\nalways: []\n---\n\n## phase do\n> Add a REST endpoint.\n>\n> Run npm test.\n');
    expect(saveCheck('add-endpoint', file, { has: () => false })).toEqual({});
    expect(saveCheck('add-endpoint', text, { has: () => false }).refused).toBeDefined();   // the plain text alone is not a playbook
    const whole = '---\nreins: 1\nname: x\nalways: []\n---\n\n## phase go\n> do it\n';
    expect(playbookFile('x', whole)).toBe(whole);
  });
});

describe('playbook steps', () => {
  it('stepsIn reads the prompt lines and cuts them to 8,000 characters', () => {
    const file = '---\nreins: 1\nname: add-endpoint\nalways: []\n---\n\n## phase do\n> Add a REST endpoint.\n>\n> 1. Route in src/app.js.\n';
    expect(stepsIn(file)).toBe('Add a REST endpoint.\n\n1. Route in src/app.js.');
    expect(stepsIn('> ' + 'x'.repeat(7900))!.endsWith(' (cut)')).toBe(false);
    expect(stepsIn('> ' + 'x'.repeat(8100))!.endsWith(' (cut)')).toBe(true);
  });

  it('stepsIn puts the always rules in front, and gives nothing without a > line', () => {
    const file = '---\nreins: 1\nname: a\nalways:\n  - Rule one.\n  - Rule two.\n---\n\n## phase do\n> Go.\n';
    expect(stepsIn(file)).toBe('Rules for every step:\n- Rule one.\n- Rule two.\n\nGo.');
    expect(stepsIn(file.replace(/\n/g, '\r\n'))).toBe('Rules for every step:\n- Rule one.\n- Rule two.\n\nGo.');
    expect(stepsIn('---\nreins: 1\nname: a\nalways:\n  - Rule one.\n---\n\n## phase do\n')).toBeUndefined();
  });

  it('skillsIn reads every skills: line once, in order', () => {
    expect(skillsIn('## phase a\nskills: x, y\n> go\n## phase b\nskills: y, z\n')).toEqual(['x', 'y', 'z']);
    expect(skillsIn('> no skills')).toEqual([]);
  });
});

describe('usableSkills', () => {
  const sk = (name: string, description: string, o: Partial<Skill> = {}): Skill => ({ name, description, dir: `/s/${name}`, source: 'home', read: true, ...o });
  it('leaves out a Browse one, a shadowed one and one with a problem, and keeps a userOnly one (the finder leaves it out, an attach reads it)', () => {
    const all = [sk('a', 'A'), sk('u', 'U', { userOnly: true }), sk('br', 'B', { read: false }), sk('sh', 'S', { shadowedBy: 'home' }), sk('bad', '', { problem: 'x' })];
    expect(usableSkills(all).map((s) => s.name)).toEqual(['a', 'u']);
  });
});

describe('W34 O3a: the tool specs with roles', () => {
  const LINE = 'Roles: plan (Planning); build (Writing code). Name the role by the kind of work; another role or a model is fine when it is reasonable, with a few words of why.';
  const IDS = ['plan', 'build'];
  const size = (n: string, specs = AGENT_TOOL_SPECS) => { const t = specs.find((x) => x.name === n)!; return JSON.stringify({ description: t.description, schema: t.schema }).length; };
  it('with no roles line the specs are the same objects', () => {
    expect(roleSpecs(AGENT_TOOL_SPECS, IDS, '')).toBe(AGENT_TOOL_SPECS);
  });
  it('with a line, helpers and parallel take role, model and why, and the originals are not changed', () => {
    const before = JSON.stringify(AGENT_TOOL_SPECS);
    const out = roleSpecs(AGENT_TOOL_SPECS, IDS, LINE);
    for (const n of ['reins_helpers', 'reins_parallel']) {
      const t = out.find((x) => x.name === n)!;
      const items = (t.schema.properties as { tasks: { items: { properties: Record<string, { enum?: string[] }> } } }).tasks.items.properties;
      expect(Object.keys(items), n).toEqual(expect.arrayContaining(['role', 'model', 'why']));
      expect(items.role!.enum).toEqual(IDS);
      expect(t.description).toContain(LINE);
    }
    expect(out.find((x) => x.name === 'reins_skill')!.description).toContain('`role:` (plan, build)');
    expect(out.find((x) => x.name === 'reins_find')).toBe(AGENT_TOOL_SPECS.find((x) => x.name === 'reins_find'));
    expect(JSON.stringify(AGENT_TOOL_SPECS)).toBe(before);
  });
  it('sizes: the added characters (chars/4 is the tokens) are small', () => {
    const out = roleSpecs(AGENT_TOOL_SPECS, ['orchestrator', 'plan', 'review', 'build', 'easy', 'judge'], LINE);
    const grew = (n: string) => size(n, out) - size(n);
    console.log(`role spec growth chars: helpers ${grew('reins_helpers')}, parallel ${grew('reins_parallel')}, skill ${grew('reins_skill')}`);
    expect(grew('reins_helpers')).toBeLessThan(900);
    expect(grew('reins_skill')).toBeLessThan(300);
  });
  const at = { repo: '/r', cwd: '/r' };
  const two = (extra: object) => [{ name: 'a', prompt: 'x', ...extra }, { name: 'b', prompt: 'y' }];
  it('checkTasks takes the three fields only when the roles are given', () => {
    expect(checkTasks(two({ role: 'plan' }), at, HELPERS_LIMITS)).toEqual({ refused: expect.stringContaining('"role" is not a task field. Use name, prompt, files and skills.') });
    expect(checkTasks(two({ needs: 'a' }), at, HELPERS_LIMITS, IDS)).toEqual({ refused: expect.stringContaining('Use name, prompt, files, role, model, why and skills.') });
    const ok = checkTasks(two({ role: 'plan', model: ' m-1 ', why: ' hard ' }), at, HELPERS_LIMITS, IDS) as unknown as { tasks: Array<Record<string, unknown>> };
    expect(ok.tasks[0]).toMatchObject({ role: 'plan', model: 'm-1', why: 'hard' });
    expect(ok.tasks[1]).not.toHaveProperty('role');
    expect(checkTasks(two({ role: 'wizard' }), at, HELPERS_LIMITS, IDS)).toEqual({ refused: expect.stringContaining('not one of: plan, build') });
    expect(checkTasks(two({ why: 'x'.repeat(121) }), at, HELPERS_LIMITS, IDS)).toEqual({ refused: expect.stringContaining('at most 120') });
    expect(checkTasks(two({ model: 5 }), at, HELPERS_LIMITS, IDS)).toEqual({ refused: expect.stringContaining('not a name') });
  });
});

describe('the agent tool specs', () => {
  const spec =(n: string) => AGENT_TOOL_SPECS.find((t) => t.name === n)!;
  it('the old names are gone and the loader is there', () => {
    const names = AGENT_TOOL_SPECS.map((t) => t.name);
    expect(names).not.toContain('reins_find_playbook');
    expect(names).not.toContain('reins_save_playbook');
    expect(names).not.toContain('reins_suggest_playbook');
    expect(names).toEqual(expect.arrayContaining(['reins_find', 'reins_load', 'reins_call']));
  });
  it('a chat is sent the loader and the memory tool; the rest are loadable', () => {
    expect([...FIXED_TOOLS].sort()).toEqual(['reins_call', 'reins_find', 'reins_helpers', 'reins_load', 'reins_memory', 'reins_skill']);
    expect(AGENT_TOOL_SPECS.filter((t) => !FIXED_TOOLS.has(t.name)).map((t) => t.name)).toEqual(['reins_parallel', 'reins_run_playbook']);
  });
  it('readOnly is data on the three tools that only read or only write memory', () => {
    expect(AGENT_TOOL_SPECS.filter((t) => t.readOnly).map((t) => t.name).sort()).toEqual(['reins_find', 'reins_load', 'reins_memory']);
  });
  it('the helper and parallel tools say what the guidance no longer says', () => {
    expect(spec('reins_helpers').description).toContain('runs no commands');
    expect(spec('reins_helpers').description).toContain('build files, module lists');
    expect(spec('reins_parallel').description).toContain('Do not ask the user in the chat first');
    expect(spec('reins_memory').description).toContain('who the user is');
  });
  it('reins_skill is fixed, asks a card (not readOnly), and its description and schema stay within 1,500 characters', () => {
    const s = spec('reins_skill');
    expect(s.readOnly).toBeUndefined();
    expect(s.words).toBe('Save to the skill {name} ({action}).');
    expect(s.description).not.toMatch(/comes? back/);
    expect(JSON.stringify({ description: s.description, schema: s.schema }).length).toBeLessThanOrEqual(1500);
  });
  it('reins_memory says short always-on rules only; facts go to the memory store tool (no backend name, no-memory-name), never both', () => {
    expect(spec('reins_memory').description).toContain('Only short always-on rules and preferences');
    expect(spec('reins_memory').description).toContain('go to the memory store tool when the chat has one, never both');
  });
  it('the descriptions of the loader are static: no number, no kind list that changes with what is installed', () => {
    for (const n of ['reins_find', 'reins_load', 'reins_call']) expect(spec(n).description, n).not.toMatch(/\d/);
    expect(spec('reins_call').words).toBe('Use {id}.');
  });
  it('the kind of reins_find is one of the loader\'s kinds, read from the table', () => {
    const kind = (JSON.parse(JSON.stringify(spec('reins_find').schema)) as { properties: { kind: { enum: string[] } } }).properties.kind.enum;
    expect(kind).toEqual(SOURCES.map((r) => r.kind));
    expect((spec('reins_find').schema as { required: string[] }).required).toEqual(['query']);
  });
  it('the input of reins_call is open', () => {
    expect((spec('reins_call').schema as { properties: { input: { additionalProperties: boolean } } }).properties.input.additionalProperties).toBe(true);
  });
});