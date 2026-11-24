// W4 E1, W19: a chat run ends and the server drafts nothing by itself; the user saves it as a playbook, approves, and the file is a playbook the workflow list shows.
// A real server over the fake engine and the fake memory backend: it needs no Knowl, so it always runs.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Draft } from '../src/growth-types.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { until } from './helpers.js';
import { fakeMemory } from './memory-fake.js';

afterEach(cleanup);

const TURN = { text: 'ONE' };
// a command in backticks, then `passes` (the cmd condition): it needs nothing on PATH and puts its command into commandResults
const tick = String.fromCharCode(96);
const arg = tick + JSON.stringify(process.execPath) + ' -e "process.exit(0)"' + tick + ' passes';
const q = (cwd: string) => encodeURIComponent(cwd);

describe('a finished chat run does not become a playbook draft by itself', () => {
  it('a tagged run with a passing command logs a receipt and no draft row; Save as playbook makes the draft, approve writes the file, the workflow list shows it, a second decide is 409', async () => {
    const w = await bootLoop([TURN, TURN, TURN], { memory: fakeMemory().factory });
    const id = await w.session();
    expect((await w.say(id, 'export the report', [{ tag: 'repeat', arg }])).status).toBe(200);
    await until(() => w.rows(id, 'receipt').length > 0, 60_000);
    await new Promise((r) => setTimeout(r, 1000));   // a draft row, if one were coming, is logged right after the receipt
    expect(w.rows(id, 'draft')).toEqual([]);
    expect(((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.drafts as Draft[])).toEqual([]);

    const runId = w.rows(id, 'receipt')[0]!.runId!;
    const made = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId } });
    expect(made.status, made.text).toBe(200);
    const mine = made.json.draft as Draft;
    expect(mine).toMatchObject({ state: 'open', by: 'user', sessionId: id, body: { what: 'workflow' } });
    const name = (mine.body as { name: string }).name;

    const ok = await w.api('POST', `/api/drafts/${mine.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.draft.state).toBe('approved');
    const file = path.join(w.cwd, '.reins', 'workflows', `${name}.reins.md`);
    expect(fs.existsSync(file)).toBe(true);

    const wf = await w.api('GET', `/api/workflows?cwd=${q(w.cwd)}`);
    expect(wf.status).toBe(200);
    const found = (wf.json.workflows as Array<{ name: string; diagnostics?: Array<{ severity?: string; level?: string }> }>).find((x) => x.name === name);
    expect(found, wf.text).toBeDefined();
    expect((found!.diagnostics ?? []).filter((d) => (d.severity ?? d.level) === 'error')).toEqual([]);

    const again = await w.api('POST', `/api/drafts/${mine.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(again.status).toBe(409);
  });
});
