// W44 T3: GET /api/running joins the chats that run, the queue, background items and holds; GET /api/background/:id/log reads an item's own log.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { shellToolName } from '../src/loop/tools.js';
import { openStore } from '../src/store.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

const win = process.platform === 'win32';
vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { await cleanup(); });

const bg = (script: string) => ({ name: shellToolName(process.platform), input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}'`, background: true } });

function holderMod(dir: string) {
  const mod = path.join(dir, 'mods', 'holder');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'holder', kind: 'tool', version: '1.0.0', label: 'Holder', description: 'Takes the computer hold', main: 'index.js', order: 130, provides: { tools: ['holder'] } }));
  fs.writeFileSync(path.join(mod, 'index.js'), `export default (api) => api.registerTool({ spec: { name: 'holder', description: 'Holds.', schema: { type: 'object', properties: {}, additionalProperties: false }, readOnly: true }, run: async (i, ctx) => { ctx.hold('computer', 'controlling the computer', () => {}); return 'held'; } });\n`);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ holder: hashFiles(readFolder(mod, 'holder')) }));
}

const wait = async (f: () => Promise<boolean>) => { for (let i = 0; i < 100 && !(await f()); i++) await new Promise((r) => setTimeout(r, 100)); };

describe('GET /api/running', () => {
  it('shows what runs, hides idle chats, reads logs only for live chats, serves a log tail, and keeps ended jobs over a rebuild', async () => {
    const dir = tmpDir();
    holderMod(dir);
    const live = path.join(tmpDir(), 'live.mjs');
    fs.writeFileSync(live, `console.log('waiting'); setInterval(() => {}, 1000);`);
    const quick = path.join(path.dirname(live), 'quick.mjs');
    fs.writeFileSync(quick, `console.log('all done');`);
    const file = path.join(tmpDir(), 'reins.db');
    const store = openStore(file);
    const w = await bootLoop([
      { tools: [bg(quick), bg(live)], text: 'started' },
      { tools: [{ name: 'reins_call', input: { id: 'tool:holder', input: {} } }], text: 'held' },
      { text: 'SLOW', hangMs: 3000 },
    ], { dir, store });
    store.putSetting('autoApprove', true);
    const a = await w.session();
    const idle = await w.session();
    const busy = await w.session();
    await w.say(a, 'go');
    await w.settled(a, 1);
    await w.say(a, 'hold');
    await w.settled(a, 2);
    await w.say(busy, 'slow');
    await wait(async () => (await w.api('GET', '/api/running')).json.chats?.length === 1);

    const spy = vi.spyOn(store, 'readLog');
    const body = (await w.api('GET', '/api/running')).json;
    const read = new Set(spy.mock.calls.map((c) => c[0]));
    spy.mockRestore();
    expect(body.chats.map((c: { id: string }) => c.id)).toEqual([busy]);
    expect(body.chats.map((c: { id: string }) => c.id)).not.toContain(idle);
    expect([...read]).toEqual([busy]);
    expect(typeof body.chats[0].since).toBe('number');
    expect(body.holds).toMatchObject([{ name: 'computer', sessionId: a, words: 'controlling the computer' }]);
    expect(body.holds[0].stop).toBeUndefined();
    await wait(async () => (await w.api('GET', '/api/running')).json.background.some((b: { name: string; state: string }) => b.state === 'ended'));
    const bgs = (await w.api('GET', '/api/running')).json.background as Array<{ id: string; state: string }>;
    expect(bgs.map((b) => `${b.id}:${b.state}`).sort()).toEqual(['b1:ended', 'b2:running']);
    expect((await w.api('GET', '/api/running', { auth: false })).status).toBe(401);

    await wait(async () => ((await w.api('GET', '/api/background/b2/log')).json.text ?? '').includes('waiting'));
    const log = await w.api('GET', '/api/background/b2/log');
    expect(log.status).toBe(200);
    expect(log.json.text).toContain('waiting');
    expect((await w.api('GET', '/api/background/b1/log')).json.text).toContain('all done');
    expect((await w.api('GET', '/api/background/b999/log')).status).toBe(404);

    const items = (await w.api('GET', `/api/background?session=${a}`)).json.items as Array<{ id: string; log: string }>;
    fs.rmSync(items.find((i) => i.id === 'b1')!.log);
    const gone = await w.api('GET', '/api/background/b1/log');
    expect(gone.status).toBe(404);
    expect(gone.json.error).toBe('The log is gone.');

    await w.srv.close();
    const w2 = await bootLoop([], { dir, store: openStore(file), provider: w.fake });
    const again = (await w2.api('GET', '/api/running')).json.background as Array<{ id: string; state: string; name: string }>;
    expect(again.filter((b) => b.state === 'ended').map((b) => b.id).sort()).toEqual(['b1', 'b2']);
    expect(again.every((b) => b.state === 'ended')).toBe(true);
  });
});
