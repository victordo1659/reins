// W49 T9: a model call or a tool call with no output shows "No output for N s" on the chat, Stop works, and a long silence stops a tool call and tells the agent.
// The real loop on the fake Messages server; the thresholds are the settings silence.showSecs and silence.stopSecs, set to 1 s and 3 s here.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { shellToolName } from '../src/loop/tools.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });
const win = process.platform === 'win32';
const SHELL = shellToolName(process.platform);
afterEach(async () => { await cleanup(); });

type World = Awaited<ReturnType<typeof bootLoop>>;
const watchRows = (w: World, id: string) => w.rows(id, 'watch').map((r) => r.data as { kind: string; key: string; what: string; words: string; since?: number });

async function boot(turns: Parameters<typeof bootLoop>[0], show = 1, stop = 3) {
  const w = await bootLoop(turns);
  w.store.putSetting('autoApprove', true);
  w.store.putSetting('silence.showSecs', show);
  w.store.putSetting('silence.stopSecs', stop);
  return { w, id: await w.session() };
}

describe('silence is told', () => {
  it('a model call with no bytes: the live line appears, Stop ends it, and the line is closed', async () => {
    const { w, id } = await boot([{ text: 'late', hangMs: 60_000 }], 1, 0);
    await w.say(id, 'go');
    await until(() => watchRows(w, id).some((r) => r.kind === 'silent'), 15_000);
    const silent = watchRows(w, id).find((r) => r.kind === 'silent')!;
    expect(silent.words).toMatch(/^No output for \d+ s$/);
    expect(silent.what).toMatch(/model/i);
    expect(typeof silent.since).toBe('number');
    expect((await w.card(id, '', 'stop')).status).toBe(200);
    await w.settled(id, 1, 20_000);
    expect(watchRows(w, id).at(-1)).toMatchObject({ kind: 'resumed', key: silent.key });
  });

  it('a shell command with no output: the live line, then Reins stops it and the agent reads that in the result', async () => {
    const dir = tmpDir();
    const script = path.join(dir, 'quiet.mjs');
    fs.writeFileSync(script, 'setInterval(() => {}, 1000);');
    const command = `${win ? '& ' : ''}'${process.execPath}' '${script}'`;
    const { w, id } = await boot([{ tools: [{ name: SHELL, input: { command } }], text: 'told' }]);
    await w.say(id, 'go');
    await w.settled(id, 1, 40_000);
    const rows = watchRows(w, id);
    expect(rows.map((r) => r.kind)).toEqual(['silent', 'stopped']);
    expect(rows[0]!.words).toMatch(/^No output for \d+ s$/);
    const last = JSON.stringify(w.fake.requests.at(-1));
    expect(last).toContain('was stopped by Reins: it gave no output for');
  });

  it('output that keeps coming shows no line', async () => {
    const dir = tmpDir();
    const script = path.join(dir, 'chatty.mjs');
    fs.writeFileSync(script, "let n = 0; const t = setInterval(() => { console.log('tick ' + ++n); if (n === 5) { clearInterval(t); } }, 400);");
    const command = `${win ? '& ' : ''}'${process.execPath}' '${script}'`;
    const { w, id } = await boot([{ tools: [{ name: SHELL, input: { command } }], text: 'done' }], 2, 6);
    await w.say(id, 'go');
    await w.settled(id, 1, 40_000);
    expect(watchRows(w, id)).toEqual([]);
  });
});
