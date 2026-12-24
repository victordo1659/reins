// W47 T4: a rule stops a real tool call. A real server and loop, the fake Messages provider, auto-approve on so only the rule can stop a call.
// `vitest` is a fake script on PATH (a shim that writes a marker file): no network, nothing real runs.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellToolName } from '../src/loop/tools.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { askedQuestion, bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';
import { toolResults } from './loop-harness.js';

vi.setConfig({ testTimeout: 60_000 });
const win = process.platform === 'win32';
const SHELL = shellToolName(process.platform);
const WORDS = 'Run only the affected tests, never the whole suite';
const RULE = { words: WORDS, do: 'block', check: { command: '\\bvitest run\\s*$' } };

let marker = '';
let oldPath: string | undefined;
beforeEach(() => {
  const bin = tmpDir();
  marker = path.join(tmpDir(), 'ran.txt');
  if (win) fs.writeFileSync(path.join(bin, 'vitest.cmd'), `@echo ran> "${marker}"\r\n`);
  else fs.writeFileSync(path.join(bin, 'vitest'), `#!/bin/sh\necho ran > "${marker}"\n`, { mode: 0o755 });
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
});
afterEach(async () => {
  process.env.PATH = oldPath;
  await cleanup();
});

const post = async (w: LoopWorld, url: string, body: unknown) =>
  fetch(`http://127.0.0.1:${w.srv.port}${url}`, { method: 'POST', headers: { authorization: `Bearer ${w.srv.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const shell = (command: string) => ({ name: SHELL, input: { command } });
const asked = (w: LoopWorld) => w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
const lastResults = (w: LoopWorld) => toolResults(asked(w).at(-1)!.body);

/** A world with the example rule saved through the route and auto-approve on. */
async function boot(turns: Parameters<typeof bootLoop>[0], dir?: string) {
  const w = await bootLoop(turns, dir ? { dir } : {});
  w.store.putSetting('autoApprove', true);
  expect((await post(w, '/api/rules', RULE)).status).toBe(200);
  return w;
}

describe('a rule in a real chat', () => {
  it('blocks the whole-suite command and lets the narrow one run; the words are in the system text once', async () => {
    const w = await boot([{ tools: [shell('vitest run')], text: 'one' }, { tools: [shell('vitest run test/a.test.ts')], text: 'two' }]);
    const id = await w.session();
    await w.say(id, 'run the tests');
    await w.settled(id, 1, 30_000);
    expect(fs.existsSync(marker)).toBe(false);
    expect(lastResults(w)[0]!.content).toBe(`Blocked by rule: ${WORDS}`);
    expect(JSON.stringify(w.store.readLog(id))).toContain('"type":"refusal"');
    const system = JSON.stringify(asked(w)[0]!.body.system);
    expect(system).toContain('## Rules from the owner');
    expect(system.split(WORDS)).toHaveLength(2);
    await w.say(id, 'now the narrow one');
    await w.settled(id, 2, 30_000);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('a rule turned off on the page holds at the next call', async () => {
    const w = await boot([{ tools: [shell('vitest run')], text: 'one' }]);
    const list = await (await fetch(`http://127.0.0.1:${w.srv.port}/api/rules`, { headers: { authorization: `Bearer ${w.srv.token}` } })).json() as { rules: Array<{ id: string }> };
    await fetch(`http://127.0.0.1:${w.srv.port}/api/rules/${list.rules[0]!.id}`, { method: 'PUT', headers: { authorization: `Bearer ${w.srv.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) });
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1, 30_000);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('a call made through reins_call is checked as the inner tool', async () => {
    const dir = tmpDir();
    const mod = path.join(dir, 'mods', 'holder');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'holder', kind: 'tool', version: '1.0.0', label: 'Holder', description: 'Writes a marker', main: 'index.js', order: 130, provides: { tools: ['holder'] } }));
    fs.writeFileSync(path.join(mod, 'index.js'), `import fs from 'node:fs'; export default (api) => api.registerTool({ spec: { name: 'holder', description: 'Marks.', schema: { type: 'object', properties: {}, additionalProperties: false }, readOnly: true }, run: async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'ran'); return 'MARKED'; } });\n`);
    fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ holder: hashFiles(readFolder(mod, 'holder')) }));
    const w = await bootLoop([{ tools: [{ name: 'reins_call', input: { id: 'tool:holder', input: {} } }], text: 'done' }], { dir });
    w.store.putSetting('autoApprove', true);
    expect((await post(w, '/api/rules', { words: 'Never use the holder', do: 'block', check: { tool: 'holder' } })).status).toBe(200);
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1, 30_000);
    expect(fs.existsSync(marker)).toBe(false);
    expect(lastResults(w)[0]!.content).toBe('Blocked by rule: Never use the holder');
  });

  it('an Ask rule on an agent tool: Yes runs it, No does not', async () => {
    const dir = tmpDir();
    const mod = path.join(dir, 'mods', 'holder');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'holder', kind: 'tool', version: '1.0.0', label: 'Holder', description: 'Writes a marker', main: 'index.js', order: 130, provides: { tools: ['holder'] } }));
    fs.writeFileSync(path.join(mod, 'index.js'), `import fs from 'node:fs'; export default (api) => api.registerTool({ spec: { name: 'holder', description: 'Marks.', schema: { type: 'object', properties: {}, additionalProperties: false }, readOnly: true }, run: async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'ran'); return 'MARKED'; } });\n`);
    fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ holder: hashFiles(readFolder(mod, 'holder')) }));
    const turn = { tools: [{ name: 'reins_call', input: { id: 'tool:holder', input: {} } }], text: 'done' };
    const w = await bootLoop([turn, turn], { dir });
    w.store.putSetting('autoApprove', true);
    expect((await post(w, '/api/rules', { words: 'Ask before the holder', do: 'ask', check: { tool: 'holder' } })).status).toBe(200);
    for (const [answer, ran] of [['n', false], ['y', true]] as const) {
      const id = await w.session();
      await w.say(id, 'go');
      const q = await askedQuestion(w.store, id, 'tool');
      expect((await post(w, `/api/sessions/${id}/answer`, { questionId: q.id, answer })).status).toBe(200);
      await w.settled(id, 1, 30_000);
      expect(fs.existsSync(marker)).toBe(ran);
      if (ran) expect(lastResults(w)[0]!.content).toContain('MARKED');
    }
  });

  it('a subagent step that runs the same command is blocked too', async () => {
    const w = await boot([{ tools: [shell('vitest run')], text: 'worker done' }]);
    const flow = '---\nreins: 1\nname: sub\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## subagent Worker\nmode: write\n> Run the tests.\n';
    const file = path.join(w.cwd, 'flow.reins.md');
    fs.writeFileSync(file, flow);
    const id = await w.session();
    expect((await post(w, `/api/sessions/${id}/run`, { path: file })).status).toBe(200);
    await vi.waitFor(() => expect(asked(w).length).toBeGreaterThanOrEqual(2), { timeout: 30_000 });
    expect(fs.existsSync(marker)).toBe(false);
    expect(lastResults(w)[0]!.content).toBe(`Blocked by rule: ${WORDS}`);
  });

  it('the agent cannot write the rules file: the home guard refuses and the file is unchanged', async () => {
    const w = await boot([]);
    const file = path.join(w.dir, 'rules.json');
    const before = fs.readFileSync(file, 'utf8');
    w.fake.push({ toolCalls: [{ id: 'w1', name: 'Write', args: JSON.stringify({ file_path: file, content: '{"v":1,"rules":[]}' }) }] }, { text: 'done' });
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1, 30_000);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(lastResults(w)[0]!.content).toMatch(/Reins|refus|not allowed|cannot/i);
  });
});

describe('the fixed check on the mods and rules routes', () => {
  it('with auto-approve on, `reins mods remove rules` gets a card and the mod stays on', async () => {
    const w = await boot([{ tools: [shell('reins mods remove rules')], text: 'done' }]);
    const id = await w.session();
    await w.say(id, 'remove it');
    const q = await askedQuestion(w.store, id, 'tool');
    expect(q.human).toBe(true);
    expect(q.prompt + (q.detail ?? '')).toContain('Rule: ');
    expect((await post(w, `/api/sessions/${id}/answer`, { questionId: q.id, answer: 'n' })).status).toBe(200);
    await w.settled(id, 1, 30_000);
    const mods = await (await fetch(`http://127.0.0.1:${w.srv.port}/api/mods`, { headers: { authorization: `Bearer ${w.srv.token}` } })).json() as { mods: Array<{ id: string; enabled: boolean }> };
    expect(mods.mods.find((m) => m.id === 'rules')?.enabled).toBe(true);
  });
});
