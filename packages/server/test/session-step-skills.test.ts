// W31 T5: a step's `skills:` reaches the agent from a chat run (session) and from `reins run` (run-cli).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { startRunCli } from '../src/run-cli.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { findSkills } from '../src/skills.js';
import { openStore } from '../src/store.js';
import { testEngine } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ss-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const FRONT = '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n';
const skill = (home: string, name: string, body: string) => {
  const dir = path.join(home, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: A test skill\n---\n${body}\n`);
};
const STUB = (home: string): NonNullable<SessionDeps['agentTools']> => ({
  repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
  stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined, templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
  skills: (cwd) => findSkills({ home, cwd, sources: [] }), mcpLabels: () => [], blocks: () => [],
});
// Hides every SECRET-xxxx the way the real redactor hides a key.
const redactor = { redact: (s: string) => s.replace(/SECRET-\w+/g, '[key]'), has: () => false, safeLength: (s: string) => s.length } as unknown as NonNullable<SessionDeps['redactor']>;

async function chatRun(step: string, body: string) {
  const home = tmp();
  skill(home, 'csv-report', body);
  const store = openStore(':memory:');
  const t = testEngine([{ text: 'REINS: done' }]);
  const cwd = tmp();
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  store.updateSession('s1', { autoApprove: true });
  const s = openSession({ store, makeEngine: t.makeEngine, dir: tmp(), agentTools: STUB(home), redactor } as SessionDeps, row, true);
  fs.writeFileSync(path.join(cwd, 'w.reins.md'), `${FRONT}## phase one\nskills: ${step}\n> Go.\n`);
  expect(s.runFile(path.join(cwd, 'w.reins.md'))).toEqual({ ok: true });
  await s.idle();
  return { turn: t.turns.join('\n---\n'), finished: store.readLog('s1').some((r) => r.type === 'run_finished') };
}

describe('step skills in a chat run', () => {
  it('a home skill named by a phase sends its body in the turn', async () => {
    const r = await chatRun('csv-report', 'Run python report.py --sep ; and give the total.');
    expect(r.turn).toContain('Skills for this step');
    expect(r.turn).toContain('Run python report.py --sep ; and give the total.');
    expect(r.turn).not.toContain('not installed');
  });

  it('an unknown name gives the "not installed" line and the run goes on', async () => {
    const r = await chatRun('nope', 'x');
    expect(r.turn).toContain('The skill nope is not installed here.');
    expect(r.finished).toBe(true);
  });

  it('a secret in the skill text is redacted in the turn', async () => {
    const r = await chatRun('csv-report', 'Use token SECRET-abc123 for the upload.');
    expect(r.turn).toContain('Use token [key] for the upload.');
    expect(r.turn).not.toContain('SECRET-abc123');
  });
});

describe('step skills in reins run', () => {
  it('gets the same text, redacted, and "not installed" for an unknown name', async () => {
    const home = tmp();
    skill(home, 'csv-report', 'Run report.py with SECRET-zzz9.');
    const cwd = tmp();
    const file = path.join(cwd, 'w.reins.md');
    fs.writeFileSync(file, `${FRONT}## phase one\nskills: csv-report, nope\n> Go.\n`);
    const t = testEngine([{ text: 'REINS: done' }]);
    const res = await startRunCli({
      file, cwd, store: openStore(':memory:'), yes: true, input: new PassThrough(), output: new PassThrough(), redactor,
      makeEngine: (io) => t.makeEngine({ provider: 'test', ...io }), skills: () => findSkills({ home, cwd, sources: [] }),
    }).done;
    expect(res.status).toBe('done');
    const turn = t.turns.join('\n');
    expect(turn).toContain('Run report.py with [key].');
    expect(turn).toContain('The skill nope is not installed here.');
  });
});
