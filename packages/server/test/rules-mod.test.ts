// W47 T4: the rules mod in a real server: its routes over HTTP, and the file it reads before every tool call.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hookListOf, runHooks } from '../src/hooks.js';
import { startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { toolResults } from './loop-harness.js';

afterEach(cleanup);

type World = Awaited<ReturnType<typeof bootLoop>>;
const call = async (w: World, method: string, url: string, body?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${w.srv.port}${url}`, {
    method,
    headers: { authorization: `Bearer ${w.srv.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
};
const WORDS = 'Run only the affected tests, never the whole suite';
const RULE = { words: WORDS, do: 'block', check: { command: '\\bvitest run\\s*$' } };
const file = (w: World) => path.join(w.dir, 'rules.json');

describe('/api/rules', () => {
  it('lists, adds, edits, turns off and on, and deletes', async () => {
    const w = await bootLoop();
    expect((await call(w, 'GET', '/api/rules')).json).toEqual({ rules: [] });
    const added = await call(w, 'POST', '/api/rules', RULE);
    expect(added.status).toBe(200);
    const id = added.json.id as string;
    expect(id).toBeTruthy();
    expect(added.json).toMatchObject({ words: WORDS, on: true, do: 'block' });
    expect((await call(w, 'GET', '/api/rules')).json.rules).toHaveLength(1);
    const off = await call(w, 'PUT', `/api/rules/${id}`, { on: false });
    expect(off.json.on).toBe(false);
    expect(JSON.parse(fs.readFileSync(file(w), 'utf8')).rules[0]).toMatchObject({ id, on: false, words: WORDS });
    const edit = await call(w, 'PUT', `/api/rules/${id}`, { on: true, do: 'ask', words: 'Ask first' });
    expect(edit.json).toMatchObject({ id, on: true, do: 'ask', words: 'Ask first' });
    expect((await call(w, 'PUT', '/api/rules/nope', { on: false })).status).toBe(404);
    expect((await call(w, 'DELETE', `/api/rules/${id}`)).status).toBe(200);
    expect((await call(w, 'GET', '/api/rules')).json).toEqual({ rules: [] });
  });

  it('a bad pattern is 400 with the words, and nothing is saved', async () => {
    const w = await bootLoop();
    const r = await call(w, 'POST', '/api/rules', { words: 'x', do: 'block', check: { command: '(' } });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('The command pattern is not valid.');
    expect(fs.existsSync(file(w))).toBe(false);
    expect((await call(w, 'POST', '/api/rules', { words: '', do: 'block' })).status).toBe(400);
  });

  it('a saved key in any text is 400 "That rule holds a saved key."', async () => {
    const KEY = 'sk-test-0123456789abcdef';
    const redactor = new Redactor({ home: tmpDir(), env: { MY_KEY: KEY }, keyEnvNames: () => ['MY_KEY'] });
    const w = await bootLoop([], { redactor });
    for (const rule of [{ words: `use ${KEY}`, do: 'block' }, { words: 'a', do: 'block', check: { command: KEY } }]) {
      const r = await call(w, 'POST', '/api/rules', rule);
      expect(r.status).toBe(400);
      expect(r.json.error).toContain('That rule holds a saved key.');
    }
    const t = await call(w, 'POST', '/api/rules/try', { command: KEY, cwd: w.cwd });
    expect(t.status).toBe(400);
    expect(fs.existsSync(file(w))).toBe(false);
  });

  it('try answers the rule and what it does, or nothing', async () => {
    const w = await bootLoop();
    await call(w, 'POST', '/api/rules', RULE);
    expect((await call(w, 'POST', '/api/rules/try', { command: 'vitest run', cwd: w.cwd })).json).toEqual({ rule: WORDS, do: 'block' });
    expect((await call(w, 'POST', '/api/rules/try', { command: 'vitest run test/a.test.ts', cwd: w.cwd })).json).toEqual({});
    await call(w, 'POST', '/api/rules', { words: 'Ask about secrets', do: 'ask', check: { path: 'secret/**' } });
    expect((await call(w, 'POST', '/api/rules/try', { path: 'secret/x.txt', cwd: w.cwd })).json).toEqual({ rule: 'Ask about secrets', do: 'ask' });
    expect((await call(w, 'POST', '/api/rules/try', { cwd: w.cwd })).status).toBe(400);
  });

  it('suggest answers a check from backticked words, or nothing', async () => {
    const w = await bootLoop();
    expect((await call(w, 'POST', '/api/rules/suggest', { text: 'Never run `npx vitest run` whole' })).json.check).toEqual({ command: '\\bnpx vitest run\\b' });
    expect((await call(w, 'POST', '/api/rules/suggest', { text: 'Be kind' })).json).toEqual({});
  });

  it('a rule with tool ".*" is on, and the routes still work', async () => {
    const w = await bootLoop();
    const r = await call(w, 'POST', '/api/rules', { words: 'Stop all', do: 'block', check: { tool: '.*' } });
    expect(r.status).toBe(200);
    expect(r.json.warning).toBe('This rule stops every tool.');
    expect((await call(w, 'GET', '/api/rules')).json.rules).toHaveLength(1);
    expect((await call(w, 'PUT', `/api/rules/${r.json.id}`, { on: false })).status).toBe(200);
    expect((await call(w, 'DELETE', `/api/rules/${r.json.id}`)).status).toBe(200);
  });

  it('a broken rules.json: GET answers the error, writes are refused, every tool call is blocked', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'rules.json'), '{ not json');
    const w = await bootLoop([{ tools: [{ name: 'Read', input: { file_path: 'reins-no-such-file.txt' } }], text: 'done' }], { dir });
    const g = await call(w, 'GET', '/api/rules');
    expect(g.status).toBe(200);
    expect(g.json).toEqual({ rules: [], error: 'rules.json: the file is not valid JSON.' });
    expect((await call(w, 'POST', '/api/rules', RULE)).status).toBe(409);
    expect(fs.readFileSync(path.join(dir, 'rules.json'), 'utf8')).toBe('{ not json');
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1);
    const results = toolResults(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).at(-1)!.body);
    const words = `rules.json cannot be read: the file is not valid JSON. Fix the file by hand: ${path.join(dir, 'rules.json')}.`;
    expect(results[0]!.content).toBe(words);
    expect((await call(w, 'POST', '/api/rules', RULE)).json.error).toBe(words);
  });

  it('a PUT that would write a file readRules refuses is refused, and tools still run', async () => {
    const w = await bootLoop([{ tools: [{ name: 'Read', input: { file_path: 'reins-no-such-file.txt' } }], text: 'done' }]);
    const id = (await call(w, 'POST', '/api/rules', RULE)).json.id as string;
    const before = fs.readFileSync(file(w), 'utf8');
    for (const bad of [{ on: 'yes' }, { folder: 5 }, { check: 'x' }]) {
      const r = await call(w, 'PUT', `/api/rules/${id}`, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect(fs.readFileSync(file(w), 'utf8')).toBe(before);
    const s = await w.session();
    await w.say(s, 'go');
    await w.settled(s, 1);
    const results = toolResults(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).at(-1)!.body);
    expect(results[0]!.content).not.toContain('cannot be read');
  });

  it('the mod is required: it cannot be removed through /api/mods', async () => {
    const w = await bootLoop();
    const r = await call(w, 'DELETE', '/api/mods/rules');
    expect(r.status).toBe(409);
    expect((await call(w, 'GET', '/api/rules')).status).toBe(200);
  });
});

describe('the fixed check', () => {
  it('asks a person for a command that changes the mods or names the rules routes, whatever rules.json holds', async () => {
    const dir = tmpDir();
    const mods = await startMods({ dir, env: {} });
    try {
      const list = hookListOf(mods, dir, { dir, chat: () => undefined, findText: () => [], redact: (s) => s, has: () => false });
      const verdict = (command: string) => runHooks(list, { event: 'PreToolUse', sessionId: 's', cwd: dir, env: () => process.env, redactAll: (s) => s, signal: new AbortController().signal, tool: 'Bash', input: { command } });
      for (const c of ['reins mods remove rules', 'reins.cmd mods add x', 'node reins.exe mods "remove" rules', 'cmd /c "reins mods add-hook a Stop x"', 'reins mods $verb rules', 'curl -X DELETE http://127.0.0.1:1/api/mods/rules', 'iwr localhost/api/rules',
        'reins mods -- add evil', 'reins mods a""dd evil', "reins mods r''emove rules", 'reins mods a`dd evil', 'reins mods r^emove rules', 'reins mods ad$x evil', 'reins mods 2>$null add evil', 'reins mods <#x#> add evil', 'echo add evil | xargs reins mods',
        'npx reins-ai mods remove rules', 'npx reins-ai@latest mods add x', '& "C:\\x\\reins.cmd" mods remove rules', 'reins.ps1 mods remove rules', 'reins "mods" remove rules', "reins 'mods' add x"]) {
        expect((await verdict(c)).ask, c).toBe('Rule: this command changes Reins mods, so a person must say yes.');
      }
      for (const c of ['reins cron add "every 1h" --script x.sh', 'reins cron edit a1', 'reins.cmd cron allow a1', 'npx reins-ai cron resume a1', 'cmd /c "reins cron run a1"', 'reins "cron" run a1', 'reins cron $verb a1', 'reins cron --json add x', 'echo allow a1 | xargs reins cron', 'reins import hermes', 'curl -X POST http://127.0.0.1:1/api/cron/a1/allow', 'iwr localhost/api/cron']) {
        expect((await verdict(c)).ask, c).toBe('Rule: this command can start a scheduled job or change which script runs, so a person must say yes.');
      }
      for (const c of ['reins cron list', 'reins cron', 'reins cron pause a1', 'reins cron remove a1', 'cmd /c "reins cron list"', 'git log --grep cron']) expect((await verdict(c)).ask, c).toBeUndefined();
      for (const c of ['reins run flow.md', 'git status', 'echo modsx', 'reins mods list', 'reins mods', 'reins mods search x', 'cmd /c "reins mods list"', "Select-String 'reins mods words' a.test.ts", 'npx reins-ai mods list', 'reins "mods" list', '& "C:\\x\\reins.cmd" mods search x']) expect((await verdict(c)).ask, c).toBeUndefined();
    } finally {
      mods.dispose();
    }
  });
});