// W31 T6: `reins ask` runs the background review before it exits (one line says so), and --no-review skips it. In-process through main, with the fake provider.
import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { openStore } from '../src/store.js';
import { cleanupAll, fakeHome, write } from './cli-fake.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupAll();
});

const T = 60_000;
const LINE = 'Reviewing for skills and memory. Ctrl-C to skip.';

/** One `reins ask --yes` of a job with a tool call, with `reviewEvery` 1 so the review is due. Gives what was printed and how many model calls the fake saw. */
async function job(extra: string[], setting: Record<string, unknown> = {}) {
  const f = await fakeHome([{ tools: [write('a.txt', 'x')] }, {}, {}, {}]);
  const store = openStore(path.join(f.dir, 'reins.db'));
  try { for (const [k, v] of Object.entries({ reviewEvery: 1, ...setting })) store.putSetting(k, v); } finally { store.close(); }
  const stdout = new PassThrough();
  let out = '';
  stdout.on('data', (d) => (out += d));
  const code = await main(['ask', '--yes', ...extra, 'make a.txt'], { stdout, stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, tty: false, env: f.env });
  return { code, out, calls: f.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).length };
}

describe('reins ask and the review', () => {
  it('a due review runs before the exit and says so in one line; --no-review skips it', async () => {
    const withReview = await job([]);
    expect(withReview.code).toBe(0);
    expect(withReview.out).toContain(LINE);
    const without = await job(['--no-review']);
    expect(without.code).toBe(0);
    expect(without.out).not.toContain(LINE);
    expect(withReview.calls).toBeGreaterThan(without.calls);   // the review's own model call
  }, T);

  it('the review setting off: no line, no call', async () => {
    const off = await job([], { review: false });
    expect(off.out).not.toContain(LINE);
    expect(off.calls).toBe((await job(['--no-review'])).calls);
  }, T);

  it('W52: the first request of reins ask holds the names block and a note with the items that fit', async () => {
    const f = await fakeHome([{}]);
    const code = await main(['ask', '--yes', '--no-review', 'plan and build a feature with tests'], { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, tty: false, env: f.env });
    expect(code).toBe(0);
    const first = f.fake.requests.find((r) => r.path.endsWith('/v1/messages'))!.body as { system: unknown; messages: unknown };
    expect(JSON.stringify(first.system)).toContain('<installed>');
    expect(JSON.stringify(first.messages)).toContain('[Reins note');
  }, T);

  it('a job that is not due prints no line', async () => {
    const none = await job([], { reviewEvery: 50 });
    expect(none.out).not.toContain(LINE);
  }, T);
});
