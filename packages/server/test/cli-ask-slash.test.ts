// W23 T6: `reins "/..."`: `/help` is read and printed before any chat is made; the other `/` words are posted as typed and the server resolves them.
// (Its own file: cli-ask.test.ts is CRLF and a second describe there would only repeat its helpers.)
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { openStore } from '../src/store.js';
import { cleanupAll, fakeHome, type FakeHome } from './cli-fake.js';

afterEach(cleanupAll);

const T = 60_000;

function reins(argv: string[], f: FakeHome) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: f.cwd, env: f.env });
  return { done, said };
}

const skill = (f: FakeHome, body: string) => {
  fs.mkdirSync(path.join(f.dir, 'skills', 'release-notes'), { recursive: true });
  fs.writeFileSync(path.join(f.dir, 'skills', 'release-notes', 'SKILL.md'), `---\nname: release-notes\ndescription: Write release notes\n---\n${body}\n`);
};
const modelRequests = (f: FakeHome) => f.fake.requests.filter((q) => q.path.endsWith('/v1/messages'));

describe('reins "/..."', () => {
  it('"/help" prints every item with its group, makes no chat and sends nothing to the model', async () => {
    const f = await fakeHome([{}]);
    skill(f, 'Body.');
    const r = reins(['/help'], f);
    expect(await r.done).toBe(0);
    expect(r.said.out).toMatch(/^\/stop\s+.*\[Chat\]$/m);
    expect(r.said.out).toMatch(/^\/release-notes\s+Write release notes\s+\[Skills\]$/m);
    expect(r.said.out).not.toContain('Cost:');
    const store = openStore(path.join(f.dir, 'reins.db'));
    try { expect(store.listSessions()).toHaveLength(0); } finally { store.close(); }
    expect(modelRequests(f)).toHaveLength(0);
  }, T);

  it('"/release-notes write them" posts the text as typed and the skill is attached', async () => {
    const f = await fakeHome([{}]);
    skill(f, 'SKILL-BODY-MARK');
    const r = reins(['/release-notes write them'], f);
    expect(await r.done).toBe(0);
    const sent = JSON.stringify(modelRequests(f).at(-1)?.body);
    expect(sent).toContain('SKILL-BODY-MARK');
    expect(sent).toContain('write them');
  }, T);

  it('an unknown /word prints the server words and exits 1', async () => {
    const f = await fakeHome([{}]);
    const r = reins(['/nope x'], f);
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('There is no command /nope.');
    expect(modelRequests(f)).toHaveLength(0);
  }, T);
});
