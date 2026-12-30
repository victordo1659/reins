// W34 K0a: the `goal` and `roles` data kinds, a block's `defaultRole`, and the new settings keys.
import { describe, expect, it } from 'vitest';
import { SETTINGS, readSetting } from '../src/settings.js';
import { kindOf } from '../src/mods/kinds.js';
import { Registry } from '../src/mods/registry.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const problems = (kind: string, raw: Record<string, unknown>) => kindOf(kind)!.validate({ ...raw, kind }, { id: String(raw.id ?? 'x'), registry: new Registry() }).join(' ');

const GOAL = { order: 10, judge: 'Goal: {goal}\nReply: {reply}\nCalls: {calls}', user: 'Goal: {goal}', continue: 'Not done: "{missing}". Goal: {goal}' };
describe('goal kind', () => {
  it('good words pass', () => expect(problems('goal', GOAL)).toBe(''));
  it('each of judge, user and continue is 1 to 4,000 characters of text', () => {
    for (const k of ['judge', 'user', 'continue']) {
      expect(problems('goal', { ...GOAL, [k]: '' })).toContain(`\`${k}\` must be text of 1 to 4,000 characters`);
      expect(problems('goal', { ...GOAL, [k]: 'x'.repeat(4001) })).toContain(`\`${k}\` must be text`);
      expect(problems('goal', { ...GOAL, [k]: 7 })).toContain(`\`${k}\` must be text`);
    }
    expect(problems('goal', { ...GOAL, judge: 'x'.repeat(4000) })).toBe('');
  });
  it('only {goal}, {reply}, {calls} and {missing} are holes', () => {
    expect(problems('goal', { ...GOAL, user: 'Hello {name}' })).toContain('holds {name}; only');
  });
  it('a hidden character is refused, a line break is not', () => {
    expect(problems('goal', { ...GOAL, user: 'a‮b' })).toContain('`user` holds a control');
    expect(problems('goal', { ...GOAL, user: 'a​b' })).toContain('`user` holds a control');
    expect(problems('goal', { ...GOAL, user: 'a\nb' })).toBe('');
  });
  it('code and a missing order are refused', () => {
    expect(problems('goal', { ...GOAL, main: 'x.js' })).toContain('data only');
    expect(problems('goal', { ...GOAL, order: undefined })).toContain('`order` must be a number');
  });
});

const ROLES = { order: 10, roles: [{ id: 'plan', label: 'Planning', for: 'planning and design', default: ['planner'] }, { id: 'easy', label: 'Easy', for: 'chores' }] };
describe('roles kind', () => {
  it('good roles pass', () => expect(problems('roles', ROLES)).toBe(''));
  it('1 to 30 roles', () => {
    expect(problems('roles', { ...ROLES, roles: [] })).toContain('1 to 30 roles');
    expect(problems('roles', { ...ROLES, roles: Array.from({ length: 31 }, (_, i) => ({ id: `r${i}`, label: 'x', for: 'y' })) })).toContain('1 to 30 roles');
    expect(problems('roles', { ...ROLES, roles: 'plan' })).toContain('1 to 30 roles');
  });
  it('an id is a-z, 0-9 and dash, 1 to 30 characters, and not listed twice', () => {
    for (const id of ['Plan', 'a b', '', 'x'.repeat(31), 7]) expect(problems('roles', { ...ROLES, roles: [{ id, label: 'x', for: 'y' }] }), String(id)).toContain('.id` must be');
    expect(problems('roles', { ...ROLES, roles: [ROLES.roles[0], ROLES.roles[0]] })).toContain('lists `plan` twice');
  });
  it('label and for are one line, for at most 200 characters', () => {
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'y'.repeat(201) }] })).toContain('.for` must be one line of at most 200');
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'a\nb' }] })).toContain('.for` must be one line');
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: '', for: 'b' }] })).toContain('.label` must be one line');
  });
  it('default lists known uses only', () => {
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'y', default: ['chat', 'jobs', 'helpers', 'parallel', 'planner', 'goal', 'ask', 'bgreview'] }] })).toBe('');
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'y', default: ['lunch'] }] })).toContain('.default` must be a list of uses');
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'y', default: 'chat' }] })).toContain('.default` must be a list of uses');
  });
  it('a model is refused, on the mod and on a role, with the words', () => {
    const words = 'A roles mod names roles, not models; set the models in Settings > Roles.';
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'y', model: 'claude-x' }] })).toContain(words);
    expect(problems('roles', { ...ROLES, model: 'claude-x' })).toContain(words);
  });
  it('another key on a role is refused', () => {
    expect(problems('roles', { ...ROLES, roles: [{ id: 'a', label: 'x', for: 'y', provider: 'p' }] })).toContain('`provider`, which a role does not take');
  });
});

describe('step defaultRole', () => {
  const block = (over: Record<string, unknown>) => problems('step', { id: 'b', order: 10, main: 'x.js', provides: { steps: ['b'] }, view: { kind: 'b', fields: [], line: [] }, ...over });
  it('a role id passes; anything else is refused', () => {
    expect(block({ defaultRole: 'build' })).not.toContain('defaultRole');
    for (const v of ['Build', '', 7, 'a b']) expect(block({ defaultRole: v }), String(v)).toContain('`defaultRole` must be a role id');
  });
});

describe('settings keys', () => {
  const ok = (k: keyof typeof SETTINGS, v: unknown) => SETTINGS[k].valid(v);
  it('defaults', () => {
    const s = openStore(':memory:');
    expect([readSetting(s, 'fallback.models'), readSetting(s, 'goal.judgeModel'), readSetting(s, 'goal.stall'), readSetting(s, 'goal.rounds'), readSetting(s, 'jobs.stall'), readSetting(s, 'roles.map')]).toEqual([[], '', 3, 0, 3, {}]);
    s.close();
  });
  it('fallback.models: up to 10 one-line strings of at most 200 characters', () => {
    expect(ok('fallback.models', ['claude-sub:claude-sonnet-5-5', 'm'])).toBe(true);
    expect(ok('fallback.models', Array(11).fill('m'))).toBe(false);
    expect(ok('fallback.models', [''])).toBe(false);
    expect(ok('fallback.models', ['x'.repeat(201)])).toBe(false);
    expect(ok('fallback.models', ['a\nb'])).toBe(false);
    expect(ok('fallback.models', 'm')).toBe(false);
  });
  it('shell.windows is powershell or bash', () => {
    expect(ok('shell.windows', 'powershell') && ok('shell.windows', 'bash')).toBe(true);
    for (const v of ['cmd', '', true, undefined]) expect(ok('shell.windows', v)).toBe(false);
  });
  it('goal.judgeModel is a short one-line string', () => {
    expect(ok('goal.judgeModel', '')).toBe(true);
    expect(ok('goal.judgeModel', 'p:m')).toBe(true);
    expect(ok('goal.judgeModel', 'x'.repeat(201))).toBe(false);
    expect(ok('goal.judgeModel', 3)).toBe(false);
  });
  it('goal.stall, goal.rounds and jobs.stall are whole numbers, 0 is off', () => {
    expect(ok('goal.stall', 0) && ok('goal.rounds', 0) && ok('goal.stall', 5) && ok('goal.rounds', 100)).toBe(true);
    for (const k of ['goal.stall', 'goal.rounds'] as const) for (const v of [-1, 1.5, '3', null]) expect(ok(k, v), `${k} ${String(v)}`).toBe(false);
    expect(ok('jobs.stall', 0) && ok('jobs.stall', 10)).toBe(true);
    for (const v of [-1, 11, 1.5, null]) expect(ok('jobs.stall', v), String(v)).toBe(false);
  });
  it('roles.map: role id to provider, model and optional effort', () => {
    expect(ok('roles.map', {})).toBe(true);
    expect(ok('roles.map', { build: { provider: 'claude-sub', model: 'claude-sonnet-5-5', effort: 'medium' }, easy: { provider: 'p', model: 'm' } })).toBe(true);
    for (const bad of [[], 'x', { Build: { provider: 'p', model: 'm' } }, { build: 'p:m' }, { build: { provider: 'p' } }, { build: { provider: 'p', model: '' } }, { build: { provider: 'p', model: 'm', extra: 1 } }, { build: { provider: 'p', model: 'm', effort: 3 } }, { build: { provider: 'p', model: 'a\nb' } }]) {
      expect(ok('roles.map', bad), JSON.stringify(bad)).toBe(false);
    }
  });
  it('jobs.fixTries and jobs.redirects take null and 0 to 10; the defaults are null (no limit, P2b)', () => {
    for (const k of ['jobs.fixTries', 'jobs.redirects'] as const) {
      expect(ok(k, null) && ok(k, 0) && ok(k, 10)).toBe(true);
      for (const v of [-1, 11, 1.5, '2', undefined]) expect(ok(k, v), `${k} ${String(v)}`).toBe(false);
      expect(SETTINGS[k].default).toBe(null);
    }
    const s = openStore(':memory:');
    s.putSetting('jobs.fixTries', null);
    expect(readSetting(s, 'jobs.fixTries')).toBe(null);
    s.close();
  });
});
