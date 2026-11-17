#!/usr/bin/env node
// Smoke test of an installed copy: node scripts/packed-smoke.mjs <cliPath> <fakeClaude>
//   cliPath: the installed dist/cli.js. fakeClaude: packages/server/test/fake-claude.mjs (it finds its fixtures next to the repo).
// Runs --version, doctor --no-probe and ask "hi" with a temp REINS_HOME and a temp project folder. Prints the times
// of the ask (first line, reply, exit) and exits 1 on any failure, 2 on bad arguments. Node only, so it runs the same everywhere.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [cliPath, fakeClaude] = process.argv.slice(2);
if (!cliPath || !fakeClaude) {
  console.error('usage: node scripts/packed-smoke.mjs <cliPath> <fakeClaude>');
  process.exit(2);
}

// The fake streams the recorded fixture's own reply; a turn's `text` only sets the final result line, which the CLI does not print.
const REPLY = 'ONE';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smoke-'));
const home = path.join(tmp, 'home');
const project = path.join(tmp, 'project');
fs.mkdirSync(home);
fs.mkdirSync(project);
// One turn for the reply, one for the automatic memory extraction that follows it.
const turn = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const script = path.join(tmp, 'fake-script.json');
fs.writeFileSync(script, JSON.stringify({ delayMs: 10, turns: [turn, { ...turn, text: '[]' }] }));
const env = { ...process.env, REINS_HOME: home, REINS_CLAUDE: fakeClaude, FAKE_CLAUDE_SCRIPT: script };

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
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
