// W1 on the production path: a real server, the real loop on the fake Messages server, an Edit through the loop's before-tool seam.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { until } from './helpers.js';
import { bootLoop, cleanup, openStream } from './http-helpers.js';

afterEach(cleanup);

describe('W1 agent rows through the loop', () => {
  it('logs and streams agent_started, then agent_edit with the located lines', async () => {
    const w = await bootLoop([{ tools: [{ name: 'Edit', input: { file_path: 'migrations/0001.sql', old_string: 'create table uploads (id int);', new_string: 'create table uploads (id int, n int);' } }] }]);
    fs.mkdirSync(path.join(w.cwd, 'migrations'));
    fs.writeFileSync(path.join(w.cwd, 'migrations', '0001.sql'), '-- schema\n\ncreate table uploads (id int);\ncreate index i on uploads (id);\n');
    const id = await w.session();
    const stream = openStream(w.srv);
    await stream.ready;
    await w.say(id, 'add retries');
    await w.settled(id, 1);
    const types = w.rows(id).map((r) => r.type);
    expect(types).toContain('agent_started');
    expect(types.indexOf('agent_started')).toBeLessThan(types.indexOf('agent_edit'));
    const edit = w.rows(id, 'agent_edit')[0]!.data as Record<string, unknown>;
    expect(edit).toMatchObject({ file: 'migrations/0001.sql', kind: 'edit', from: 3, to: 3 });
    await until(() => stream.rows.some((r) => r.sessionId === id && r.type === 'agent_edit'));
    expect(stream.rows.some((r) => r.sessionId === id && r.type === 'agent_started')).toBe(true);
    // the engine rows hold the tool's own input; the agent rows carry the project-relative path only
    expect(JSON.stringify([...w.rows(id, 'agent_started'), ...w.rows(id, 'agent_edit')])).not.toContain(path.basename(w.cwd));
  });
});
