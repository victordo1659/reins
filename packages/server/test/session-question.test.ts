// S3 T10a: `Session.question()`, a question from outside a turn (the parallel run's redirect card), and the two seams it needs: Stop on an idle gate, and Clean.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Question } from '../src/drive.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { until } from './helpers.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-qst-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function setup(script: TestTurn[] = [], o: { approve?: 'fence'; autoApprove?: boolean } = {}) {
  const store = openStore(':memory:');
  const t = testEngine(script);
  const dir = tmp();
  const cwd = tmp();
  const parallel: NonNullable<SessionDeps['parallel']> = { fenced: () => true, capWords: () => undefined, approve: () => o.approve };
  const deps = { store, makeEngine: t.makeEngine, folderTrust: t.folderTrust, dir, parallel };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  if (o.autoApprove) store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, row, true);
  const log = () => store.readLog('s1');
  const data = (type: string) => log().filter((r) => r.type === type).map((r) => r.data as any);
  const open = () => {
    const l = log();
    return l.filter((r) => r.type === 'question').map((r) => r.data as Question)
      .filter((q) => !l.some((x) => (x.type === 'answer' || x.type === 'question_closed') && (x.data as any).questionId === q.id));
  };
  const card = { kind: 'gate' as const, prompt: 'New direction', detail: 'try again', title: 'Planner' };
  return { s, log, data, open, card };
}

describe('Session.question', () => {
  it('logs a gate question, waits, and goes back to idle after the answer', async () => {
    const x = setup();
    const p = x.s.question(x.card);
    expect(x.data('question')).toEqual([expect.objectContaining({ kind: 'gate', prompt: 'New direction' })]);
    expect(x.s.status()).toBe('waiting');
    x.s.answer(x.open()[0]!.id, 'approve');
    expect(await p).toBe('approve');
    expect(x.s.status()).toBe('idle');
    expect(x.data('status').map((d) => d.status)).toEqual(['waiting', 'idle']);
  });

  it.each([
    ['auto-approve', { autoApprove: true }],
    ['a fence', { approve: 'fence' as const }],
  ])('stays open under %s: a gate is never answered', async (_n, o) => {
    const x = setup([], o);
    void x.s.question(x.card);
    expect(x.open()).toHaveLength(1);
    expect(x.data('answer')).toEqual([]);
    expect(x.s.status()).toBe('waiting');
  });

  it('settles stop when Stop reaches an idle gate, and an idle session with no question still gets 409', async () => {
    const x = setup();
    const none = x.s.card('', 'stop');
    expect(none).toMatchObject({ ok: false, code: 409 });
    const p = x.s.question(x.card);
    expect(x.s.card('', 'stop')).toEqual({ ok: true });
    expect(await p).toBe('stop');
    expect(x.s.status()).toBe('idle');
  });

  it('is closed with null when an idle session is closed', async () => {
    const x = setup();
    const p = x.s.question(x.card);
    await x.s.close();
    expect(await p).toBeNull();
    expect(x.data('question_closed')).toEqual([expect.objectContaining({ why: 'the session was closed' })]);
  });

  it('is closed with null at the end of the work when the owner chats during the card', async () => {
    const x = setup([{ text: 'hi' }]);
    const p = x.s.question(x.card);
    x.s.message('hello');
    await x.s.idle();
    await until(() => x.s.status() === 'idle');
    expect(await p).toBeNull();
    expect(x.data('question_closed')).toEqual([expect.objectContaining({ why: 'the work ended' })]);
  });
});
