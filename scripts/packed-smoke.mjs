#!/usr/bin/env node
// Smoke test of an installed copy: node scripts/packed-smoke.mjs <cliPath>
//   cliPath: the installed dist/cli.js.
// Runs --version, doctor --no-probe and ask "hi" with a temp REINS_HOME and a temp project folder. The AI is a tiny fake Messages
// server in this file: a user provider `smoke` points at it, with a key, its consent and the default set in the temp home.
// Prints the times of the ask (first line, reply, exit) and exits 1 on any failure, 2 on bad arguments. Node only, so it runs the same everywhere.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { URL } from 'node:url';

const [cliPath] = process.argv.slice(2);
if (!cliPath) {
  console.error('usage: node scripts/packed-smoke.mjs <cliPath>');
  process.exit(2);
}

const REPLY = 'ONE';
const ID = 'smoke';
const sse = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const stream = (text) => [
  sse('message_start', { message: { id: 'msg_smoke', type: 'message', role: 'assistant', model: 'smoke-model', content: [], usage: { input_tokens: 10, output_tokens: 1 } } }),
  sse('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
  sse('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }),
  sse('content_block_stop', { index: 0 }),
  sse('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }),
  sse('message_stop', {}),
].join('');
// The first call is the reply; any call after it (the automatic memory extraction) gets an empty list.
let calls = 0;
const server = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.end(stream(calls++ === 0 ? REPLY : '[]'));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smoke-'));
const home = path.join(tmp, 'home');
const dir = path.join(home, '.reins');   // the Reins home: REINS_HOME is the user's home folder
const project = path.join(tmp, 'project');
fs.mkdirSync(path.join(dir, 'mods', ID), { recursive: true });
fs.mkdirSync(project);
const price = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 };
fs.writeFileSync(path.join(dir, 'mods', ID, 'mod.json'), JSON.stringify({
  reins: 1, id: ID, kind: 'provider', version: '1', label: 'Smoke', protocol: 'anthropic-messages', baseUrl,
  auth: { style: 'header', header: 'x-api-key', keyEnv: ['SMOKE_API_KEY'] },
  defaultModel: 'smoke-model', models: [{ id: 'smoke-model', context: 200_000, maxOutput: 8_000, price }],
}));
fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ providers: { [ID]: { key: 'sk-smoke-0123456789abcdef' } } }), { mode: 0o600 });
// The user's yes to this address and the default provider, as the store keeps them (the tables are created again by the server if absent).
const db = new DatabaseSync(path.join(dir, 'reins.db'));
db.exec('create table if not exists consent (id text not null, origin text not null, ts integer not null, primary key (id, origin))');
db.exec('create table if not exists settings (key text primary key, json text not null)');
db.prepare('insert or replace into consent (id, origin, ts) values (?, ?, ?)').run(ID, new URL(baseUrl).origin, Date.now());
db.prepare('insert or replace into settings (key, json) values (?, ?)').run('defaultProvider', JSON.stringify(ID));
db.close();
// Never the login of the machine running the smoke.
const env = { ...process.env, REINS_HOME: home, CLAUDE_CONFIG_DIR: path.join(tmp, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' };

function run(args, timeoutMs = 60_000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const at = { first: -1, reply: -1 };
    let out = '';
    let err = '';
    const child = spawn(process.execPath, [cliPath, ...args], { env, cwd: project, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (b) => {
      out += b;
      if (at.first < 0) at.first = Date.now() - t0;
      if (at.reply < 0 && out.includes(REPLY)) at.reply = Date.now() - t0;
    });
    child.stderr.on('data', (b) => { err += b; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err, at, exit: Date.now() - t0 });
    });
  });
}

let failed = false;
function check(name, ok, r) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
  if (!ok) {
    failed = true;
    console.log(`  exit ${r.code}\n  stdout: ${r.out.trim().slice(0, 500)}\n  stderr: ${r.err.trim().slice(0, 500)}`);
  }
}

try {
  const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(cliPath), '..', 'package.json'), 'utf8'));
  const v = await run(['--version']);
  check(`--version is ${pkg.version}`, v.code === 0 && v.out.trim() === pkg.version, v);

  const d = await run(['doctor', '--no-probe']);
  check('doctor --no-probe', d.code === 0, d);

  const a = await run(['ask', 'hi']);
  check('ask "hi" prints the reply', a.code === 0 && a.out.includes(REPLY), a);
  console.log(`first line ${a.at.first} ms`);
  console.log(`reply ${a.at.reply} ms`);
  console.log(`exit ${a.exit} ms`);
} finally {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
