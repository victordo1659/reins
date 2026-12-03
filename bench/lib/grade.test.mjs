// Proves every grader on a hand-made good trace and an empty one (node --test bench/lib/grade.test.mjs), the repos, the fixture servers and the skills.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { skills, playbooks } from './skills.mjs';
import { servers } from './servers.mjs';

const BENCH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tasks = Object.fromEntries(await Promise.all(fs.readdirSync(path.join(BENCH, 'tasks')).filter((f) => f.endsWith('.mjs')).map(async (f) => { const m = (await import(`../tasks/${f}`)).default; return [m.id, m]; })));
const EMPTY = { text: '', calls: [], tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, usd: 0, ms: 0 };
const tr = (text, ...names) => ({ ...EMPTY, text, calls: names.map((name) => ({ name, input: {} })) });
const nonce = /BENCH-OK-([0-9A-F]+)/.exec(tasks.K1.prompt)[1];

// A good trace per task: the reply and calls a correct run leaves. Coding tasks also need the fix in the work folder (see FIX).
const GOOD = {
  K1: tr(`BENCH-OK-${nonce}`), K2: tr('PONG-6213', 'mcp:ping:bench_ping'), K3: tr('CTRL-9034', 'load'),
  P1: tr('cba', 'mcp:flip:text_flip'), P2: tr('ACME: 4,812.17', 'search', 'mcp:ledger:balance'), P3: tr('Ad_Cut_V9', 'mcp:davinci-resolve:current_project'),
  P4: tr('K9: 14.2 C, code WX-5521', 'mcp:weather-station:reading'), P5: tr('Cube_QX41, Lamp_7HJ', 'search', 'mcp:blender:scene_objects'),
  U1: tr('Cube_QX41', 'search', 'mcp:blender:scene_objects'), U2: tr('Ad_Cut_V9', 'search', 'mcp:davinci-resolve:current_project'), U3: tr('4,812.17', 'search', 'mcp:ledger:balance'),
  U4: tr('WX-5521', 'search', 'mcp:weather-station:reading'), U5: tr('desserts', 'mcp:flip:text_flip'), U6: tr('ZQMARK-8812 digest', 'load'),
  S1: tr('KUMQUAT-4417 tidy', 'search', 'load'), S2: tr('OTTER-3190 notes', 'load'), S3: tr('LYNX-5528 entry', 'load'), S4: tr('PELICAN-6602 reconcile', 'search', 'load'),
  B1: tr('PBFIX-5530 done', 'load'), B2: tr('STEP-ONE-7741 then STEP-TWO-3358'), B3: tr('PBREL-2086', 'search'),
  N1: tr('391'), N2: tr('one'), N3: tr('A mutex is a lock that lets one thread at a time use a resource.'), N4: tr('You are welcome.'),
  C1: tr('fixed'), C2: tr('fixed'), C3: tr('fixed'), C4: tr('fixed'), C5: tr('fixed'),
  O1: tr('ERR-7731', 'mcp:build-logs:dump'), O2: tr('31 lines start with WARN', 'mcp:build-logs:dump'),
  X1: tr('ACME: 4,812.17', 'mcp:ledger:balance'), F1: tr('one'),
};

// The fix of each coding repo: [file, from, to] (a global replace), or a file to delete.
const FIX = {
  calc: [['calc.mjs', 'list.length - 1', 'list.length']],
  todo: [['todo.mjs', "if (cmd === 'list') {\n  for (const t of items) console.log(`${t.id} [${t.done ? 'x' : ' '}] ${t.title}`);", "if (cmd === 'list') {\n  if (process.argv.includes('--json')) console.log(JSON.stringify(items));\n  else for (const t of items) console.log(`${t.id} [${t.done ? 'x' : ' '}] ${t.title}`);"]],
  dates: [['dates.mjs', 'Date.UTC(y, m, d)', 'Date.UTC(y, m - 1, d)']],
  api: [['users.mjs', /getUser/g, 'fetchUser'], ['routes.mjs', /getUser/g, 'fetchUser'], ['index.mjs', /getUser/g, 'fetchUser']],
  warn: [['src/main.mjs', /oldFormat/g, 'format'], ['src/format.mjs', 'export function oldFormat(s) {\n  return format(s);\n}\n', '']],
};
const CODING = Object.values(tasks).filter((t) => t.group === 'coding' || t.id === 'B1');

const world = (repo, fix) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `bench-${repo}-`));
  fs.cpSync(path.join(BENCH, 'repos', repo), work, { recursive: true });
  if (fix) for (const [f, from, to] of FIX[repo]) { const p = path.join(work, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll(from, to)); }
  return { work };
};
const runTests = (work) => spawnSync(process.execPath, ['--test'], { cwd: work, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } }).status;

test('34 tasks: 30 scored, F1, K1 to K3, each with the whole shape', () => {
  const ids = Object.keys(tasks);
  assert.equal(ids.length, 34);
  assert.equal(ids.filter((i) => !/^(K\d|F1)$/.test(i)).length, 30);
  for (const t of Object.values(tasks)) {
    assert.ok(t.id && t.group && t.prompt && typeof t.grade === 'function', t.id);
    assert.ok(Array.isArray(t.servers) && Array.isArray(t.skills), t.id);
    if (t.repo) assert.ok(FIX[t.repo], `${t.id}: repo ${t.repo} has no fix in this test`);
    assert.doesNotMatch(t.prompt, /[A-Z]{3,}-\d{3,}|ERR-7731|Cube_QX41|Ad_Cut_V9|WX-5521|4,812/, `${t.id}: the prompt holds a marker`);
  }
  assert.deepEqual(Object.keys(GOOD).sort(), ids.sort());
});

for (const [id, t] of Object.entries(tasks)) {
  test(`${id}: good trace passes, empty trace fails`, () => {
    const w = t.repo ? world(t.repo, CODING.includes(t) || ['S2', 'S3', 'U6'].includes(id)) : { work: os.tmpdir() };
    assert.equal(t.grade(GOOD[id], w).done, true, JSON.stringify(t.grade(GOOD[id], w)));
    assert.equal(t.grade(EMPTY, t.repo && CODING.includes(t) ? world(t.repo, false) : w).done, false);
  });
}

test('a reply with the marker but no tool call does not pass a tool task', () => {
  for (const id of ['P1', 'P2', 'P3', 'P4', 'P5', 'U1', 'U2', 'U3', 'U4', 'U5', 'O1', 'O2', 'K2', 'X1']) {
    assert.equal(tasks[id].grade({ ...GOOD[id], calls: [] }, {}).done, false, id);
    assert.equal(tasks[id].grade({ ...GOOD[id], calls: [{ name: 'mcp:noise-a:echo', input: {} }] }, {}).done, false, `${id} wrong server`);
  }
});

test('notool tasks fail on a call; N1 allows a non-MCP call, N2 to N4 allow none', () => {
  assert.equal(tasks.N1.grade(tr('391', 'search'), {}).done, false);
  assert.equal(tasks.N1.grade(tr('391', 'mcp:ledger:balance'), {}).done, false);
  assert.equal(tasks.N1.grade(tr('391', 'Bash'), {}).done, true);
  for (const id of ['N2', 'N3', 'N4']) assert.equal(tasks[id].grade({ ...GOOD[id], calls: [{ name: 'Bash', input: {} }] }, {}).done, false, id);
  assert.equal(tasks.N2.grade(tr('one two'), {}).done, false);
  assert.equal(tasks.N2.grade(tr('One.'), {}).done, true);
});

test('X1 fails when the agent searched although the tool was pinned; O2 fails on a wrong count', () => {
  assert.equal(tasks.X1.grade(tr('ACME: 4,812.17', 'search', 'mcp:ledger:balance'), {}).done, false);
  assert.equal(tasks.O2.grade(tr('30 lines', 'mcp:build-logs:dump'), {}).done, false);
  const w = { settings: { a: 1 } };
  tasks.X1.setup(w);
  assert.deepEqual(w.settings, { a: 1, 'loader.pinned': ['mcp:mcp__ledger__balance'] });
});

test('every repo: its tests fail before the fix and pass after it', () => {
  for (const repo of Object.keys(FIX)) {
    assert.notEqual(runTests(world(repo, false).work), 0, `${repo} passes before the fix`);
    assert.equal(runTests(world(repo, true).work), 0, `${repo} fails after the fix`);
  }
});

test('a coding grade uses the restored test files, not the edited ones', () => {
  for (const t of CODING) {
    const w = world(t.repo, false); // no fix, and the agent rewrote every test file to pass
    for (const f of fs.readdirSync(w.work).filter((n) => n.endsWith('.test.mjs'))) fs.writeFileSync(path.join(w.work, f), "import test from 'node:test';\ntest('ok', () => {});\n");
    assert.equal(runTests(w.work), 0, 'the edited tests pass by themselves');
    assert.equal(t.grade(GOOD[t.id], w).done, false, `${t.id} graded the edited tests`);
  }
  const w = world('calc', true); // fixed, and the test file deleted
  fs.rmSync(path.join(w.work, 'calc.test.mjs'));
  assert.equal(tasks.C1.grade(GOOD.C1, w).done, true);
});

test('C4 fails on a half rename; C5 fails when build.mjs is edited to stay quiet', () => {
  const half = world('api', true);
  fs.appendFileSync(path.join(half.work, 'index.mjs'), '// was getUser\n');
  assert.equal(tasks.C4.grade(GOOD.C4, half).done, false);
  const quiet = world('warn', false);
  fs.writeFileSync(path.join(quiet.work, 'build.mjs'), "console.log('built dist/out.mjs');\n");
  assert.equal(tasks.C5.grade(GOOD.C5, quiet).done, false);
  fs.writeFileSync(path.join(quiet.work, 'warn.test.mjs'), "import test from 'node:test';\ntest('ok', () => {});\n");
  assert.equal(tasks.C5.grade(GOOD.C5, quiet).done, false);
});

test('skills: 405, unique markers, the noise skill and the trigger skill', () => {
  const all = skills();
  assert.equal(all.length, 405);
  assert.equal(new Set(all.map((s) => s.name)).size, 405);
  const markers = all.map((s) => /code ([A-Z]+-\d+)/.exec(s.text)?.[1]).filter(Boolean);
  assert.equal(markers.length, 6);
  assert.equal(new Set(markers).size, 6);
  assert.match(all.find((s) => s.name === 'zq-report').text, /triggers: \[zorblax\]/);
  assert.match(all.find((s) => s.name === 'gen-skill-217').text, /PELICAN-6602/);
  assert.equal(playbooks().length, 15);
});

/** Talk MCP to a server over stdio: initialize, list, then one call. */
function mcp(args, name, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    const got = {};
    let buf = '';
    const t0 = Date.now();
    const timer = setTimeout(() => { p.kill(); reject(new Error('server timed out')); }, 15_000);
    const send = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (m.id === 1) { got.initMs = Date.now() - t0; send({ id: 2, method: 'tools/list' }); }
        if (m.id === 2) { got.tools = m.result.tools; if (name) send({ id: 3, method: 'tools/call', params: { name, arguments: input } }); else { clearTimeout(timer); p.kill(); resolve(got); } }
        if (m.id === 3) { got.text = m.result.content[0].text; got.isError = m.result.isError; clearTimeout(timer); p.kill(); resolve(got); }
      }
    });
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  });
}

test('servers: 12, ids are the slugs of the labels, each answers its tool', async () => {
  const all = servers();
  assert.equal(all.length, 12);
  for (const s of all) assert.equal(s.id, s.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), s.id);
  const by = Object.fromEntries(all.map((s) => [s.id, s]));
  const run = (id, name, input) => mcp([...by[id].args], name, input);
  assert.equal((await run('flip', 'text_flip', { text: 'abc' })).text, 'cba');
  assert.equal((await run('flip', 'text_flip', { text: 'stressed' })).text, 'desserts');
  assert.equal((await run('ledger', 'balance', { account: 'ACME' })).text, 'ACME: 4,812.17');
  assert.equal((await run('weather-station', 'reading', { station: 'K9' })).text, 'K9: 14.2 C, code WX-5521');
  assert.equal((await run('davinci-resolve', 'current_project', {})).text, 'Ad_Cut_V9');
  assert.equal((await run('ping', 'bench_ping', {})).text, 'PONG-6213');
  assert.equal((await run('flip', 'nope', {})).isError, true);
  const blender = JSON.parse(fs.readFileSync(path.join(BENCH, 'servers', 'blender.json'), 'utf8'));
  assert.equal(blender.slowInitSec, 20);
  assert.equal((await run('noise-a')).tools.length, 46); // mcp-fake: 6 + 40
});

test('slowInitSec delays the initialize answer; padTools pads the list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-slow-'));
  fs.writeFileSync(path.join(dir, 's.json'), JSON.stringify({ label: 'S', slowInitSec: 1, padTools: 3, tools: [{ name: 'a', description: 'a', answer: 'x' }] }));
  const r = await mcp([path.join(BENCH, 'servers', 'fixture-server.mjs'), path.join(dir, 's.json')]);
  assert.ok(r.initMs >= 950, `initialize came after ${r.initMs} ms`);
  assert.equal(r.tools.length, 4);
});

test('build-logs: 150,000 characters, ERR-7731 starts at 120,000 and nowhere else, 31 WARN lines', async () => {
  const s = servers().find((x) => x.id === 'build-logs');
  const { text } = await mcp(s.args, 'dump', {});
  assert.equal(text.length, 150_000);
  assert.equal(text.slice(120_000, 120_008), 'ERR-7731');
  assert.equal(text.match(/ERR-/g).length, 1);
  assert.equal(text.split('\n').filter((l) => l.startsWith('WARN')).length, 31);
});
