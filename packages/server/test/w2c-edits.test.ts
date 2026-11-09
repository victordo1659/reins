// W2c D2: an agent_edit row names the tool call (`call`) and, for a fork branch, its track.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStreamParser } from '../src/mods/claude-code-cli/stream.js';
import { openSession } from '../src/session.js';
import { openStore } from '../src/store.js';
import { testEngine, type TestTurn } from './test-engine.js';
import { usePack } from './pack-helper.js';
import { boot, cleanup } from './http-helpers.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w2c-'))); tmps.push(d); return d; };
afterEach(async () => { await cleanup(); for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function setup(script: TestTurn[]) {
  const store = openStore(':memory:');
  const t = testEngine(script);
  const cwd = tmp();
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  const s = openSession({ store, makeEngine: t.makeEngine, folderTrust: t.folderTrust, dir: tmp() }, row, true);
  const data = (type: string) => store.readLog('s1').filter((r) => r.type === type).map((r) => r.data as any);
  return { store, t, s, cwd, data };
}

const ED = (id?: string): TestTurn => ({ tools: [{ tool: 'Edit', input: { file_path: 'a.ts', old_string: 'one', new_string: 'two' }, preTool: true, ...(id ? { id } : {}) }] });
const FRONT = '---\nreins: 1\nname: w\nbudget: { turns: 10, minutes: 10, usd: 5 }\nalways: []\n---\n\n';
const FORK = `${FRONT}## phase plan\n> plan\n\n## fork\nnext: a\nnext: b\n\n## phase after\n> after\n\n## end\n\n## phase A work\nid: a\n> a\n\n## end\n\n## phase B work\nid: b\n> b\n\n## end\n`;

describe('agent_edit names its call and track', () => {
  it('a plain Edit logs the call id and no track', async () => {
    const x = setup([ED('c1')]);
    fs.writeFileSync(path.join(x.cwd, 'a.ts'), 'one\n');
    x.s.message('go');
    await x.s.idle();
    expect(x.data('agent_edit')).toEqual([{ agent: expect.any(String), file: 'a.ts', kind: 'edit', from: 1, to: 1, added: 1, removed: 1, call: 'c1' }]);
    expect(x.data('agent_edit')[0]).not.toHaveProperty('track');
  });

  it('a fork branch edit logs its track', async () => {
    const x = setup([{}, ED('c1'), ED('c2'), {}, {}]);
    fs.writeFileSync(path.join(x.cwd, 'a.ts'), 'one\n');
    const file = path.join(x.cwd, 'w.reins.md');
    fs.writeFileSync(file, FORK);
    x.s.settings({ autoApprove: true });
    expect(x.s.runFile(file)).toEqual({ ok: true });
    for (let i = 0; i < 400 && !x.store.readLog('s1').some((r) => r.type === 'question'); i++) await new Promise((r) => setTimeout(r, 5));
    const trust = x.store.readLog('s1').find((r) => r.type === 'question');
    if (trust) x.s.answer((trust.data as { id: string }).id, 'y');
    await x.s.idle();
    const edits = x.data('agent_edit');
    expect(edits.map((e) => e.track).sort()).toEqual(['a', 'b']);
    expect(edits.every((e) => e.step === e.track)).toBe(true);
    await x.s.shutdown();
  });

  it('through boot with fake-claude, agent_edit.call equals the engine tool_result id', async () => {
    const w = await boot([{ fixture: 'claude-2.1.281-approval-allow-hold.jsonl', turn: 0 }]);
    fs.mkdirSync(path.join(w.cwd, 'src'));
    fs.writeFileSync(path.join(w.cwd, 'src', 'upload.mjs'), 'export function upload() { return flakyPut(); }\n');
    const id = await w.session();
    await w.say(id, 'add retries');
    await w.settled(id, 1);
    const call = (w.rows(id, 'agent_edit')[0]!.data as { call?: string }).call;
    expect(call).toEqual(expect.any(String));
    const results = w.rows(id, 'engine').map((r) => r.data as { type: string; id?: string }).filter((d) => d.type === 'tool_result');
    expect(results.map((d) => d.id)).toContain(call);
  });

  it('a recorded approval denial is a tool_result with error and the id of its call (real stream rows)', () => {
    const lines = fs.readFileSync(path.resolve(__dirname, '../../../spike/fixtures/claude-2.1.281-approval-deny.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const parse = createStreamParser();
    const ev = lines.flatMap((m) => parse(m).events) as Array<{ type: string; tool?: string; id?: string; error?: true }>;
    const call = ev.find((e) => e.type === 'tool_call' && e.tool === 'Edit')!;
    const back = ev.find((e) => e.type === 'tool_result' && e.tool === 'Edit')!;
    expect(call.id).toEqual(expect.any(String));
    expect(back).toMatchObject({ id: call.id, error: true });
  });
});
