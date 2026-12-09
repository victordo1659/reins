// W34 G1: `reins ask --goal` (spec D5): the goal is set with send false before the prompt, so one turn runs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { openStore } from '../src/store.js';
import { cleanupAll, fakeHome } from './cli-fake.js';

afterEach(async () => { vi.restoreAllMocks(); await cleanupAll(); });
const T = 60_000;
const DONE = { text: '{"verdict": "done", "missing": ""}' };

async function run(argv: string[]) {
  // turn 1 answers the prompt; if a second chat call is made it is the judge, which says done
  const f = await fakeHome([{ text: 'ONE' }, DONE, DONE]);
  const stdout = new PassThrough();
  const out: string[] = [];
  stdout.on('data', (d) => out.push(String(d)));
  const code = await main(argv, { stdout, stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, tty: false, env: f.env });
  const store = openStore(path.join(f.home, '.reins', 'reins.db'));
  const rows = store.listSessions().flatMap((s) => store.readLog(s.id));
  store.close();
  return { code, rows, out: out.join('') };
}
const kinds = (rows: Array<{ type: string }>) => rows.map((r) => r.type).filter((t) => t === 'goal' || t === 'message');

describe('reins ask --goal', () => {
  it('posts the goal with send false before the message: one message, one turn', async () => {
    const r = await run(['ask', '--goal', 'tests pass', 'fix the bug']);
    expect(r.code).toBe(0);
    expect(kinds(r.rows)).toEqual(['goal', 'message']);
    expect(r.rows.find((x) => x.type === 'goal')!.data).toEqual({ text: 'tests pass' });
    expect((r.rows.find((x) => x.type === 'message')!.data as { text: string }).text).toBe('fix the bug');
    expect(r.rows.filter((x) => x.type === 'turn_ended')).toHaveLength(1);
  }, T);

  it('--goal with no value (last) makes the prompt the goal', async () => {
    const r = await run(['ask', 'fix the bug', '--goal']);
    expect(r.code).toBe(0);
    expect(r.rows.find((x) => x.type === 'goal')!.data).toEqual({ text: 'fix the bug' });
    expect(kinds(r.rows)).toEqual(['goal', 'message']);
    expect(r.rows.filter((x) => x.type === 'turn_ended')).toHaveLength(1);
  }, T);

  it('--goal "<text>" alone is both the goal and the prompt', async () => {
    const r = await run(['ask', '--goal', 'fix the bug']);
    expect(r.code).toBe(0);
    expect(kinds(r.rows)).toEqual(['goal', 'message']);
    expect((r.rows.find((x) => x.type === 'message')!.data as { text: string }).text).toBe('fix the bug');
  }, T);

  it('without --goal no goal row is made', async () => {
    const r = await run(['ask', 'fix the bug']);
    expect(kinds(r.rows)).toEqual(['message']);
  }, T);
});
