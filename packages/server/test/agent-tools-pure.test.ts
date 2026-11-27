import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TEMPLATE_NAME, blocksLine, checkTasks, skillsLine, usableSkills, contextOf, costLine, findPlaybooks, playbookLookup, playbooksLine, playbookFile, playbookFor, saveCheck, stepsIn,
  NAME_TAKEN_WORDS, NEEDS_CHECK_WORDS, capWords, countWords, noFilesWords, overlapWords, unknownPlaybookWords,
  type Playbook,
} from '../src/agent-tools.js';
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

  it('lists the ones that work, leaving out broken, unmet needs and over budget', () => {
    expect(playbooksLine(templates, saved, 2, true)).toBe('Playbooks you can run here: mine, template-fix-tests, template-small.');
    expect(playbooksLine(templates, saved, 2, false)).toBe('Playbooks you can run here: mine, template-small.');
  });
  it('with no chat cap every budget fits, saved before templates', () => {
    expect(playbooksLine(templates, saved, undefined)).toBe('Playbooks you can run here: mine, mine-big, template-fix-tests, template-big, template-small.');
  });
  it('names every playbook with what it is for, saved first, while the line fits 1 KB; the rest are counted', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => t(`pb-${i}`, { purpose: `Do job ${i}.` }));
    expect(playbooksLine(twelve.slice(0, 4), twelve.slice(4), undefined)).toBe(
      'Playbooks you can run here: pb-4 (Do job 4), pb-5 (Do job 5), pb-6 (Do job 6), pb-7 (Do job 7), pb-8 (Do job 8), pb-9 (Do job 9), pb-10 (Do job 10), pb-11 (Do job 11), pb-0 (Do job 0), pb-1 (Do job 1), pb-2 (Do job 2), pb-3 (Do job 3).');
    const many = Array.from({ length: 40 }, (_, i) => t(`playbook-${i}`, { purpose: 'x'.repeat(60) }));
    const line = playbooksLine([], many, undefined);
    expect(Buffer.byteLength(line)).toBeLessThanOrEqual(1024);
    expect(line).toMatch(/\(and \d+ more: reins_find_playbook finds them by words\)\.$/);
  });
  it('is empty when nothing fits, and cut to 1 KB', () => {
    expect(playbooksLine([], [], undefined)).toBe('');
    const long = Array.from({ length: 5 }, (_, i) => t(`${'p'.repeat(250)}-${i}`));
    const line = playbooksLine(long, [], undefined);
    expect(Buffer.byteLength(line)).toBeLessThanOrEqual(1024);
    expect(line.endsWith('.')).toBe(true);
  });

  const o = { templates, workflows: saved, chatLeft: 2 as number | undefined, hasCheck: true };
  it('finds a template or a saved playbook', () => {
    expect(playbookLookup('template-small', o)).toEqual({ entry: templates[3] });
    expect(playbookLookup('mine', o)).toEqual({ entry: saved[0] });
  });
  it('refuses an unknown name and points at reins_find_playbook, with no id list', () => {
    expect(playbookLookup('nope', o)).toEqual({ refused: unknownPlaybookWords('nope') });
    expect(unknownPlaybookWords('nope')).toBe('There is no playbook "nope". Call reins_find_playbook to find one.');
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

describe('findPlaybooks', () => {
  const t = (id: string, over: Partial<Playbook> = {}): Playbook => ({ id, label: id, ...over });
  const run = (query: string, templates: Playbook[], workflows: Playbook[] = [], over: { chatLeft?: number; hasCheck?: boolean } = {}) =>
    findPlaybooks(query, { templates, workflows, chatLeft: over.chatLeft, hasCheck: over.hasCheck ?? true });

  it('matches by id, label and purpose words', () => {
    const list = [t('add-endpoint', { label: 'Add endpoint', purpose: 'Add a route with a test.' }), t('fix-tests'), t('other', { label: 'Changelog helper', purpose: 'Write the release notes' })];
    expect(run('endpoint', list)).toMatch(/^add-endpoint: /);
    expect(run('changelog', list)).toMatch(/^other: /);
    expect(run('release notes', list)).toMatch(/^other: /);
    expect(run('FIX the TESTS!', list)).toMatch(/^fix-tests: /);
  });
  it('answers one line per match: id, purpose, needs, budget', () => {
    expect(run('endpoint', [t('add-endpoint', { purpose: 'Add a route with a test.', needs: 'check', usd: 3 })])).toBe('add-endpoint: Add a route with a test. Needs: a test command. Budget: $3.');
    expect(run('endpoint', [t('add-endpoint')])).toBe('add-endpoint: add-endpoint. Needs: nothing. Budget: none.');
  });
  it('never returns a broken one, a needs-check one with no check, or one over the money left', () => {
    const list = [t('a-one', { broken: 'x' }), t('a-two', { needs: 'check' }), t('a-three', { usd: 9 }), t('a-four')];
    expect(run('a', list, [], { chatLeft: 2, hasCheck: false })).not.toMatch(/a-one|a-two|a-three/);
    expect(run('four', list, [], { chatLeft: 2, hasCheck: false })).toMatch(/^a-four: /);
    expect(run('one', list, [], { chatLeft: 2, hasCheck: false })).toMatch(/^No playbook matches/);
    expect(run('two', list, [], { chatLeft: 2, hasCheck: false })).toMatch(/^No playbook matches/);
    expect(run('three', list, [], { chatLeft: 2, hasCheck: false })).toMatch(/^No playbook matches/);
  });
  it('the best score first, ties in list order (saved, then templates, as the prompt line)', () => {
    const lines = run('add test', [t('x-add'), t('y-add-test'), t('z-add')], [t('w-test')]).split('\n');
    expect(lines.map((l) => l.split(':')[0])).toEqual(['y-add-test', 'w-test', 'x-add', 'z-add']);
  });
  it('7 matches give 5 lines and "2 more match"', () => {
    const seven = Array.from({ length: 7 }, (_, i) => t(`job-${i}`));
    const lines = run('job', seven).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines.slice(0, 5).map((l) => l.split(':')[0])).toEqual(['job-0', 'job-1', 'job-2', 'job-3', 'job-4']);
    expect(lines[5]).toBe('2 more match; use more words.');
  });
  it('no match gives the no-match words, the query cut to 60', () => {
    expect(run('nothing here', [t('a')])).toBe('No playbook matches "nothing here". Do the job in this chat. If it turns out large, with several steps that fit the blocks, and the user does it again, call reins_suggest_playbook as your last step.');
    expect(run('x'.repeat(100), [t('a')])).toBe(`No playbook matches "${'x'.repeat(60)}". Do the job in this chat. If it turns out large, with several steps that fit the blocks, and the user does it again, call reins_suggest_playbook as your last step.`);
    expect(run('', [t('a')])).toMatch(/^No playbook matches/);
  });
  it('a path-like query is only words', () => {
    expect(run('../../etc', [t('add-endpoint')])).toMatch(/^No playbook matches "\.\.\/\.\.\/etc"\. Do the job in this chat\./);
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
  it('playbookFile wraps plain Markdown into a one-phase playbook that loads, and keeps a whole file as it is', () => {
    const text = 'Add a REST endpoint with a test and a changelog line.\n\n1. Add the route in src/app.js.\n2. Add a test, run npm test.';
    const file = playbookFile('add-endpoint', text);
    expect(file.startsWith('---\nreins: 1\nname: add-endpoint\n')).toBe(true);
    expect(file).toContain('> Add a REST endpoint with a test and a changelog line.\n>\n> 1. Add the route in src/app.js.');
    expect(saveCheck('add-endpoint', file, { has: () => false })).toEqual({});
    expect(saveCheck('add-endpoint', text, { has: () => false }).refused).toBeDefined();   // the plain text alone is not a playbook
    const whole = '---\nreins: 1\nname: x\nalways: []\n---\n\n## phase go\n> do it\n';
    expect(playbookFile('x', whole)).toBe(whole);
  });
  it('has the name-taken words', () => {
    expect(NAME_TAKEN_WORDS).toBe('A playbook with that name already exists.');
  });
});

describe('playbook steps', () => {
  it('stepsIn reads the prompt lines; the find answer carries the top match\'s steps', () => {
    const file = '---\nreins: 1\nname: add-endpoint\nalways: []\n---\n\n## phase do\n> Add a REST endpoint.\n>\n> 1. Route in src/app.js.\n';
    const steps = stepsIn(file);
    expect(steps).toBe('Add a REST endpoint.\n\n1. Route in src/app.js.');
    const out = findPlaybooks('add an endpoint', { templates: [], workflows: [{ id: 'add-endpoint', purpose: 'Add a REST endpoint.', steps }], chatLeft: undefined, hasCheck: true });
    expect(out).toContain('Steps of add-endpoint (follow them in this chat, or run it as a run with reins_run_playbook):\nAdd a REST endpoint.');
    expect(stepsIn('> ' + 'x'.repeat(2100))!.endsWith(' (cut)')).toBe(true);
    const none = findPlaybooks('add an endpoint', { templates: [], workflows: [{ id: 'add-endpoint', purpose: 'Add a REST endpoint.' }], chatLeft: undefined, hasCheck: true });
    expect(none).not.toContain('Steps of');
  });
});

describe('playbookFor', () => {
  const saved = { id: 'add-endpoint', purpose: 'Add a new REST endpoint to the kanban app, with a test and a CHANGELOG line.', steps: 'Steps.' };
  it('fits on two shared long words, takes the best, skips seen and stepless ones', () => {
    const chat2 = "We need a route that lists a board's empty columns. Cover it with a test and note it in the changelog.";
    expect(playbookFor(chat2, [saved], new Set())?.id).toBe('add-endpoint');
    expect(playbookFor(chat2, [saved], new Set(['add-endpoint']))).toBeUndefined();
    expect(playbookFor('fix the login test', [saved], new Set())).toBeUndefined();   // one shared word
    expect(playbookFor(chat2, [{ ...saved, steps: undefined }], new Set())).toBeUndefined();
    const decoy = { id: 'write-test', purpose: 'Write a unit test.', steps: 'x' };
    expect(playbookFor(chat2, [decoy, saved], new Set())?.id).toBe('add-endpoint');
  });
});

describe('blocksLine', () => {
  const b = (kind: string, description?: string) => ({ kind, ...(description !== undefined ? { description } : {}) });
  it('lists the kinds with what they do, in the order given', () => {
    expect(blocksLine([b('phase', 'A titled turn'), b('fork', 'Run branches side by side')])).toBe('Blocks a playbook can use here: phase (A titled turn), fork (Run branches side by side).');
  });
  it('a custom block mod appears with no code change, a long description is cut to one line of 60 characters', () => {
    const line = blocksLine([b('phase', 'A titled turn'), b('lint-pass', `Line one\nline two ${'x'.repeat(100)}`)]);
    expect(line).toContain('lint-pass (Line one line two ');
    expect(line).not.toContain('\n');
    expect(line).not.toContain('x'.repeat(61));
  });
  it('is cut to 1 KB with the rest counted', () => {
    const line = blocksLine(Array.from({ length: 60 }, (_, i) => b(`block-${i}`, 'y'.repeat(60))));
    expect(Buffer.byteLength(line)).toBeLessThanOrEqual(1024);
    expect(line).toMatch(/\(and \d+ more\)\.$/);
  });
  it('is empty with no blocks', () => {
    expect(blocksLine([])).toBe('');
  });
});
describe('skillsLine', () => {
  const sk = (name: string, description: string, o: Partial<Skill> = {}): Skill => ({ name, description, dir: `/s/${name}`, source: 'home', read: true, ...o });
  const HEAD = 'Skills (load one with reins_skill before you start, when the task fits it):';
  it('is the rule line, then one row per skill with its description', () => {
    expect(skillsLine([sk('release-notes', 'Write release notes from the git log'), sk('b', 'Do b')])).toBe(`${HEAD}\n- release-notes: Write release notes from the git log\n- b: Do b`);
  });
  it('leaves out a userOnly skill, a Browse one, a shadowed one and one with a problem; empty gives an empty string', () => {
    const all = [sk('a', 'A'), sk('u', 'U', { userOnly: true }), sk('br', 'B', { read: false }), sk('sh', 'S', { shadowedBy: 'home' }), sk('bad', '', { problem: 'x' })];
    expect(skillsLine(all)).toBe(`${HEAD}\n- a: A`);
    expect(usableSkills(all).map((s) => s.name)).toEqual(['a', 'u']);
    expect(skillsLine([])).toBe('');
    expect(skillsLine([sk('u', 'U', { userOnly: true })])).toBe('');
  });
  it('past 8,000 characters the rest are named without a description', () => {
    const many = Array.from({ length: 60 }, (_, i) => sk(`skill-${i}`, 'd'.repeat(200)));
    const line = skillsLine(many);
    expect(line.length).toBeLessThanOrEqual(8000);
    expect(line).toMatch(/- skill-59$/);
    expect(line).not.toContain('(and ');
    expect(line).toMatch(/- skill-0: d{200}\n/);
  });
  it('past that again the line ends with the count and the hint', () => {
    const many = Array.from({ length: 2000 }, (_, i) => sk(`skill-number-${i}`, 'desc'));
    const line = skillsLine(many);
    expect(line.length).toBeLessThanOrEqual(8000);
    expect(line).toMatch(/\(and \d+ more: reins_skill with no name lists them all\)\.$/);
  });
});