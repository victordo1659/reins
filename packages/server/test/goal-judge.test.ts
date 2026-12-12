// W34 G1: the judge's parts in `goal.ts` (spec D5): the verdict reader, the cuts, the stall rule and the work print.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { factsOf, fingerprint, judgeGoal, oneLine, stalled, type GoalPack } from '../src/goal.js';

const PACK: GoalPack = { judge: 'JUDGE', user: 'G=[{goal}] R=[{reply}] C=[{calls}]', continue: 'c' };
const judge = (answer: string, o: { reply?: string; calls?: string[] } = {}) => {
  const asked: string[] = [];
  return { asked, run: () => judgeGoal({ goal: 'ship it', reply: o.reply ?? 'ok', calls: o.calls ?? [], pack: PACK, ask: async (p) => { asked.push(p); return answer; } }) };
};

describe('judgeGoal', () => {
  it.each(['done', 'continue', 'blocked'])('reads the %s verdict', async (v) => {
    expect(await judge(`{"verdict": "${v}", "missing": "m"}`).run()).toEqual({ verdict: v, missing: 'm' });
  });

  it('takes any case, text around the JSON, and a fence', async () => {
    expect(await judge('Sure.\n{"verdict": "DONE", "missing": ""}\nThanks').run()).toEqual({ verdict: 'done', missing: '' });
    expect(await judge('```json\n{"verdict": "Continue", "missing": "tests"}\n```').run()).toEqual({ verdict: 'continue', missing: 'tests' });
  });

  it('reads the legacy {"done": bool} shape', async () => {
    expect(await judge('{"done": true}').run()).toEqual({ verdict: 'done', missing: '' });
    expect(await judge('{"done": false, "reason": "r"}').run()).toEqual({ verdict: 'continue', missing: 'r' });
  });

  it.each(['', 'no idea', '{"verdict": "maybe"}', '{"nothing": 1}', '[1]', '{bad json}'])('garbage %j is a failure', async (a) => {
    expect(await judge(a).run()).toHaveProperty('failed');
  });

  it('fills the pack once, cuts the reply to its last 4,000 chars, and lists the calls', async () => {
    const j = judge('{"verdict": "done"}', { reply: 'HEAD' + 'x'.repeat(4000), calls: ['Write: a', 'Bash: b'] });
    await j.run();
    const p = j.asked[0]!;
    expect(p.startsWith('JUDGE\n\n')).toBe(true);
    expect(p).toContain('R=[' + 'x'.repeat(4000) + ']');
    expect(p).not.toContain('HEAD');
    expect(p).toContain('C=[Write: a\nBash: b]');
    expect(p).toContain('G=[ship it]');
  });
});

describe('factsOf (F3)', () => {
  it('keeps notes, hook reasons and refusals, trimmed; drops goal notes and other rows', () => {
    const f = factsOf([
      { type: 'note', data: { text: 'Goal paused: x' } }, { type: 'note', data: { text: 'Background b1 ended.' } },
      { type: 'engine', data: { type: 'hook', event: 'keep-guard', decision: 'changed', reason: 'gone\nmore' } },
      { type: 'engine', data: { type: 'refusal', reason: 'no' } }, { type: 'engine', data: { type: 'text', text: 'hi' } }, { type: 'message', data: { text: 'hey' } },
    ]);
    expect(f).toEqual(['Background b1 ended.', 'keep-guard changed: gone', 'refusal: no']);
  });
  it('a pack without {facts} still gets them, after its text', async () => {
    const asked: string[] = [];
    await judgeGoal({ goal: 'g', reply: 'it is here', calls: [], facts: ['keep-guard changed: gone'], pack: PACK, ask: async (p) => { asked.push(p); return '{"verdict":"done"}'; } });
    expect(asked[0]).toContain('keep-guard changed: gone');
  });
});

describe('oneLine', () => {
  it('cuts 2,000 chars over 5 lines to the first line, at most 300', () => {
    const s = oneLine(['a'.repeat(400), 'b'.repeat(400), 'c', 'd', 'e'].join('\n'));
    expect(s).toBe('a'.repeat(300));
  });
  it('drops control characters', () => expect(oneLine('a\u0007b\u001bc')).toBe('a b c'));
});

describe('stalled', () => {
  it('is true at 3 equal prints, false when one moved, false with too few, off at 0', () => {
    expect(stalled(['a', 'a', 'a'], 3)).toBe(true);
    expect(stalled(['x', 'a', 'a', 'a'], 3)).toBe(true);
    expect(stalled(['a', 'b', 'a'], 3)).toBe(false);
    expect(stalled(['a', 'a', 'b'], 3)).toBe(false);
    expect(stalled(['a', 'a'], 3)).toBe(false);
    expect(stalled(['a', 'a', 'a'], 0)).toBe(false);
  });
});

describe('fingerprint', () => {
  const tmps: string[] = [];
  const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fp-'))); tmps.push(d); return d; };
  afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });
  const repo = () => {
    const d = tmp();
    git(d, 'init', '-q');
    fs.writeFileSync(path.join(d, 'a.txt'), 'one');
    git(d, 'add', '-A');
    git(d, 'commit', '-qm', 'first');
    return d;
  };
  const fp = (d: string) => fingerprint(d, { writes: 0 });

  it('outside git it counts the Write and Edit calls', async () => {
    const d = tmp();
    expect(await fingerprint(d, { writes: 2 })).toBe('writes:2');
    expect(await fingerprint(d, { writes: 3 })).toBe('writes:3');
  });

  it('in git: same when nothing changed, different after an edit', async () => {
    const d = repo();
    const a = await fp(d);
    expect(await fp(d)).toBe(a);
    fs.writeFileSync(path.join(d, 'a.txt'), 'two');
    const b = await fp(d);
    expect(b).not.toBe(a);
    fs.writeFileSync(path.join(d, 'new.txt'), 'n');   // an untracked file counts too
    expect(await fp(d)).not.toBe(b);
  });

  it('a commit with a clean tree before and after still moves the print (HEAD)', async () => {
    const d = repo();
    fs.writeFileSync(path.join(d, 'a.txt'), 'two');
    git(d, 'add', '-A');
    git(d, 'commit', '-qm', 'second');
    const a = await fp(d);
    fs.writeFileSync(path.join(d, 'a.txt'), 'three');
    git(d, 'add', '-A');
    git(d, 'commit', '-qm', 'third');
    expect(await fp(d)).not.toBe(a);
  });

  it('a git that fails (no commit yet) counts the writes like outside git, so a stall can still fire', async () => {
    const d = tmp();
    git(d, 'init', '-q');   // no commit: rev-parse HEAD fails
    const a = await fingerprint(d, { writes: 2 });
    expect(a).toBe('writes:2');
    expect(stalled([a, await fingerprint(d, { writes: 2 }), await fingerprint(d, { writes: 2 })], 3)).toBe(true);
  });
});
