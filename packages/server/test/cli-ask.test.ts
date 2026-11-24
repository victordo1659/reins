// W12 H: `reins "<prompt>"` and `reins ask`, in-process through main, with the fake provider, a temp REINS_HOME and a temp folder as the cwd.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import type { CliCtx, Io } from '../src/cli-command.js';
import type { Host } from '../src/cli-host.js';
import { watch } from '../src/cli-terminal.js';
import { openStore, type LogRow } from '../src/store.js';
import { until } from './helpers.js';
import { ask, cleanupAll, fakeHome, toolResults, write } from './cli-fake.js';
import { request, tmpDir } from './http-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupAll();
});

const T = 60_000;
const TURN = {};
/** A turn whose one tool call asks the user: a shell command. */
const APPROVAL = { tools: [ask()] };

/** One `reins ...` run: `home` and `cwd` are temp; `stdin` is what the user types; `tty` says whether anyone is at the terminal. */
function reins(argv: string[], o: { home: string; cwd: string; tty?: boolean; stdin?: string; onInterrupt?: Io['onInterrupt'] }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  if (o.stdin !== undefined) stdin.write(o.stdin);
  const done = main(argv, {
    stdout, stderr, stdin, cwd: o.cwd, tty: o.tty === true, ...(o.onInterrupt ? { onInterrupt: o.onInterrupt } : {}),
    env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' },
  });
  return { done, said, stdin };
}
const lockOf = (home: string) => JSON.parse(fs.readFileSync(path.join(home, '.reins', 'serve.lock'), 'utf8')) as { port: number; token: string };

describe('reins "<prompt>"', () => {
  it('prints the reply, the cost and the folder line, and exits 0', async () => {
    const f = await fakeHome([TURN]);
    const r = reins(['say hi'], f);
    expect(await r.done).toBe(0);
    expect(r.said.out).toContain(`Reins: working in ${f.cwd}`);
    expect(r.said.out).toContain('ONE');
    expect(r.said.out).toMatch(/Cost: \$\d/);
  }, T);

  it('reins ask <one word> is a prompt, and a bare plain word prints usage and the ask hint without starting anything', async () => {
    const f = await fakeHome([TURN]);
    const asked = reins(['ask', 'status'], f);
    expect(await asked.done).toBe(0);
    expect(asked.said.out).toContain('ONE');
    const home2 = tmpDir();
    const lone = reins(['hi'], { home: home2, cwd: f.cwd });
    expect(await lone.done).toBe(1);
    expect(lone.said.err).toContain('usage:');
    expect(lone.said.err).toContain('To ask the AI, use reins ask "<words>".');
    expect(fs.existsSync(path.join(home2, '.reins', 'serve.lock'))).toBe(false);
    expect(fs.existsSync(path.join(home2, '.reins', 'reins.db'))).toBe(false);
  }, T);

  it('ask with no words prints usage and exits 1', async () => {
    const f = await fakeHome([TURN]);
    const r = reins(['ask', '--cap', '5'], f);
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('usage:');
  });

  it('a second run while the first is going is a client of the first: the first stays open for it, says so, and exits last', async () => {
    const f = await fakeHome([{ ...APPROVAL, on: 'first job' }, { ...APPROVAL, on: 'second job' }]);
    const home = f.home;
    const order: string[] = [];
    const one = reins(['first job'], f);
    void one.done.then(() => order.push('first'));
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 60_000);
    // the second job waits at a question for a person, long after the first job has ended
    const two = reins(['second job'], { home, cwd: tmpDir(), tty: true });
    void two.done.then(() => order.push('second'));
    await until(() => two.said.out.includes('[y / n'), 60_000);
    await until(() => one.said.out.includes('needs you'), 60_000);
    expect(one.said.out).toContain('Reins stays open while the app or another job uses it. Press Ctrl-C to close it.');
    expect(one.said.out).toContain('  second job: needs you');
    expect(order).toEqual([]);
    two.stdin.write('y\n');
    expect(await Promise.all([one.done, two.done])).toEqual([0, 0]);
    expect(order).toEqual(['second', 'first']);
    expect(fs.readdirSync(path.join(home, '.reins')).filter((n) => n.startsWith('serve.lock'))).toEqual([]);
  }, T);

  it('a tool question with a terminal: y approves it, n denies it', async () => {
    const f = await fakeHome([APPROVAL]);
    const yes = reins(['change upload'], { ...f, tty: true, stdin: 'y\n' });
    expect(await yes.done).toBe(0);
    expect(toolResults(f).map((t) => t.error)).toEqual([false]);
    expect(toolResults(f)[0]!.text).toContain('asked');
    expect(yes.said.out).toMatch(/\[y \/ n/);
    const g = await fakeHome([APPROVAL]);
    const no = reins(['change upload'], { ...g, tty: true, stdin: 'n\n' });
    expect(await no.done).toBe(0);
    expect(toolResults(g).map((t) => t.error)).toEqual([true]);
    expect(toolResults(g)[0]!.text).not.toContain('asked');
  }, T);

  it('with no terminal it never waits: the question is answered n, in words, well inside 5 s of the job', async () => {
    const f = await fakeHome([APPROVAL]);
    // a `y` is waiting on stdin: with no terminal it is never read
    const r = reins(['change upload'], { ...f, tty: false, stdin: 'y\n' });
    expect(await r.done).toBe(0);
    expect(r.said.out).toContain('Reins answered for you: n (no terminal to ask).');
    expect(toolResults(f)).toEqual([{ error: true, text: expect.stringContaining('No one is at the terminal to ask. Run in a terminal, or pass --yes.') }]);
  }, 10_000);

  it('an open question of an app chat in the same server is not answered by a no-terminal run', async () => {
    // the run's replies come slowly, so it is still watching when the app chat asks
    const f = await fakeHome([{ ...APPROVAL, on: 'also edit', delayMs: 100 }, { ...APPROVAL, on: 'edit it' }]);
    const home = f.home;
    let stop!: () => void;
    const serving = main(['serve'], {
      stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), cwd: f.cwd, stop: new Promise<void>((r) => { stop = r; }),
      env: f.env,
    });
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 60_000);
    const me = lockOf(home);
    const made = await request(me, 'POST', '/api/sessions', { body: { cwd: tmpDir() } });
    expect(made.status).toBe(200);
    const appChat = made.json.id as string;
    // the no-terminal run starts first; the app chat asks while it is watching, so its question is live to the run's stream
    const cli = reins(['also edit'], { home, cwd: tmpDir(), tty: false });
    await until(() => cli.said.out.includes('working in'), 60_000);
    await request(me, 'POST', `/api/sessions/${appChat}/message`, { body: { text: 'edit it' } });
    const rowsOf = async () => (await request(me, 'GET', `/api/sessions/${appChat}/log`)).json.rows as LogRow[];
    expect(await cli.done).toBe(0);
    for (let i = 0; i < 100 && !(await rowsOf()).some((r) => r.type === 'question'); i++) await new Promise((r) => setTimeout(r, 50));
    const rows = await rowsOf();
    expect(rows.filter((r) => r.type === 'question')).toHaveLength(1);
    expect(rows.filter((r) => r.type === 'answer')).toEqual([]);
    stop();
    await serving;
  }, T);

  it('--yes goes as the fence on the chat, never as auto-approve, and the words are printed once', async () => {
    const f = await fakeHome([APPROVAL]);
    const bodies: Array<{ url: string; body: unknown }> = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (init?.method === 'POST' && typeof init.body === 'string') bodies.push({ url: String(input), body: JSON.parse(init.body) });
      return real(input, init);
    });
    const r = reins(['--yes', 'change upload'], f);
    expect(await r.done).toBe(0);
    const settings = bodies.filter((b) => b.url.endsWith('/settings'));
    expect(settings.map((b) => b.body)).toEqual([{ approve: 'fence' }]);
    expect(bodies.some((b) => JSON.stringify(b.body).includes('autoApprove'))).toBe(false);
    expect(r.said.out.split('--yes: Reins says yes to reading and editing files in this folder').length).toBe(2);
    expect(r.said.out).not.toContain('Reins answered for you');
    // the fence answered the command's question, and refused it (it is not a file tool): auto-approve would have run it
    expect(toolResults(f)).toEqual([{ error: true, text: expect.stringContaining('Not allowed with --yes') }]);
  }, T);

  it('--cap is sent as capUsd, and a bad one stops before anything starts', async () => {
    const f = await fakeHome([TURN]);
    const bodies: unknown[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (init?.method === 'POST' && typeof init.body === 'string' && String(input).endsWith('/settings')) bodies.push(JSON.parse(init.body));
      return real(input, init);
    });
    const ok = reins(['--cap', '0.5', 'hello there'], f);
    expect(await ok.done).toBe(0);
    expect(bodies).toEqual([{ capUsd: 0.5 }]);
    for (const bad of ['0', 'abc', '']) {
      const home = tmpDir();
      const r = reins(['--cap', bad, 'hello there'], { home, cwd: f.cwd });
      expect(await r.done, bad).toBe(1);
      expect(r.said.err).toContain('--cap needs a dollar amount over 0, like --cap 5.');
      expect(fs.existsSync(path.join(home, '.reins', 'serve.lock'))).toBe(false);
    }
  }, T);

  it('a job that changes a file prints how to put it back, and the id is the point row\'s', async () => {
    const f = await fakeHome([{ on: 'make a file', tools: [write('a.txt', 'x')] }]);
    const home = f.home;
    const r = reins(['make a file'], f);
    expect(await r.done).toBe(0);
    const said = /Changed 1 file\. To put them back: reins undo (r_[0-9a-f]{8})/.exec(r.said.out);
    expect(said, r.said.out).not.toBeNull();
    const store = openStore(path.join(home, '.reins', 'reins.db'));
    const point = store.listSessions().flatMap((s) => store.readLog(s.id)).find((x) => x.type === 'point');
    store.close();
    expect((point!.data as { id: string }).id).toBe(said![1]);
  }, T);

  it('Ctrl-C twice while the job runs: the stop card, then the saving words, the point row is there and the code is 130', async () => {
    // the file is written first, so there is a change to save; the command is the open question the Ctrl-C finds
    const f = await fakeHome([{ tools: [write('a.txt', 'x'), ask()] }]);
    const home = f.home;
    let press!: () => void;
    const r = reins(['make a file'], { ...f, tty: true, onInterrupt: (h) => { press = h; return () => {}; } });
    await until(() => r.said.out.includes('[y / n'), 60_000);
    press();
    press();
    expect(await r.done).toBe(130);
    expect(r.said.out).toContain('Stopping the job. Press Ctrl-C again to close Reins.');
    expect(r.said.out).toContain('Stopping. Reins is saving the undo point first.');
    const store = openStore(path.join(home, '.reins', 'reins.db'));
    const types = store.listSessions().flatMap((s) => store.readLog(s.id)).map((x) => x.type);
    store.close();
    expect(types).toContain('point');
  }, T);
});

/** A Host that plays `rows` for `watch`, and records what was answered. */
function stub(rows: Array<Partial<LogRow> & { type: string }>) {
  const answers: Array<{ path: string; body: unknown }> = [];
  const host = {
    own: true, url: 'http://127.0.0.1:1',
    call: async (_m: string, p: string, body?: unknown) => { answers.push({ path: p, body }); return { status: 200, json: {} }; },
    rows: (_only: string[], onRow: (r: LogRow) => void) => {
      setTimeout(() => rows.forEach((r, i) => onRow({ sessionId: 's1', seq: i + 1, ts: 1000 + i, data: {}, ...r })), 0);
      return () => {};
    },
    release: async () => {}, close: async () => {},
  } as unknown as Host;
  return { host, answers };
}
const quiet = (tty: boolean) => {
  const said = { out: '' };
  return { said, c: { io: { tty, stdin: new PassThrough(), env: {} }, out: (s: string) => { said.out += s + '\n'; }, err: () => {} } as unknown as CliCtx };
};
const idle = { type: 'status', data: { status: 'idle' } };

describe('the terminal asker with no terminal', () => {
  it('answers each kind for the user, prints it, and leaves the question of another chat alone', async () => {
    const { host, answers } = stub([
      { type: 'question', data: { id: 'q1', kind: 'trust', prompt: 'Trust this folder? [y / n]' } },
      { type: 'question', data: { id: 'q2', kind: 'usd', prompt: 'allow $<amount> more / stop', detail: 'This chat has spent $2.10 of its $2.00 limit.' } },
      { type: 'question', data: { id: 'q3', kind: 'gate', prompt: 'approve' } },
      { type: 'question', sessionId: 'someone-else', data: { id: 'q4', kind: 'tool', prompt: 'Allow Bash' } },
      { type: 'turn_ended', data: { text: 'done', cost: 0.01 } },
      idle,
    ]);
    const { c, said } = quiet(false);
    expect((await watch(host, c, ['s1'], { since: 0 })).last).toBe('turn_ended');
    expect(answers.map((a) => a.body)).toEqual([
      { questionId: 'q1', answer: 'n' }, { questionId: 'q2', answer: 'stop' }, { questionId: 'q3', answer: 'stop' },
    ]);
    expect(answers.map((a) => a.path)).toEqual(Array(3).fill('/api/sessions/s1/answer'));
    expect(said.out).toContain('Reins answered for you: stop (no terminal to ask).');
    expect(said.out).toContain('Reins answered for you: n (no terminal to ask).');
  });

  it('a failed turn is last: turn_failed, with its words', async () => {
    const { host } = stub([{ type: 'turn_failed', data: { error: 'Stopped at this chat\'s $2.00 limit.' } }, idle]);
    const { c, said } = quiet(false);
    expect((await watch(host, c, ['s1'], { since: 0 })).last).toBe('turn_failed');
    expect(said.out).toContain('Stopped at this chat\'s $2.00 limit.');
  });
});
