// W33 J2: the routes the chip, the board and the tray read: the items of a chat, their Stop, the count with the holds, and the Stop of a hold.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { closeBrowser } from '../src/mods/browser/launch.js';
import { shellToolName } from '../src/loop/tools.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

const win = process.platform === 'win32';
vi.setConfig({ testTimeout: 60_000 });
vi.mock('../src/mods/browser/launch.js', async (orig) => ({ ...(await orig<typeof import('../src/mods/browser/launch.js')>()), closeBrowser: vi.fn() }));

let script = '';
beforeEach(() => {
  script = path.join(tmpDir(), 'wait.mjs');
  fs.writeFileSync(script, `console.log('waiting'); setInterval(() => {}, 1000);`);
});
afterEach(async () => { await cleanup(); delete (globalThis as { __held?: number }).__held; });

const START = () => ({ tools: [{ name: shellToolName(process.platform), input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}'`, background: true } }], text: 'started' });

/** A user tool `holder` that takes the `computer` hold, so the count has one to show. */
function holderMod(dir: string) {
  const mod = path.join(dir, 'mods', 'holder');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'holder', kind: 'tool', version: '1.0.0', label: 'Holder', description: 'Takes the computer hold', main: 'index.js', order: 130, provides: { tools: ['holder'] } }));
  fs.writeFileSync(path.join(mod, 'index.js'), `export default (api) => api.registerTool({ spec: { name: 'holder', description: 'Holds.', schema: { type: 'object', properties: {}, additionalProperties: false }, readOnly: true }, run: async (i, ctx) => { ctx.hold('computer', 'Using the computer', () => { globalThis.__held = (globalThis.__held || 0) + 1; }); return 'held'; } });\n`);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ holder: hashFiles(readFolder(mod, 'holder')) }));
}

describe('background routes', () => {
  it('lists a chat\'s items with the last line, stops one by a person, and counts', async () => {
    const dir = tmpDir();
    holderMod(dir);
    const w = await bootLoop([START(), { tools: [{ name: 'reins_call', input: { id: 'tool:holder', input: {} } }], text: 'held' }], { dir });
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1);

    let list = (await w.api('GET', `/api/background?session=${id}`)).json;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: 'b1', kind: 'shell', state: 'running', sessionId: id });
    expect(typeof list.items[0].startedAt).toBe('number');
    expect(list.items[0].log).toMatch(/bg-b1\.log$/);
    expect(list.waking).toBe(false);
    for (let i = 0; i < 100 && list.items[0].lastLine !== 'waiting'; i++) { await new Promise((r) => setTimeout(r, 100)); list = (await w.api('GET', `/api/background?session=${id}`)).json; }
    expect(list.items[0].lastLine).toBe('waiting');
    expect((await w.api('GET', '/api/background?session=nope')).json.items).toEqual([]);

    expect((await w.api('GET', '/api/background/count')).json).toEqual({ bg: 1, holds: [] });
    await w.say(id, 'hold');
    await w.settled(id, 2);
    expect((await w.api('GET', '/api/background/count')).json).toEqual({ bg: 1, holds: [{ name: 'computer', sessionId: id, words: 'Using the computer' }] });

    expect((await w.api('POST', '/api/holds/computer/stop')).status).toBe(200);
    expect((globalThis as { __held?: number }).__held).toBe(1);
    expect((await w.api('POST', '/api/holds/computer/stop')).status).toBe(404);

    expect((await w.api('POST', '/api/background/b9/stop')).status).toBe(404);
    expect((await w.api('POST', '/api/background/b1/stop')).status).toBe(200);
    expect((await w.api('POST', '/api/background/b1/stop')).status).toBe(404);
    list = (await w.api('GET', `/api/background?session=${id}`)).json;
    expect(list.items[0].state).toBe('ended');
    expect((await w.api('GET', '/api/background/count')).json).toEqual({ bg: 0, holds: [] });
    expect(w.rows(id, 'bg_ended')).toHaveLength(1);
  });

  it('the routes need the token', async () => {
    const w = await bootLoop([]);
    for (const [m, u] of [['GET', '/api/background'], ['GET', '/api/background/count'], ['POST', '/api/background/b1/stop'], ['POST', '/api/holds/computer/stop']] as const) {
      expect((await w.api(m, u, { auth: false })).status, u).toBe(401);
    }
  });

  it('a busy chat shows waking', async () => {
    const w = await bootLoop([{ text: 'SLOW', hangMs: 1500 }]);
    const id = await w.session();
    await w.say(id, 'go');
    await new Promise((r) => setTimeout(r, 300));
    expect((await w.api('GET', `/api/background?session=${id}`)).json.waking).toBe(true);
    await w.settled(id, 1);
    expect((await w.api('GET', `/api/background?session=${id}`)).json.waking).toBe(false);
  });

  it('closing the server closes the browser', async () => {
    const w = await bootLoop([]);
    vi.mocked(closeBrowser).mockClear();
    await w.srv.close();
    expect(closeBrowser).toHaveBeenCalledTimes(1);
  });
});
