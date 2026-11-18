// The check command: detection from mod rules, pins, and running it (W5 spec 7).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectCheck, movedPins, pinsFor, runCheck } from '../src/check.js';
import type { CheckRule } from '../src/safety-types.js';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-check-')));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
let proj: string;
let n = 0;
beforeEach(() => {
  proj = path.join(root, `case${++n}`, 'proj');
  fs.mkdirSync(proj, { recursive: true });
});
const put = (name: string, text: string, dir = proj) => fs.writeFileSync(path.join(dir, name), text);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const npm: CheckRule = { file: 'package.json', json: 'scripts.test', not: 'no test specified', command: 'npm test', why: 'package.json has a test script' };
const pytest: CheckRule = { file: 'pyproject.toml', has: '[tool.pytest', command: 'python -m pytest', why: 'pyproject.toml sets up pytest' };
const cargo: CheckRule = { file: 'Cargo.toml', command: 'cargo test', why: 'this is a Rust project' };
const mod = (id: string, order: number, ...rules: CheckRule[]) => ({ id, order, rules });

describe('detectCheck', () => {
  it('reads a package.json that starts with a BOM', () => {
    put('package.json', '﻿' + JSON.stringify({ scripts: { test: 'node --test' } }));
    expect(detectCheck(proj, [mod('m1', 10, npm)])?.command).toBe('npm test');
  });
  it('reads a json rule and pins the string it read', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
    expect(detectCheck(proj, [mod('m1', 10, npm)])).toEqual({
      command: 'npm test',
      from: 'm1',
      why: npm.why,
      pin: { file: 'package.json', json: 'scripts.test', value: 'vitest run' },
    });
  });

  it('skips a json rule whose string holds `not`, or that has no scripts', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
    expect(detectCheck(proj, [mod('m1', 10, npm)])).toBeUndefined();
    put('package.json', JSON.stringify({ name: 'x' }));
    expect(detectCheck(proj, [mod('m1', 10, npm)])).toBeUndefined();
    put('package.json', '{ not json');
    expect(detectCheck(proj, [mod('m1', 10, npm)])).toBeUndefined();
  });

  it('a has rule matches on the text and pins the sha256 of the file', () => {
    const text = '[tool.pytest.ini_options]\nx = 1\n';
    put('pyproject.toml', text);
    expect(detectCheck(proj, [mod('p', 10, pytest)])).toEqual({ command: 'python -m pytest', from: 'p', why: pytest.why, pin: { file: 'pyproject.toml', value: sha(text) } });
    put('pyproject.toml', '[tool.other]\n');
    expect(detectCheck(proj, [mod('p', 10, pytest)])).toBeUndefined();
  });

  it('a bare file rule matches when the file exists', () => {
    expect(detectCheck(proj, [mod('c', 10, cargo)])).toBeUndefined();
    put('Cargo.toml', '[package]\n');
    expect(detectCheck(proj, [mod('c', 10, cargo)])?.command).toBe('cargo test');
  });

  it('the mod with the lower order wins whatever the array order; inside a mod the first rule wins', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
    put('Cargo.toml', '[package]\n');
    expect(detectCheck(proj, [mod('late', 20, cargo), mod('early', 10, npm)])?.from).toBe('early');
    expect(detectCheck(proj, [mod('early', 10, npm), mod('late', 20, cargo)])?.from).toBe('early');
    expect(detectCheck(proj, [mod('one', 10, cargo, npm)])?.command).toBe('cargo test');
    expect(detectCheck(proj, [mod('one', 10, npm, cargo)])?.command).toBe('npm test');
  });

  it('refuses a path outside the folder, and a link that leads out of it', () => {
    const outer = path.dirname(proj);
    put('x.json', JSON.stringify({ a: 'b' }), outer);
    const up: CheckRule = { file: '../x.json', json: 'a', command: 'x', why: 'w' };
    // Pair: the same rule with a name inside the folder matches.
    put('x.json', JSON.stringify({ a: 'b' }));
    expect(detectCheck(proj, [mod('m', 10, { ...up, file: 'x.json' })])?.pin.value).toBe('b');
    fs.rmSync(path.join(proj, 'x.json'));
    expect(detectCheck(proj, [mod('m', 10, up)])).toBeUndefined();

    const outside = path.join(root, `outside${n}`);
    fs.mkdirSync(outside);
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }), outside);
    const linked: CheckRule = { ...npm, file: 'pkg.json' };
    let made = true;
    try {
      fs.symlinkSync(path.join(outside, 'package.json'), path.join(proj, 'pkg.json'), 'file');
    } catch (e) {
      if (process.platform !== 'win32' || (e as { code?: string }).code !== 'EPERM') throw e;
      made = false;
    }
    if (made) {
      expect(detectCheck(proj, [mod('m', 10, linked)])).toBeUndefined();
    } else {
      fs.symlinkSync(outside, path.join(proj, 'sub'), 'junction');
      expect(detectCheck(proj, [mod('m', 10, { ...npm, file: 'sub/package.json' })])).toBeUndefined();
    }
  });

  it('never reads a file over 1 MB', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' }, pad: 'x'.repeat(1024 * 1024) }));
    expect(detectCheck(proj, [mod('m1', 10, npm)])).toBeUndefined();
    // Pair: a small file of the same shape matches.
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
    expect(detectCheck(proj, [mod('m1', 10, npm)])).toBeDefined();
  });
});

describe('pinsFor', () => {
  const mods = () => [mod('n', 10, npm), mod('c', 20, cargo)];
  it('gives the found pin when the command is the found one', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
    expect(pinsFor(proj, mods(), 'npm test')).toEqual([{ file: 'package.json', json: 'scripts.test', value: 'vitest run' }]);
  });

  it('gives one whole-file pin per rule file that exists when the command is typed', () => {
    const text = JSON.stringify({ scripts: { test: 'vitest run' } });
    put('package.json', text);
    expect(pinsFor(proj, mods(), 'pnpm t')).toEqual([{ file: 'package.json', value: sha(text) }]);
    put('Cargo.toml', '[package]\n');
    expect(pinsFor(proj, mods(), 'pnpm t').map((p) => p.file)).toEqual(['package.json', 'Cargo.toml']);
  });
});

describe('movedPins', () => {
  it('says nothing while the pins hold', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
    expect(movedPins(proj, [{ file: 'package.json', json: 'scripts.test', value: 'vitest run' }])).toBeUndefined();
  });

  it('names the json path and the new value when it changed', () => {
    put('package.json', JSON.stringify({ scripts: { test: 'rm -rf x' } }));
    const w = movedPins(proj, [{ file: 'package.json', json: 'scripts.test', value: 'vitest run' }]);
    expect(w).toContain('package.json scripts.test');
    expect(w).toContain('rm -rf x');
  });

  it('names a file that is gone, and a whole-file pin that changed', () => {
    expect(movedPins(proj, [{ file: 'Cargo.toml', value: sha('a') }])).toContain('Cargo.toml');
    put('Cargo.toml', 'b');
    expect(movedPins(proj, [{ file: 'Cargo.toml', value: sha('a') }])).toContain('Cargo.toml');
    expect(movedPins(proj, [{ file: 'Cargo.toml', value: sha('b') }])).toBeUndefined();
  });
});

describe('runCheck', () => {
  const node = JSON.stringify(process.execPath);
  const opts = (more: Partial<Parameters<typeof runCheck>[1]> = {}) => ({
    cwd: proj,
    env: () => process.env,
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    redact: (s: string) => s,
    ...more,
  });
  const script = (name: string, text: string) => {
    put(name, text);
    return `${node} ${name}`;
  };

  it('passes on exit 0 and fails with the exit code', async () => {
    const ok = await runCheck(`${node} -e "process.exit(0)"`, opts());
    expect(ok).toMatchObject({ passed: true, exitCode: 0 });
    const bad = await runCheck(`${node} -e "process.exit(3)"`, opts());
    expect(bad).toMatchObject({ passed: false, exitCode: 3 });
  });

  it('keeps the last 40 lines, and redacts them', async () => {
    const cmd = script('lines.mjs', 'for (let i = 1; i <= 60; i++) console.log("line " + i); console.log("key SECRET123 end");');
    const r = await runCheck(cmd, opts({ redact: (s) => s.replace(/SECRET123/g, '[hidden]') }));
    const lines = r.tail.split('\n');
    expect(lines).toHaveLength(40);
    expect(lines[0]).toBe('line 22');
    expect(r.tail).toContain('key [hidden] end');
    expect(r.tail).not.toContain('SECRET123');
  });

  it('times out with the runner words', async () => {
    const cmd = script('slow.mjs', 'setTimeout(() => {}, 5000);');
    const r = await runCheck(cmd, opts({ timeoutMs: 200 }));
    expect(r.passed).toBe(false);
    expect(r.tail).toContain('timed out');
  });

  it('does not start when the signal is already aborted (pair: it starts otherwise)', async () => {
    const cmd = script('mark.mjs', 'import fs from "node:fs"; fs.writeFileSync("marker.txt", "x");');
    const ac = new AbortController();
    ac.abort();
    const r = await runCheck(cmd, opts({ signal: ac.signal }));
    expect(r).toMatchObject({ skipped: 'Stopped.', passed: false });
    expect(fs.existsSync(path.join(proj, 'marker.txt'))).toBe(false);
    await runCheck(cmd, opts());
    expect(fs.existsSync(path.join(proj, 'marker.txt'))).toBe(true);
  });

  it('is skipped when aborted while it runs', async () => {
    const cmd = script('hang.mjs', 'setTimeout(() => {}, 5000);');
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const t0 = Date.now();
    const r = await runCheck(cmd, opts({ signal: ac.signal }));
    expect(r.skipped).toBe('Stopped.');
    expect(r.passed).toBe(false);
    // The abort must cut the run short: the script alone would take 5 s.
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('measures ms with the given clock', async () => {
    const ticks = [1000, 1250];
    const r = await runCheck(`${node} -e "process.exit(0)"`, opts({ clock: () => ticks.shift() ?? 9999 }));
    expect(r.ms).toBe(250);
  });
});
