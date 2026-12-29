// W66: a reply's `REINS:` status is its last status line, however it is cased or marked up; a line that only mentions one is no status.
import { describe, it, expect } from 'vitest';
import { parseWorkflow } from '../src/format/parse.js';
import { Run } from '../src/run.js';
import { harness } from './m1-harness.js';

const start = async (body: string, texts: string[]) => {
  const r = parseWorkflow(`---\nreins: 1\nname: t\nbudget: { turns: 40, minutes: 60 }\nalways: []\n---\n\n${body}\n`);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const h = harness('W', texts.map((text) => ({ text })));
  const run = new Run({ workflow: r.workflow!, engine: h.engine, now: h.now, judge: h.judge, commandRunner: h.commandRunner });
  for (let k = 0; k < 80 && run.status === 'running'; k++) await run.step();
  return run;
};
const check = async (text: string) => {
  const run = await start('## phase plan\n> plan it\n\n## verify\nagainst: plan\non-fail: plan (max 1)\n\n## phase after\n> after',
    ['plan\nREINS: done', text, 'x\nREINS: done', 'REINS: pass', 'y\nREINS: done']);
  return run.getEvents().filter((e) => e.type === 'verify_result').map((e) => (e.data as { pass: boolean }).pass)[0];
};

describe('the status line of a check', () => {
  it.each([
    'REINS: FAIL: the tests are missing', 'REINS: Fail: the tests are missing', 'REINS:fail: the tests are missing',
    'REINS: **fail**: the tests are missing', '**REINS:** fail: the tests are missing', '`REINS: fail`', '  reins : failed  ',
    'REINS: fail: no retry\n\nI can add it.', 'Two tests are missing. REINS: fail: the tests',
    // No clear status line: a fail named anywhere still counts, never a silent pass.
    'Verdict: REINS: fail: tests missing', '❌ REINS: fail: x', '1. REINS: fail', 'Tests are missing. REINS: fail: x\nI can add them.',
    'Answer `REINS: fail` when something is missing. Nothing is missing.',
    // The last line is a status already: a later mention of one must not cut it off.
    'REINS: fail: the build broke. REINS: done was written anyway.',
    // The template copied, and a symbol before the word.
    'REINS: pass | fail: tests missing', '**REINS: pass | fail: tests missing**', 'REINS: ❌ fail: x', 'REINS: ⚠️ **fail**: x', 'Verdict: REINS: ❌ fail: x',
  ])('%s is a fail', async (line) => { expect(await check(`Tests are missing.\n${line}`)).toBe(false); });

  it.each([
    'The step says to answer `REINS: fail` when something is missing. Nothing is missing.\nREINS: pass',
    'REINS: fail: old\nFixed now.\n**REINS: PASS**',
    'all good',
  ])('%s is a pass', async (text) => { expect(await check(text)).toBe(true); });
});

describe('a blocked line', () => {
  it('only mentioned in a phase that ends in done does not pause', async () => {
    const run = await start('## phase one\n> first\n\n## phase two\n> second', ['No need for `REINS: blocked: reason` here, all is written.\nREINS: done', 'two\nREINS: done']);
    expect(run.status).toBe('done');
  });
  it.each([['Status: REINS: blocked: need a key', 'need a key'], ['**REINS:** Blocked: need a key', 'need a key'], ['**REINS: blocked: need a key**', 'need a key'], ['REINS: blocked: cannot find `x`', 'cannot find `x`'], ['REINS: blocked', 'blocked']])('%s pauses', async (line, reason) => {
    const run = await start('## phase one\n> first', [`stuck\n${line}`]);
    expect(run.pauseReason).toMatchObject({ type: 'agent-blocked', reason });
  });
});
