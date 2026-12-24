import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { globMatcher, isValidGlob, relPath } from '@reins/core';
import { checkRules, promptBlock, readRules, suggestCheck, validate, writeRules, type Rule } from '../src/mods/rules/rules.js';

const h = { relPath, globMatcher, isValidGlob, has: (t: string) => t.includes('sk-secret') };
const WORDS = 'Run only the affected tests, never the whole suite';
const vit: Rule = { id: 'r_1', words: WORDS, on: true, do: 'block', check: { command: '\\bvitest run\\b(?!.*\\.(test|spec)\\.[cm]?[jt]sx?\\b)' } };
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-cwd-'));
const call = (rules: Rule[], tool: string, input: Record<string, unknown>, at = cwd) => checkRules(rules, { tool, input, cwd: at }, h);

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-home-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

describe('readRules', () => {
  it('no file means no rules', () => { expect(readRules(home)).toEqual({ rules: [] }); });
  it('bad JSON is an error in words', () => {
    fs.writeFileSync(path.join(home, 'rules.json'), '{ nope');
    const r = readRules(home);
    expect(r.rules).toEqual([]);
    expect(r.error).toMatch(/^rules\.json: /);
  });
  it('a bad rule names its number', () => {
    fs.writeFileSync(path.join(home, 'rules.json'), JSON.stringify({ v: 1, rules: [vit, vit, { id: 'x', on: true, do: 'block' }] }));
    expect(readRules(home)).toEqual({ rules: [], error: 'rules.json: rule 3 has no words.' });
  });
  it('write then read round-trips and leaves no temp file', () => {
    writeRules(home, [vit]);
    expect(readRules(home)).toEqual({ rules: [vit] });
    expect(fs.readdirSync(home)).toEqual(['rules.json']);
  });
});

describe('checkRules', () => {
  it('blocks the whole suite, lets a named test file run', () => {
    const b = 'Blocked by rule: ' + WORDS;
    expect(call([vit], 'Bash', { command: 'npx vitest run' })).toEqual({ block: b });
    expect(call([vit], 'Bash', { command: 'vitest run packages/server/test' })).toEqual({ block: b });
    expect(call([vit], 'Bash', { command: 'vitest run packages/server/test/hooks.test.ts' })).toBeUndefined();
  });
  it('ask gives ask, and a block beats an ask', () => {
    const ask: Rule = { ...vit, id: 'r_2', do: 'ask' };
    expect(call([ask], 'Bash', { command: 'vitest run' })).toEqual({ ask: WORDS });
    expect(call([ask, vit], 'Bash', { command: 'vitest run' })).toEqual({ block: 'Blocked by rule: ' + WORDS });
  });
  it('skips off rules and other folders, holds in a sub folder', () => {
    const c = { command: 'vitest run' };
    expect(call([{ ...vit, on: false }], 'Bash', c)).toBeUndefined();
    expect(call([{ ...vit, folder: path.join(cwd, 'other') }], 'Bash', c)).toBeUndefined();
    expect(call([{ ...vit, folder: cwd }], 'Bash', c)).toBeDefined();
    const sub = path.join(cwd, 'a');
    fs.mkdirSync(sub, { recursive: true });
    expect(call([{ ...vit, folder: cwd }], 'Bash', c, sub)).toBeDefined();
  });
  it('a prompt only rule never blocks', () => {
    expect(call([{ id: 'r', words: 'Be kind', on: true, do: 'block' }], 'Bash', { command: 'rm -rf /' })).toBeUndefined();
  });
  it('tool is matched on the whole name', () => {
    const r: Rule = { id: 'r', words: 'no writes', on: true, do: 'block', check: { tool: 'Write' } };
    expect(call([r], 'Write', {})).toBeDefined();
    expect(call([r], 'WriteMore', {})).toBeUndefined();
  });
  describe('path', () => {
    const r: Rule = { id: 'r', words: 'Keep out of secret', on: true, do: 'block', check: { path: 'secret/**' } };
    const hit = (p: string) => call([r], 'Read', { file_path: p });
    it('plain, ./a/../secret/x, backslash, absolute', () => {
      expect(hit('secret/x')).toBeDefined();
      expect(hit('./a/../secret/x')).toBeDefined();
      expect(hit('.\\secret\\x')).toBeDefined();
      expect(hit(path.join(cwd, 'secret', 'x'))).toBeDefined();
      expect(hit('public/x')).toBeUndefined();
    });
    it.runIf(process.platform === 'win32')('SECRET/x on win32', () => { expect(hit('SECRET/x')).toBeDefined(); });
    it('reads input.path too, and a path outside the folder is matched as absolute', () => {
      expect(call([r], 'Glob', { path: 'secret/y' })).toBeDefined();
      const out: Rule = { ...r, check: { path: '**/outside-zone/**' } };
      expect(call([out], 'Read', { file_path: path.resolve(cwd, '..', 'outside-zone', 'f') })).toBeDefined();
    });
  });
  it('a long command is read to its end: what is after 10,000 characters is blocked or asked about', () => {
    const notes = `$notes = @'\n${'a line of release notes\n'.repeat(5_000)}'@\n`; // about 120,000 characters
    const force = (d: Rule['do']): Rule => ({ id: 'r', words: 'Never force push', on: true, do: d, check: { command: 'git push --force\\s*$' } });
    expect(call([force('block')], 'Bash', { command: `${notes}git push --force` })).toEqual({ block: 'Blocked by rule: Never force push' });
    expect(call([force('ask')], 'Bash', { command: `${notes}git push --force` })).toEqual({ ask: 'Never force push' });
    // The other way round: the same long text without it runs, and so does one whose first 10,000 characters end in it (`$` is the real end, not a cut).
    expect(call([force('block'), force('ask')], 'Bash', { command: `${notes}git push` })).toBeUndefined();
    const cut = `${'x'.repeat(10_000 - 'git push --force'.length)}git push --force-with-lease`;
    expect(call([force('block'), force('ask')], 'Bash', { command: cut })).toBeUndefined();
  });
  it('a pattern too slow for a long command never lets it by: a Block rule blocks, an Ask rule asks', () => {
    const slow = (what: Rule['do']): Rule => ({ id: 'r', words: 'Slow one', on: true, do: what, check: { command: 'a.*b.*c.*d$' } });
    const command = 'abc'.repeat(20_000);
    expect(call([slow('block')], 'Bash', { command })).toEqual({ block: 'A rule check took too long, so the call was blocked. Fix the slow pattern on the Rules page.' });
    expect(call([slow('ask')], 'Bash', { command })).toEqual({ ask: 'Slow one' });
  });
  it('a catastrophic pattern is a block within a second', () => {
    const bad: Rule = { id: 'r', words: 'Slow one', on: true, do: 'block', check: { command: '(a+)+$' } };
    const t = Date.now();
    const v = call([bad], 'Bash', { command: 'a'.repeat(40) + 'b' });
    expect(Date.now() - t).toBeLessThan(1000);
    expect(v).toEqual({ block: 'A rule check took too long, so the call was blocked. Fix the slow pattern on the Rules page.' });
  });
  it('a clock past the total budget blocks with "a rule check took too long", not the next rule', () => {
    const quiet = (n: number): Rule => ({ id: 'q' + n, words: 'Rule number ' + n, on: true, do: 'block', check: { command: 'zzz' + n } });
    let t = 0;
    const v = checkRules([quiet(1), quiet(2), quiet(3)], { tool: 'Bash', input: { command: 'ls' }, cwd }, h, () => (t += 1500));
    expect(v).toEqual({ block: 'A rule check took too long, so the call was blocked. Fix the slow pattern on the Rules page.' });
    expect(JSON.stringify(v)).not.toContain('Rule number');
  });
  it('a slow machine does not block 100 fine rules (10 ms per rule on the clock)', () => {
    const fine = Array.from({ length: 100 }, (_, i): Rule => ({ id: 'f' + i, words: 'Fine ' + i, on: true, do: 'block', check: { command: 'zzz' + i } }));
    let t = 0;
    expect(checkRules(fine, { tool: 'Bash', input: { command: 'ls' }, cwd }, h, () => (t += 10))).toBeUndefined();
  });
  it('a path rule follows a link: a junction into secret/ is caught', () => {
    const r: Rule = { id: 'r', words: 'Keep out of secret', on: true, do: 'block', check: { path: 'secret/**' } };
    fs.mkdirSync(path.join(cwd, 'secret'), { recursive: true });
    const link = path.join(cwd, 'innocent-link');
    fs.symlinkSync(path.join(cwd, 'secret'), link, 'junction');
    expect(call([r], 'Read', { file_path: 'innocent-link/x.txt' })).toEqual({ block: 'Blocked by rule: Keep out of secret' });
    expect(call([r], 'Read', { file_path: 'public/x.txt' })).toBeUndefined();
  });
  it('100 bad rules end within the total budget', () => {
    const bad = Array.from({ length: 100 }, (_, i): Rule => ({ id: 'r' + i, words: 'Slow ' + i, on: true, do: 'ask', check: { command: '(a+)+$' } }));
    const t = Date.now();
    const v = call(bad, 'Bash', { command: 'a'.repeat(40) + 'b' });
    expect(Date.now() - t).toBeLessThan(1500);
    expect(v).toEqual({ ask: 'Slow 0' });
  });
  it('an invalid regex at check time blocks, never throws', () => {
    const r: Rule = { id: 'r', words: 'Broken', on: true, do: 'ask', check: { command: '(' } };
    expect(call([r], 'Bash', { command: 'x' })).toHaveProperty('block');
  });
});

describe('validate', () => {
  const ok = (c: Rule['check'], words = 'A rule') => validate({ id: 'r', words, on: true, do: 'block', check: c }, h);
  it('refuses a bad regex, a bad glob, long or broken words, long pattern, a key', () => {
    expect(ok({ command: '(' }).error).toMatch(/command/);
    expect(ok({ tool: '[' }).error).toMatch(/tool/);
    expect(ok({ path: 'a[' }).error).toMatch(/path/);
    expect(ok(undefined, 'x'.repeat(201)).error).toBeTruthy();
    expect(ok(undefined, 'two\nlines').error).toBeTruthy();
    expect(ok(undefined, '').error).toBeTruthy();
    expect(ok({ command: 'a'.repeat(301) }).error).toBeTruthy();
    expect(ok(undefined, 'use sk-secret here').error).toBeTruthy();
    expect(ok({ command: 'ok' }).error).toBeUndefined();
  });
  it('refuses a pattern that backtracks without end, where it is saved', () => {
    expect(ok({ command: '(a+)+$' }).error).toBe('The command pattern is too slow. Make it simpler.');
    expect(ok({ tool: '(a+)+$' }).error).toBe('The tool pattern is too slow. Make it simpler.');
  });
  it('refuses a field that readRules would refuse', () => {
    const base = { id: 'r', words: 'A rule', on: true, do: 'block' } as const;
    expect(validate({ ...base, on: 'yes' as never }, h).error).toBe('On must be true or false.');
    expect(validate({ ...base, folder: 5 as never }, h).error).toBe('The folder must be text.');
    expect(validate({ ...base, check: 'x' as never }, h).error).toBe('The check is not valid.');
    expect(validate({ ...base, id: '' }, h).error).toBe('The rule has no id.');
    expect(validate({ ...base }, h).error).toBeUndefined();
  });
  it('tool .* saves with a warning', () => {
    expect(ok({ tool: '.*' })).toEqual({ warning: 'This rule stops every tool.' });
  });
});

describe('promptBlock', () => {
  it('lists rules that are on and in scope', () => {
    const rules: Rule[] = [
      { id: 'a', words: 'One', on: true, do: 'block' },
      { id: 'b', words: 'Off', on: false, do: 'block' },
      { id: 'c', words: 'Elsewhere', on: true, do: 'ask', folder: path.join(cwd, 'nope') },
      { id: 'd', words: 'Two', on: true, do: 'ask', folder: cwd },
    ];
    expect(promptBlock(rules, cwd)).toBe('## Rules from the owner\n- One\n- Two');
  });
  it('is empty with none, and stops at 4000 characters', () => {
    expect(promptBlock([], cwd)).toBe('');
    const many = Array.from({ length: 100 }, (_, i): Rule => ({ id: 'r' + i, words: 'w'.repeat(100) + i, on: true, do: 'block' }));
    const s = promptBlock(many, cwd);
    expect(s.length).toBeLessThanOrEqual(4000);
    expect(s.endsWith('- (more rules on the Rules page)')).toBe(true);
  });
});

describe('suggestCheck', () => {
  it('a backticked command gives an escaped command pattern', () => {
    expect(suggestCheck('Never run `vitest run` on all')).toEqual({ command: '\\bvitest run\\b' });
    expect(suggestCheck('No `rm -rf`')).toEqual({ command: '\\brm -rf\\b' });
    expect(suggestCheck('No `foo()`')).toEqual({ command: '\\bfoo\\(\\)' });
    expect(suggestCheck('No `a.b`')).toEqual({ command: '\\ba\\.b\\b' });
  });
  it('a backticked text with / or * gives a path', () => {
    expect(suggestCheck('Keep out of `secret/**`')).toEqual({ path: 'secret/**' });
  });
  it('else none', () => {
    expect(suggestCheck('Be careful')).toBeUndefined();
  });
});
