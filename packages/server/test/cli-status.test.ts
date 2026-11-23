// W12 U: `reins status`, in-process through main. It never starts a server and never opens the store.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { agentState } from '../src/agent-state.js';
import { main } from '../src/cli.js';
import type { LogRow } from '../src/store.js';
import { until } from './helpers.js';
import { ask, cleanupAll, fakeHome } from './cli-fake.js';
import { request, tmpDir } from './http-helpers.js';

afterEach(cleanupAll);

const T = 60_000;
const APPROVAL = { tools: [ask()] };

function reins(argv: string[], o: { home: string; cwd: string; stop?: Promise<void> }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said };
}
const lockOf = (home: string) => JSON.parse(fs.readFileSync(path.join(home, '.reins', 'serve.lock'), 'utf8')) as { port: number; token: string };

describe('reins status', () => {
  it('with no server it says so, exits 0, and creates no database', async () => {
    const home = tmpDir();
    const r = reins(['status'], { home, cwd: tmpDir() });
    expect(await r.done).toBe(0);
    expect(r.said.out).toBe('Reins is not running, so nothing is running.\n');
    expect(fs.existsSync(path.join(home, '.reins', 'reins.db'))).toBe(false);
    expect(fs.existsSync(path.join(home, '.reins', 'serve.lock'))).toBe(false);
  }, T);

  it('a chat waiting on a tool question shows needs you with its plain words', async () => {
    const f = await fakeHome([APPROVAL]);
    const home = f.home;
    let stop!: () => void;
    const serving = reins(['serve'], { home, cwd: f.cwd, stop: new Promise<void>((r) => { stop = r; }) });
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')));
    const me = lockOf(home);
    const asking = (await request(me, 'POST', '/api/sessions', { body: { cwd: f.cwd, title: 'fix upload' } })).json.id as string;
    await request(me, 'POST', `/api/sessions/${asking}/message`, { body: { text: 'edit it' } });
    const rowsOf = async () => (await request(me, 'GET', `/api/sessions/${asking}/log`)).json.rows as LogRow[];
    for (let i = 0; i < 200 && !(await rowsOf()).some((r) => r.type === 'question'); i++) await new Promise((r) => setTimeout(r, 50));
    const q = (await rowsOf()).find((r) => r.type === 'question')!.data as { plain?: string; prompt: string };
    expect(q).toBeDefined();
    const st = reins(['status'], { home, cwd: tmpDir() });
    expect(await st.done).toBe(0);
    const line = st.said.out.split('\n').find((l) => l.startsWith('needs you'))!;
    expect(line, st.said.out).toContain(`${path.basename(f.cwd)}  fix upload: ${(q.plain ?? q.prompt).split('\n')[0]}`);
    expect(st.said.out).toContain('Open the app to answer: reins');
    stop();
    await serving.done;
  }, T);

  it('a chat in the middle of a turn shows running', async () => {
    // the reply's first byte is slow, so the chat is in the middle of its turn
    const f = await fakeHome([{ hangMs: 30_000 }]);
    const home = f.home;
    let stop!: () => void;
    const serving = reins(['serve'], { home, cwd: f.cwd, stop: new Promise<void>((r) => { stop = r; }) });
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')));
    const me = lockOf(home);
    const id = (await request(me, 'POST', '/api/sessions', { body: { cwd: f.cwd, title: 'slow one' } })).json.id as string;
    await request(me, 'POST', `/api/sessions/${id}/message`, { body: { text: 'go' } });
    const st = reins(['status'], { home, cwd: tmpDir() });
    expect(await st.done).toBe(0);
    expect(st.said.out).toContain(`running    ${path.basename(f.cwd)}  slow one`);
    stop();
    await serving.done;
  }, T);
  it('with nothing running on a server it says so', async () => {
    const home = tmpDir();
    let stop!: () => void;
    const serving = reins(['serve'], { home, cwd: tmpDir(), stop: new Promise<void>((r) => { stop = r; }) });
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')));
    const st = reins(['status'], { home, cwd: tmpDir() });
    expect(await st.done).toBe(0);
    expect(st.said.out).toContain('Nothing is running.');
    stop();
    await serving.done;
  }, T);
});

describe('agentState', () => {
  it('an open question needs you even when the status says idle; waiting needs you; running runs; the rest is over', () => {
    expect(agentState('idle', 1)).toBe('need');
    expect(agentState('waiting', 0)).toBe('need');
    expect(agentState('running', 0)).toBe('running');
    expect(agentState('idle', 0)).toBe('over');
  });
});
