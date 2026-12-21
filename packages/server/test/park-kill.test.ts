// W48 review B8: a real hard kill of `node dist/cli.js serve` mid-turn, then a start on the same home.
// The second start says "Stopped suddenly", holds one turn item, is not parked, and sends nothing by itself.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTERRUPTED } from '../src/loop/pairs.js';
import { shellToolName } from '../src/loop/tools.js';
import { setKey } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_PROVIDER, until } from './helpers.js';
import { request } from './http-helpers.js';

const DIST_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
vi.setConfig({ testTimeout: 120_000 });

interface Child { proc: ChildProcess; port: number; token: string }
const undo: Array<() => unknown> = [];
afterEach(async () => { for (const f of undo.splice(0).reverse()) { try { await f(); } catch { /* best effort */ } } });

function hardKill(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(pid), '/F', '/T'], { stdio: 'ignore' }); } catch { /* gone */ } return; }
  try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
}

async function startChild(root: string, env: NodeJS.ProcessEnv): Promise<Child> {
  const proc = spawn(process.execPath, [DIST_CLI, 'serve', '--port', '0'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  undo.push(() => hardKill(proc.pid));
  const out: string[] = [];
  proc.stderr!.on('data', (d: Buffer) => out.push(d.toString()));
  const url = await new Promise<string>((ok, bad) => {
    let buf = '';
    const timer = setTimeout(() => bad(new Error(`no address in 60 s: ${out.join('').slice(0, 300)}`)), 60_000);
    proc.stdout!.on('data', (d: Buffer) => {
      buf += d.toString();
      const m = /http:\/\/127\.0\.0\.1:(\d+)\/#token=(\S+)/.exec(buf);
      if (m) { clearTimeout(timer); ok(m[0]); }
    });
    proc.once('exit', (code) => { clearTimeout(timer); bad(new Error(`exited (${code}) before an address: ${out.join('').slice(0, 300)}`)); });
  });
  const m = /:(\d+)\/#token=(\S+)/.exec(url)!;
  return { proc, port: Number(m[1]), token: m[2]! };
}

describe('park after a hard kill (review B8)', () => {
  // Final review non-blocking 1: no build is a failure with words, not a green skip (CI builds before it tests).
  it('needs the build', () => {
    expect(fs.existsSync(DIST_CLI), `${DIST_CLI} is missing. Run npm run build first: this test kills the real built server.`).toBe(true);
  });

  it('taskkill /F mid-turn, then a start on the same home: sudden, one turn item, not parked, 5 s of quiet, and its Resume sends INTERRUPTED', async () => {
    if (!fs.existsSync(DIST_CLI)) return;   // the test above says why
    const fake = await startFakeProvider();
    undo.push(() => fake.close());
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-pk-')));
    undo.push(() => { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left */ } });
    const dir = path.join(root, '.reins');
    const proj = path.join(root, 'proj');
    fs.mkdirSync(path.join(dir, 'mods', FAKE_PROVIDER), { recursive: true });
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', FAKE_PROVIDER, 'mod.json'), JSON.stringify({
      reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
      auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] },
      defaultModel: 'fake-model', models: [{ id: 'fake-model', context: 200_000, maxOutput: 8_000, price: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 } }],
    }));
    setKey(dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
    const seed = openStore(path.join(dir, 'reins.db'));
    seed.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
    seed.putSetting('defaultProvider', FAKE_PROVIDER);
    seed.putSetting('autoApprove', true);
    seed.close();
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^REINS_/i.test(k) && !/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(k)) env[k] = v;
    env.REINS_HOME = root;
    env.REINS_NO_UPDATE_CHECK = '1';

    fake.push({ toolCalls: [{ id: 'toolu_h', name: shellToolName(process.platform), args: JSON.stringify({ command: 'node -e "setTimeout(()=>{},120000)"' }) }] });
    const c1 = await startChild(root, env);
    const made = await request(c1, 'POST', '/api/sessions', { body: { cwd: proj, engine: FAKE_PROVIDER } });
    expect(made.status).toBe(200);
    const id = made.json.id as string;
    expect((await request(c1, 'POST', `/api/sessions/${id}/message`, { body: { text: 'run the long thing' } })).status).toBe(200);
    const rowsOf = async (c: Child) => ((await request(c, 'GET', `/api/sessions/${id}/log?after=0`)).json?.rows ?? []) as Array<{ type: string; data: any }>;
    let rows: Array<{ type: string; data: any }> = [];
    const t0 = Date.now();
    while (!rows.some((r) => r.type === 'engine' && r.data?.type === 'tool_call')) {
      if (Date.now() - t0 > 30_000) throw new Error('no tool call in 30 s');
      await new Promise((r) => setTimeout(r, 100));
      rows = await rowsOf(c1);
    }
    await new Promise((r) => setTimeout(r, 300));   // the shell child is running
    const dead = new Promise<void>((ok) => { c1.proc.once('exit', () => ok()); });
    hardKill(c1.proc.pid);
    await dead;
    const sent = fake.requests.length;

    const c2 = await startChild(root, env);
    const st = (await request(c2, 'GET', '/api/park')).json;
    expect(st.how).toBe('sudden');
    expect(st.parked).toBe(false);
    const turns = st.items.filter((i: { what: string; sessionId: string }) => i.what === 'turn' && i.sessionId === id);
    expect(turns).toHaveLength(1);
    expect(turns[0].calls?.[0]).toContain('setTimeout');
    await new Promise((r) => setTimeout(r, 5000));
    expect(fake.requests.length).toBe(sent);   // nothing resumes by itself, for 5 s (review B8)
    // Resume: the request holds INTERRUPTED for the cut call, with the resume words that name it.
    fake.push({ text: 'checked', on: '[Reins resume]' });
    const res = await request(c2, 'POST', `/api/park/items/${encodeURIComponent(turns[0].key)}`, { body: { act: 'resume' } });
    expect(res.status).toBe(200);
    await until(() => fake.requests.length > sent, 20_000);
    const body = JSON.stringify(fake.requests.at(-1)!.body);
    expect(body).toContain('[Reins resume]');
    expect(body).toContain('may or may not have run');
    expect(body).toContain(INTERRUPTED);
  });
});
