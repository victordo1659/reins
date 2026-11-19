import { describe, it, expect } from 'vitest';
import { checkSpec } from '../../server/src/parallel.js';
import { isWave } from '../../server/src/parallel-wave.js';
import { specFromLines } from '../src/parallelPlain.js';

const o = { capUsd: 5, fence: true };

describe('specFromLines', () => {
  it('drops blank lines and trims the rest', () => {
    const s = specFromLines('  fix the nav \r\n\n   \nadd a footer\n', o);
    expect(s.tasks.map((t) => t.prompt)).toEqual(['fix the nav', 'add a footer']);
    expect(s.title).toBe('2 tasks at once');
  });

  it('numbers the names and cuts them to 60 characters, keeping the whole line as the prompt', () => {
    const long = 'x'.repeat(100);
    const s = specFromLines(`one\n${long}`, o);
    expect(s.tasks[0]!.name).toBe('1. one');
    expect(s.tasks[1]!.name).toHaveLength(60);
    expect(s.tasks[1]!.name.startsWith('2. xxx')).toBe(true);
    expect(s.tasks[1]!.prompt).toBe(long);
  });

  it('two identical lines pass the checker with two slugs', () => {
    const r = checkSpec(specFromLines('same\nsame', o));
    if (!('value' in r)) throw new Error(r.error);
    expect(new Set(r.value.tasks.map((t) => t.slug)).size).toBe(2);
    expect(r.value.tasks.every((t) => t.playbook === '' && t.prompt === 'same')).toBe(true);
  });

  it('every task has files: [] so the run is a wave', () => {
    const s = specFromLines('a\nb', o);
    expect(s.tasks.every((t) => Array.isArray(t.files) && t.files.length === 0)).toBe(true);
    const r = checkSpec(s);
    if (!('value' in r)) throw new Error(r.error);
    expect(isWave(r.value)).toBe(true);
  });

  it('leaves out gate and install when not given, and carries them when given', () => {
    const bare = specFromLines('a', o);
    expect('gate' in bare).toBe(false);
    expect('install' in bare).toBe(false);
    const full = specFromLines('a', { ...o, check: 'npm test', install: 'npm ci' });
    expect(full.install).toBe('npm ci');
    expect(full.gate).toBe('npm test');
  });

  it('sets approve only when the fence is on', () => {
    expect(specFromLines('a', o).approve).toBe('fence');
    expect('approve' in specFromLines('a', { ...o, fence: false })).toBe(false);
  });

  it('takes the cap from the caller, and the default is the one constant', () => {
    expect(specFromLines('a', { fence: true })).not.toHaveProperty('capUsd');   // no cap unless the user set one
    expect(specFromLines('a', o).capUsd).toBe(5);
    expect(specFromLines('a', { ...o, capUsd: 12 }).capUsd).toBe(12);
  });
});
