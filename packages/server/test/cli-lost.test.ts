// The running Reins dies while a terminal command uses it: plain words and an error, never a silent end or a wait for ever.
// The "server" is a small child process this test starts and kills by its own pid.
import { describe, it, expect, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { takeLock } from '../src/lock.js';
import { until } from './helpers.js';
import { cleanup, tmpDir } from './http-helpers.js';

const children: ChildProcess[] = [];
afterEach(async () => {
  for (const c of children.splice(0)) c.kill('SIGKILL');
  await cleanup();
});

/** Answers every request like a server with one chat, streams one line of its reply, and says "working" once the prompt came and the stream is open. */
const SERVER = `
const http = require('node:http');
let open = false, sent = false;
const tell = () => { if (open && sent) console.log('working'); };
http.createServer((req, res) => {
  if (req.url.startsWith('/api/stream')) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ seq: 1, sessionId: 's1', ts: Date.now() + 1000, type: 'say', data: { text: 'half an answer' } }) + '\\n\\n');
    open = true; tell(); return;
  }
  req.resume().on('end', () => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 's1', sessions: [] }));
    if (req.url.endsWith('/message')) { sent = true; tell(); }
  });
}).listen(0, '127.0.0.1', function () { console.log('port ' + this.address().port); });`;

describe('the running Reins dies in the middle of a job', () => {
  it('reins "<prompt>" fails with plain words', async () => {
    const home = tmpDir();
    const child = spawn(process.execPath, ['-e', SERVER], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    children.push(child);
    let said = '';
    child.stdout!.on('data', (d) => { said += d; });
    await until(() => /port \d+\n/.test(said), 15_000);
    fs.mkdirSync(path.join(home, '.reins'), { recursive: true });
    expect(takeLock(path.join(home, '.reins', 'serve.lock'), { pid: child.pid!, port: Number(/port (\d+)/.exec(said)![1]), token: 't'.repeat(64) })).toEqual({ ok: true });

    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let out = '';
    let ended = '';
    stdout.on('data', (d) => { out += d; });
    stderr.on('data', (d) => { out += d; });
    const end = main(['fix the test'], { stdout, stderr, stdin: new PassThrough(), cwd: tmpDir(), tty: false, onInterrupt: () => () => undefined, env: { ...process.env, REINS_HOME: home } })
      .then((code) => `exit ${code}`, (e: Error) => e.message);
    void end.then((what) => { ended = what; });
    await until(() => ended !== '' || (said.includes('working') && out.includes('half an answer')), 60_000)
      .catch(() => { throw new Error(`the job never got going. The server said: ${said} The command said: ${out}`); });
    expect(ended, out).toBe('');   // it must still be at work when the server dies
    child.kill('SIGKILL');
    const what = await Promise.race([end, new Promise<string>((r) => setTimeout(() => r('still waiting after 10 s'), 10_000))]);
    expect(what).toContain('Reins stopped answering');
  }, 120_000);
});
