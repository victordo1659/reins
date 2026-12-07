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

/** The POST bodies `reins` sends to the host, by url. */
function spyPosts() {
  const posts: Array<{ url: string; body: any }> = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (init?.method === 'POST' && typeof init.body === 'string') posts.push({ url: String(input), body: JSON.parse(init.body) });
    return real(input, init);
  });
  return { posts, created: () => posts.find((p) => p.url.endsWith('/api/sessions'))?.body, sent: () => posts.find((p) => p.url.endsWith('/message'))?.body };
}
/** The fake provider, given one reasoning level (it has none of its own). */
function withEffort(f: { dir: string }) {
  const file = path.join(f.dir, 'mods', 'fake', 'mod.json');
  const mod = JSON.parse(fs.readFileSync(file, 'utf8'));
  mod.efforts = [{ id: 'low', label: 'Low', hint: 'Thinks less', body: { output_config: { effort: 'low' } } }];
  fs.writeFileSync(file, JSON.stringify(mod));
}

describe('reins ask --engine --model --effort --auto and --', () => {
  it('--engine, --model and --effort go to the new chat; with no --model the last one here is still asked for', async () => {
    const f = await fakeHome([TURN, TURN]);
    withEffort(f);
    const spy = spyPosts();
    const r = reins(['ask', '--engine', 'fake', '--model', 'fake-model', '--effort', 'low', 'hello there'], f);
    expect(await r.done, r.said.err).toBe(0);
    expect(spy.created()).toMatchObject({ engine: 'fake', model: 'fake-model', effort: 'low' });
    const plain = spyPosts();
    expect(await reins(['ask', 'hello again'], f).done).toBe(0);
    expect(plain.created()).toMatchObject({ sameAsLast: true });
    expect(plain.created()).not.toHaveProperty('model');
  }, T);

  it('an unknown engine, model or effort stops with words and exit 1, before any message', async () => {
    const f = await fakeHome([TURN]);
    withEffort(f);
    for (const [flag, value, words] of [
      ['--engine', 'nope', 'No provider `nope` is installed.'],
      ['--model', 'no-such-model', "Unknown model for this session's provider."],
      ['--effort', 'huge', 'Unknown reasoning level.'],
    ] as const) {
      const spy = spyPosts();
      const r = reins(['ask', flag, value, 'hello there'], f);
      expect(await r.done, flag).toBe(1);
      expect(r.said.err, flag).toContain(words);
      expect(spy.sent(), flag).toBeUndefined();
      vi.restoreAllMocks();
    }
    const bare = reins(['ask', 'hello there', '--model'], f);
    expect(await bare.done).toBe(1);
    expect(bare.said.err).toContain('--model needs a value');
  }, T);

  it('--auto makes the chat with auto-approve, warns once on stderr, and a command off the fence list runs with no question', async () => {
    const f = await fakeHome([APPROVAL]);
    const spy = spyPosts();
    const r = reins(['ask', '--auto', 'change upload'], f);
    expect(await r.done).toBe(0);
    expect(spy.created()).toMatchObject({ autoApprove: true });
    expect(r.said.err.split('--auto: every tool runs without asking, in this folder and outside it.').length).toBe(2);
    expect(r.said.out).not.toContain('[y / n');
    expect(toolResults(f)).toEqual([{ error: false, text: expect.stringContaining('asked') }]);
    // without --auto the chat is not auto-approve
    const g = await fakeHome([TURN]);
    const plain = spyPosts();
    expect(await reins(['ask', 'hello there'], g).done).toBe(0);
    expect(plain.created()).not.toHaveProperty('autoApprove');
  }, T);

  it('--auto with --yes exits 1 in words and starts nothing', async () => {
    const home = tmpDir();
    const r = reins(['ask', '--auto', '--yes', 'hello there'], { home, cwd: tmpDir() });
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('--auto and --yes cannot go together');
    expect(fs.existsSync(path.join(home, '.reins', 'serve.lock'))).toBe(false);
  }, T);

  it('-- ends the flags: what follows is the prompt, even with a leading dash or a slash', async () => {
    const f = await fakeHome([TURN, TURN, TURN]);
    for (const prompt of ['-y hello', '--yes hello', '/help']) {   // the server answers /help itself (exit 1): the point is that it is sent, not printed as the palette
      const spy = spyPosts();
      const r = reins(['ask', '--', prompt], f);
      await r.done;
      if (prompt !== '/help') expect(r.said.err, prompt).toBe('');
      expect(spy.sent(), prompt).toMatchObject({ text: prompt });
      expect(spy.created(), prompt).toMatchObject({ title: prompt });
      vi.restoreAllMocks();
    }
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

  it('a run that spent and then failed says "Cost so far"; a clean end says "Cost:"', async () => {
    const failed = quiet(false);
    await watch(stub([{ type: 'turn_ended', data: { text: '', cost: 0.0123 } }, { type: 'turn_failed', data: { error: 'boom' } }, idle]).host, failed.c, ['s1'], { since: 0 });
    expect(failed.said.out).toContain('Cost so far: $0.0123');
    const clean = quiet(false);
    await watch(stub([{ type: 'turn_ended', data: { text: 'ok', cost: 0.0123 } }, idle]).host, clean.c, ['s1'], { since: 0 });
    expect(clean.said.out).toContain('Cost: $0.0123');
    expect(clean.said.out).not.toContain('so far');
  });

  it('an end by abort (Ctrl-C, or ask failing with an error) prints the cost so far', async () => {
    const stop = new AbortController();
    const { c, said } = quiet(false);
    const { host } = stub([{ type: 'turn_ended', data: { text: '', cost: 0.5 } }]);
    const watching = watch(host, c, ['s1'], { since: 0, signal: stop.signal });
    await new Promise((r) => setTimeout(r, 20));
    stop.abort();
    expect((await watching).last).toBe('stopped');
    expect(said.out).toContain('Cost so far: $0.5000');
  });
});
