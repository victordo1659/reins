// W49 T8: `reins ask` with a terminal: a line typed while the AI works is a steer; with no terminal nothing is read.
import { describe, it, expect, afterEach } from 'vitest';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { ask, cleanupAll, fakeHome } from './cli-fake.js';

afterEach(cleanupAll);
const T = 60_000;

function reins(argv: string[], f: Awaited<ReturnType<typeof fakeHome>>, tty: boolean) {
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  const said = { out: '' };
  stdout.on('data', (d) => (said.out += d));
  const done = main(argv, { stdout, stderr: new PassThrough(), stdin, cwd: f.cwd, tty, env: f.env });
  return { done, said, stdin };
}
const cards = (f: { home: string }) => {
  const store = openStore(path.join(f.home, '.reins', 'reins.db'));
  const rows = store.listSessions().flatMap((s) => store.readLog(s.id)).filter((x) => x.type === 'card_queued');
  store.close();
  return rows.map((r) => String((r.data as { card?: string }).card ?? ''));
};
const working = (f: { fake: { requests: unknown[] } }) => until(() => f.fake.requests.length > 0, 30_000);

describe('reins ask: steer from the terminal', () => {
  it('a line typed while the AI works is a steer', async () => {
    const f = await fakeHome([{ on: 'long job', delayMs: 1500 }, {}]);
    const r = reins(['long job'], f, true);
    await working(f);
    // The request can reach the provider before `ask` reads the terminal, and a line that waits there (or arrives in its first 100 ms) is
    // kept for a question, not sent. Type once the reader has been up for a moment, as a person would.
    await until(() => r.stdin.listenerCount('data') > 0, 30_000);
    await new Promise((ok) => setTimeout(ok, 200));
    r.stdin.write('also add tests\n');
    expect(await r.done).toBe(0);
    expect(cards(f).some((t) => t.includes('also add tests'))).toBe(true);
  }, T);

  it('with no terminal the line is never read', async () => {
    const f = await fakeHome([{ on: 'long job', delayMs: 100 }]);
    const r = reins(['long job'], f, false);
    await working(f);
    r.stdin.write('also add tests\n');
    expect(await r.done).toBe(0);
    expect(cards(f)).toEqual([]);
  }, T);

  it('a question still takes the line as its answer, not as a steer, and a steer works after it', async () => {
    const f = await fakeHome([{ tools: [ask()] }, { delayMs: 1500 }]);
    const r = reins(['change it'], f, true);
    await until(() => r.said.out.includes('[y / n'), 30_000);
    r.stdin.write('y\n');
    await until(() => f.fake.requests.length > 1, 30_000);
    r.stdin.write('now do more\n');
    expect(await r.done).toBe(0);
    const c = cards(f);
    expect(c.some((t) => t.includes('now do more'))).toBe(true);
    expect(c.some((t) => t === 'y')).toBe(false);
  }, T);
});
