// S3 T6: the bundled vitest runner mod. Fixture text is literals of the shapes the runner prints.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import activate from '../src/mods/vitest/index.js';
import { startMods } from '../src/engines.js';
import type { Runner } from '../src/mods/types.js';

let got: Runner | undefined;
activate({ registerRunner: (r: Runner) => { got = r; return () => {}; } });
const r = got as Runner;

const L = (...lines: string[]) => lines.join('\n');
const summary = (n: number) => `      Test Files  ${n} failed | 3 passed (${n + 3})`;

describe('vitest runner: failed', () => {
  it('two FAIL lines of one file and one of another, sum 2: two files in order', () => {
    const out = L(' FAIL  a.test.ts > red one', ' FAIL  a.test.ts > red two', ' FAIL  b.test.ts > red', summary(2));
    expect(r.failed(out)).toEqual(['a.test.ts', 'b.test.ts']);
  });

  it('the same file in two projects counts once per project and is listed once', () => {
    const out = L(' FAIL  |core| a.test.ts > red', ' FAIL  |core-copy| a.test.ts > red', summary(2));
    expect(r.failed(out)).toEqual(['a.test.ts']);
  });

  // Copied from a real piped run (S3 probe P2, P4): the project is a bare word, not |name|.
  it('piped output: the project as a bare word, one project and two', () => {
    expect(r.failed(L(' FAIL   server  packages/server/test/zz-probe.test.ts > probe red', ' Test Files  1 failed (1)'))).toEqual(['packages/server/test/zz-probe.test.ts']);
    const two = L(' FAIL   core  packages/core/test/zz-probe.test.ts > probe red core', ' FAIL   core-copy  packages/core/test/zz-probe.test.ts > probe red core', ' Test Files  2 failed (2)');
    expect(r.failed(two)).toEqual(['packages/core/test/zz-probe.test.ts']);
    expect(r.tests!(two, 'packages/core/test/zz-probe.test.ts')).toEqual(['probe red core', 'probe red core']);
  });

  it('piped output: a file that does not load is cannot tell, alone or beside a red test', () => {
    const load = ' FAIL   server  packages/server/test/zz-syntax.test.ts [ packages/server/test/zz-syntax.test.ts ]';
    expect(r.failed(L(load, ' Test Files  1 failed (1)'))).toEqual([]);
    expect(r.failed(L(load, ' FAIL   server  packages/server/test/zz-probe.test.ts > probe red', ' Test Files  2 failed (2)'))).toEqual([]);
  });

  it('colour codes around the line change nothing', () => {
    const out = L('\x1b[31m FAIL \x1b[39m a.test.ts > red', '\x1b[1m' + summary(1) + '\x1b[22m');
    expect(r.failed(out)).toEqual(['a.test.ts']);
  });

  it('a sum above or below the pair count is cannot tell', () => {
    expect(r.failed(L(' FAIL  a.test.ts > red', summary(2)))).toEqual([]);
    expect(r.failed(L(' FAIL  a.test.ts > red', ' FAIL  b.test.ts > red', summary(1)))).toEqual([]);
  });

  it('no summary line at all, or no FAIL line, is cannot tell', () => {
    expect(r.failed(' FAIL  a.test.ts > red')).toEqual([]);
    expect(r.failed(summary(1))).toEqual([]);
    expect(r.failed('')).toEqual([]);
  });

  it('an Errors line beside a matching count is cannot tell', () => {
    expect(r.failed(L(' FAIL  a.test.ts > red', summary(1), '     Errors  1 error'))).toEqual([]);
  });

  it('a load failure and a file with no test run are cannot tell', () => {
    expect(r.failed(L(' FAIL  x [ x ]', summary(1)))).toEqual([]);
    expect(r.failed(L(' FAILED  x (no test ran)', ' 1 failed, 0 crashed'))).toEqual([]);
  });

  it('FAILED lines with a matching failed count and no crash give the files', () => {
    expect(r.failed(L(' FAILED  x', 'Tests: 1 failed, 0 crashed'))).toEqual(['x']);
  });

  it('crashes, a missing wrapper summary, CRASHED and "are not run" are cannot tell', () => {
    expect(r.failed(L(' FAILED  x', '1 failed, 1 crashed'))).toEqual([]);
    expect(r.failed(' FAILED  x')).toEqual([]);
    expect(r.failed(L(' FAILED  x', ' CRASHED  y', '1 failed, 0 crashed'))).toEqual([]);
    expect(r.failed(L(' FAILED  x', 'some tests are not run', '1 failed, 0 crashed'))).toEqual([]);
  });
});

describe('vitest runner: the rest', () => {
  it('tests gives the names after the > of that file only', () => {
    const out = L(' FAIL  a.test.ts > red one', ' FAIL  b.test.ts > box > in a box', ' FAIL  |core| b.test.ts > other');
    expect(r.tests!(out, 'a.test.ts')).toEqual(['red one']);
    expect(r.tests!(out, 'b.test.ts')).toEqual(['box > in a box', 'other']);
  });

  it('jobs marks the heavy files and leaves the rest ungrouped', () => {
    expect(r.jobs(['a.browser.test.ts', 'b.test.ts'])).toEqual([{ file: 'a.browser.test.ts', group: 'heavy' }, { file: 'b.test.ts' }]);
    expect(r.suggests).toEqual({ heavy: 1 });
  });

  it('one runs the file alone and refuses a run with no test', () => {
    const cmd = r.one('a/b.test.ts');
    expect(cmd).toContain('--no-passWithNoTests');
    expect(cmd).toContain('a/b.test.ts');
  });
});

describe('vitest runner: bundled', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

  it('startMods loads it as a runner with no pack and no problems', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-vit-'));
    dirs.push(dir);
    const mods = await startMods({ dir, env: {} });
    try {
      const m = mods.mods.find((x) => x.id === 'vitest');
      expect(m).toMatchObject({ kind: 'runner', source: 'bundled', problems: [] });
      expect(m!.pack).toBeUndefined();
      expect(mods.registry.has('runner-impl', 'vitest')).toBe(true);
    } finally { mods.dispose(); }
  });
});
