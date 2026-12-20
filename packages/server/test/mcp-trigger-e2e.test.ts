// W26 T6: a mod manifest's `triggers` reaches the agent end to end. An mcp-server mod with `triggers: [zorblax]` sits in a temp home (trusted like any
// user mod); a message with that word gets the hint and the `Suggested:` row naming one of its tools, and a message without it gets neither.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-fake.mjs', import.meta.url));
afterEach(cleanup);

function install(dir: string): void {
  const folder = path.join(dir, 'mods', 'zmcp');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'mod.json'), JSON.stringify({ reins: 1, id: 'zmcp', version: '1.0.0', order: 10, kind: 'mcp-server', label: 'Zmcp', command: `"${process.execPath}" "${FIXTURE}"`, triggers: ['zorblax'] }, null, 2));
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ zmcp: hashFiles(readFolder(folder, 'zmcp')) }));
}

describe('mod triggers reach the agent', () => {
  it('a trigger word in the message gets the hint and the Suggested row; an unrelated message gets neither', async () => {
    const dir = tmpDir();
    install(dir);
    const w = await bootLoop([{ text: 'ONE' }, { text: 'TWO' }], { dir });
    w.store.putSetting('suggest.onMessage', true);   // W49 F1: the keyword hint is off by default
    const id = await w.session();
    // The server starts when the chat opens; a suggestion only names tools of a server that is up.
    const up = async () => ((await w.api('GET', '/api/mods')).json.mods as Array<{ id: string; status?: { text?: string } }>).find((m) => m.id === 'zmcp')?.status?.text?.startsWith('Running');
    for (let i = 0; i < 300 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
    expect(await up()).toBe(true);

    expect((await w.say(id, 'please zorblax the report')).status).toBe(200);
    await w.settled(id, 1);
    const notes = w.rows(id, 'note').map((r) => (r.data as { text: string }).text).filter((t) => t.startsWith('Suggested:'));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^Suggested: .*\bmcp:mcp__zmcp__\w+/);
    // The hint rides on the user message of that turn.
    expect(JSON.stringify(w.fake.requests.at(-1)!.body)).toContain('mcp:mcp__zmcp__');

    expect((await w.say(id, 'thanks, looks good')).status).toBe(200);
    await w.settled(id, 2);
    expect(w.rows(id, 'note').filter((r) => String((r.data as { text: string }).text).startsWith('Suggested:'))).toHaveLength(1); // still the one
  }, 120_000);
});
