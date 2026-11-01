import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setConds } from '../src/condKinds.js';
import { registerView } from '../src/canvasKinds.js';
import { endedLine, lineStates, matchKinds, scopeGroups } from '../src/playbookShell.js';
import { PHASE, type RunPhase, type RunView } from '../src/runState.js';

describe('endedLine', () => {
  const run = (phase: RunPhase, extra: object = {}) => ({ phase, runId: 'r1', turns: 0, cost: 0, current: [], endedAt: 'gate-2', ...extra }) as unknown as RunView;
  it('an ended run says how it ended, from the phase words', () => {
    for (const p of ['done', 'stopped', 'paused', 'failed'] as const) {
      const r = run(p, { error: 'x' });
      expect(endedLine(r, undefined, undefined)).toBe(PHASE[p].words(r));
    }
  });
  it('a start in flight, or a refused start, wins over the last run', () => {
    expect(endedLine(run('done'), 'Starting the run…', undefined)).toBe('Starting the run…');
    expect(endedLine(run('none'), 'The run did not start.', undefined)).toBe('The run did not start.');
  });
  it('a dismissed run says nothing; a run that is going is the run line, not this', () => {
    expect(endedLine(run('done'), undefined, 'r1')).toBeUndefined();
    expect(endedLine(run('done'), undefined, 'r0')).toBeDefined();
    expect(endedLine(run('running'), undefined, undefined)).toBeUndefined();
    expect(endedLine(run('none'), undefined, undefined)).toBeUndefined();
  });
});

describe('scopeGroups', () => {
  const w = (name: string, scope: 'project' | 'user') => ({ path: `${name}.md`, name, scope });
  it('groups This project then Mine and keeps the list order inside a group', () => {
    const g = scopeGroups([w('b', 'user'), w('a', 'project'), w('c', 'project')]);
    expect(g.map((x) => x.title)).toEqual(['This project', 'Mine']);
    expect(g[0]!.items.map((x) => x.name)).toEqual(['a', 'c']);
    expect(g[1]!.items.map((x) => x.name)).toEqual(['b']);
  });
  it('leaves out an empty group, and gives none for an empty list', () => {
    expect(scopeGroups([w('a', 'user')]).map((x) => x.title)).toEqual(['Mine']);
    expect(scopeGroups([])).toEqual([]);
  });
});

describe('matchKinds', () => {
  let off: Array<() => void> = [];
  beforeEach(() => {
    off = [
      registerView({ kind: 'zz-ask', fields: [], line: ['ask'], colour: 'soft', card: { label: 'ask the user', section: 'Flow' } } as never),
      registerView({ kind: 'zz-run', fields: [], line: ['run'], colour: 'hard', card: { label: 'run a command', section: 'Flow' } } as never),
      registerView({ kind: 'zz-hid', fields: [], line: ['hid'], colour: 'hard' } as never),
    ];
    setConds([{ t: 'zzc', label: 'tests pass', fresh: { t: 'zzc' } }]);
  });
  afterEach(() => { for (const f of off) f(); setConds([]); });
  it('finds a block by part of its card label, any case, and a condition by its label', () => {
    expect(matchKinds('COMM').kinds).toContain('zz-run');
    expect(matchKinds('comm').kinds).not.toContain('zz-ask');
    expect(matchKinds('pass').conds).toEqual(['zzc']);
  });
  it('an empty or blank search offers everything with a card; a block with no card is never offered', () => {
    const all = matchKinds('  ');
    expect(all.kinds).toEqual(expect.arrayContaining(['zz-ask', 'zz-run']));
    expect(all.kinds).not.toContain('zz-hid');
    expect(all.conds).toEqual(['zzc']);
  });
});

describe('lineStates', () => {
  it('maps a step to its line from the run, and leaves out a step the run has no state for', () => {
    const steps = [{ id: 'a', pos: { line: 6 } }, { id: 'b', pos: { line: 9 } }, { id: 'c' }];
    const m = lineStates(steps, { a: { state: 'done' }, b: { state: 'active' }, c: { state: 'done' } });
    expect([...m]).toEqual([[6, 'done'], [9, 'active']]);
    expect(lineStates(steps, {}).size).toBe(0);
  });
});