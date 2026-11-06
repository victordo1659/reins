// W4 E1: a chat run ends and the server drafts a playbook from it; the user approves; the file is a playbook the workflow list shows.
// A real server over the fake engine and the fake memory backend: it needs no Knowl, so it always runs.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Draft } from '../src/growth-types.js';
import { boot, cleanup } from './http-helpers.js';
import { until } from './helpers.js';
import { fakeMemory } from './memory-fake.js';

afterEach(cleanup);

const TURN = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
// a command in backticks, then `passes` (the cmd condition): it needs nothing on PATH and puts its command into commandResults
const tick = String.fromCharCode(96);
const arg = tick + JSON.stringify(process.execPath) + ' -e "process.exit(0)"' + tick + ' passes';
const q = (cwd: string) => encodeURIComponent(cwd);

describe('a finished chat run becomes a playbook draft', () => {
  it('the draft row appears, the list has it, approve writes the file, the workflow list shows it, a second decide is 409', async () => {
    const w = await boot([TURN, TURN, TURN], { memory: fakeMemory().factory });
    const id = await w.session();
    expect((await w.say(id, 'export the report', [{ tag: 'repeat', arg }])).status).toBe(200);
    await until(() => w.rows(id, 'receipt').length > 0, 60_000);
    await until(() => w.rows(id, 'draft').length > 0, 30_000);

    const row = w.rows(id, 'draft')[0]!.data as { id: string; what: string; by: string; title: string };
    expect(w.rows(id, 'draft')).toHaveLength(1);
    expect(row).toMatchObject({ what: 'workflow', by: 'auto' });
    expect(row.id).toMatch(/^d_[0-9a-f]{8}$/);

    const list = await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`);
    expect(list.status).toBe(200);
    const mine = (list.json.drafts as Draft[]).find((d) => d.id === row.id);
    expect(mine, list.text).toMatchObject({ state: 'open', by: 'auto', sessionId: id, body: { what: 'workflow' } });
    const name = (mine!.body as { name: string }).name;

    const ok = await w.api('POST', `/api/drafts/${row.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.draft.state).toBe('approved');
    const file = path.join(w.cwd, '.reins', 'workflows', `${name}.reins.md`);
    expect(fs.existsSync(file)).toBe(true);

    const wf = await w.api('GET', `/api/workflows?cwd=${q(w.cwd)}`);
    expect(wf.status).toBe(200);
    const found = (wf.json.workflows as Array<{ name: string; diagnostics?: Array<{ severity?: string; level?: string }> }>).find((x) => x.name === name);
    expect(found, wf.text).toBeDefined();
    expect((found!.diagnostics ?? []).filter((d) => (d.severity ?? d.level) === 'error')).toEqual([]);

    const again = await w.api('POST', `/api/drafts/${row.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(again.status).toBe(409);
  });
});
