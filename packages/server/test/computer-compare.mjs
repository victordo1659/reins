// The old computer tool against the cua-driver mod (docs/plan/w54-plan.md section 7). Run by hand, after `npm run build`, never by the tests with --go:
// it opens real windows, moves the real computer and costs money.
//   node packages/server/test/computer-compare.mjs --old-home <dir> --new-home <dir> --engine <id> --model <id> --cap <usd> [--effort <level>] [--go]
// Each home is a REINS_HOME with its own login or key. Only the new one has the mod: REINS_HOME=<new-home> reins mods add cua-driver
import { spawn as realSpawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const FORM = fileURLToPath(new URL('./fixtures/compare-form.ps1', import.meta.url));
const DRIVER = path.join('.reins', 'tools', 'cua-driver-0.76.3', 'cua-driver.exe'); // download.ts
const RUNS = 3;
const RUN_MS = 10 * 60_000;
const OPEN_MS = 30_000;
const IN = 'Use the computer tool on the open window titled "Reins compare form".';

/** Success is read from the form's state file, never from the agent's words. */
export const TASKS = [
  { id: 'add', prompt: `${IN} Press the "Add" button once.`, ok: (s) => s.added === 1 },
  { id: 'fill', prompt: `${IN} Fill in Name "Mai Tran", City "Da Nang" and Note "call on Friday", then press "Save".`, ok: (s) => s.saved?.name === 'Mai Tran' && s.saved.city === 'Da Nang' && s.saved.note === 'call on Friday' },
  { id: 'dialog', prompt: `${IN} Press "New folder", type the name "reports" in the dialog that opens, and press OK.`, ok: (s) => s.folder === 'reports' },
  { id: 'row', prompt: `${IN} Select "Row 150" in the list.`, ok: (s) => s.row === 'Row 150' },
  { id: 'mark', prompt: `${IN} Click the small red square on the drawing area. It is 10 by 10 pixels.`, ok: (s) => s.mark === true },
];

/** A conversation file of one chat: the `computer` calls (direct or through reins_call) and the tokens of every reply. */
export function readLog(text) {
  const sum = { calls: 0, input: 0, output: 0 };
  for (const line of text.split('\n')) {
    let v;
    try { v = JSON.parse(line); } catch { continue; }
    const u = v?.t === 'usage' ? v : v?.usage;
    if (u) {
      sum.input += (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
      sum.output += u.output ?? 0;
    }
    if (v?.role !== 'assistant') continue;
    for (const b of v.blocks ?? []) {
      if (b.type === 'tool_call' && (b.name === 'computer' || (b.name === 'reins_call' && /(^|:)computer$/.test(b.args?.id ?? '')))) sum.calls++;
    }
  }
  return sum;
}

/** One line of the table: successes of the runs, and the averages of the rest. */
export function toRow(task, side, runs) {
  const avg = (k) => Math.round((runs.reduce((n, r) => n + r[k], 0) / runs.length) * 10) / 10;
  return { task, side, success: `${runs.filter((r) => r.ok).length}/${runs.length}`, calls: avg('calls'), input: avg('input'), output: avg('output'), seconds: avg('seconds') };
}

function table(rows) {
  const cols = Object.keys(rows[0]);
  const width = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length)));
  const line = (cells) => cells.map((v, i) => String(v).padEnd(width[i])).join('  ').trimEnd();
  return [line(cols), ...rows.map((r) => line(cols.map((c) => r[c])))].join('\n');
}

const real = (p) => {
  let out = path.resolve(p);
  try { out = fs.realpathSync.native(out); } catch { /* not there yet */ }
  return process.platform === 'win32' ? out.toLowerCase() : out;
};
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };
function serverRuns(home) {
  const pid = readJson(path.join(home, '.reins', 'serve.lock'))?.pid;
  if (typeof pid !== 'number') return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
const modOn = (home) => readJson(path.join(home, '.reins', 'disabled-mods.json'))?.includes('+cua-driver') === true;
const logs = (home) => {
  const dir = path.join(home, '.reins', 'conversations');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f)) : [];
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** One task, one side, one time: a new form, one `reins ask --auto`, then the state file and the new conversation files. */
async function once(spawn, task, home, o) {
  if (serverRuns(home)) throw new Error(`A Reins server is running in ${home}. Close it first.`);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-compare-'));
  const work = path.join(temp, 'work');
  const state = path.join(temp, 'state.json');
  fs.mkdirSync(work);
  const form = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', FORM, state], { stdio: 'ignore' });
  try {
    for (const end = Date.now() + OPEN_MS; !fs.existsSync(state); await sleep(200)) {
      if (Date.now() > end) throw new Error('The test form did not open.');
    }
    const before = new Set(logs(home));
    const args = [CLI, 'ask', '--auto', '--no-review', '--engine', o.engine, '--model', o.model, '--cap', o.cap, ...(o.effort ? ['--effort', o.effort] : []), task.prompt];
    const started = Date.now();
    let said = '';
    await new Promise((done, fail) => {
      const ask = spawn(process.execPath, args, { cwd: work, env: { ...process.env, REINS_HOME: home }, stdio: ['ignore', 'ignore', 'pipe'], timeout: RUN_MS });
      ask.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
      ask.on('error', fail);
      ask.on('close', done);
    });
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    const sum = { calls: 0, input: 0, output: 0 };
    for (const file of logs(home).filter((f) => !before.has(f))) {
      const one = readLog(fs.readFileSync(file, 'utf8'));
      for (const k of Object.keys(sum)) sum[k] += one[k];
    }
    // No reply at all is a setup problem (login, model, cap): stop instead of filling the table with zeros.
    if (sum.input === 0 && sum.output === 0) throw new Error(`reins ask got no reply in ${home}. ${said.trim()}`);
    return { ok: task.ok(readJson(state) ?? {}), seconds, ...sum };
  } finally {
    form.kill();
    await sleep(500);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export async function main(argv, { spawn = realSpawn, out = console.log, err = console.error } = {}) {
  const fail = (words) => { err(words); return 1; };
  const text = { type: 'string' };
  let o;
  try { o = parseArgs({ args: argv, options: { 'old-home': text, 'new-home': text, model: text, engine: text, effort: text, cap: text, go: { type: 'boolean' } } }).values; } catch (e) { return fail(e.message); }
  for (const k of ['old-home', 'new-home', 'engine', 'model', 'cap']) if (!o[k]) return fail(`--${k} is needed.`);
  if (!(Number(o.cap) > 0)) return fail('--cap needs a dollar amount over 0.');
  const oldHome = path.resolve(o['old-home']);
  const newHome = path.resolve(o['new-home']);
  if (real(oldHome) === real(newHome)) return fail('--old-home and --new-home must be two different homes.');
  // `ask --auto` leaves auto-approve on in the home it ran in.
  const own = [os.homedir(), process.env.REINS_HOME].filter(Boolean).map(real);
  if ([oldHome, newHome].some((h) => own.includes(real(h)))) return fail('Do not use your own home: give each side a folder of its own.');
  for (const h of [oldHome, newHome]) if (serverRuns(h)) return fail(`A Reins server is running in ${h}. Close it first.`);
  if (!modOn(newHome)) return fail(`The cua-driver mod is not on in ${newHome}. Add it: set REINS_HOME to that folder, then reins mods add cua-driver.`);
  if (modOn(oldHome)) return fail(`The cua-driver mod is on in ${oldHome}. Remove it there: the old side uses the old tool.`);

  if (!o.go) {
    out(`${TASKS.length * 2 * RUNS} runs: ${TASKS.length} tasks, ${RUNS} times each, old and new taking turns, ${o.engine} ${o.model}, at most $${o.cap} a run.`);
    for (const t of TASKS) out(`  ${t.id}: ${t.prompt}`);
    out('Each run opens a test window, runs reins ask --auto, reads the result and closes the window.');
    out('Nothing was started. Add --go to run it: it uses the real computer and costs money.');
    return 0;
  }
  if (!fs.existsSync(path.join(newHome, DRIVER))) return fail(`Cua Driver is not downloaded in ${newHome} yet. Start Reins there once with the mod on, wait for the download, close it, then run again.`);
  if (process.platform !== 'win32') return fail('The comparison runs on Windows only.');
  if (!fs.existsSync(CLI)) return fail('Build Reins first: npm run build.');

  const rows = [];
  const all = { old: [], new: [] };
  try {
    for (const task of TASKS) {
      const runs = { old: [], new: [] };
      for (let i = 0; i < RUNS; i++) {
        for (const [side, h] of [['old', oldHome], ['new', newHome]]) {
          const r = await once(spawn, task, h, o);
          out(`${task.id} ${side} ${i + 1}/${RUNS}: ${r.ok ? 'done' : 'failed'}, ${r.calls} calls, ${r.seconds} s`);
          runs[side].push(r);
          all[side].push(r);
        }
      }
      rows.push(toRow(task.id, 'old', runs.old), toRow(task.id, 'new', runs.new));
    }
  } catch (e) {
    return fail(e.message);
  }
  out(table([...rows, toRow('all', 'old', all.old), toRow('all', 'new', all.new)]));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
