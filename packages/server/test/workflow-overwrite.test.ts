// Saving a playbook over a file that changed on disk since it was opened: refused with plain words, and the person can still choose to overwrite.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootLoop, cleanup, request, tmpDir } from './http-helpers.js';
import { writeWorkflow } from '../src/workflow-files.js';

afterEach(cleanup);

const TEXT = '---\nreins: 1\nname: demo\nalways: []\n---\n\n## phase plan\n> Plan.\n';
const MINE = TEXT.replace('Plan.', 'Mine.');
const THEIRS = TEXT.replace('Plan.', 'Theirs.');

function world(text: string) {
  const cwd = tmpDir();
  const file = path.join(cwd, '.reins', 'workflows', 'demo.reins.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const save = (t: string, was?: string) => writeWorkflow(cwd, tmpDir(), file, t, false, undefined, undefined, was);
  return { cwd, file, save, disk: () => fs.readFileSync(file, 'utf8') };
}

describe('writeWorkflow with the text the editor opened', () => {
  it('a file that changed since is left alone (409); without that text it is overwritten', () => {
    const w = world(THEIRS);
    expect(w.save(MINE, TEXT)).toEqual({ status: 409, body: { error: 'This file changed on disk since you opened it.' } });
    expect(w.disk()).toBe(THEIRS);
    expect(w.save(MINE).status).toBe(200);
    expect(w.disk()).toBe(MINE);
  });

  it('an unchanged file saves, also when only its line ends differ', () => {
    for (const text of [TEXT, TEXT.replace(/\n/g, '\r\n')]) {
      const w = world(text);
      expect(w.save(MINE, TEXT).status).toBe(200);
      expect(w.disk()).toBe(MINE);
    }
  });

  it('a file that already holds the new text, or is gone, has nothing to lose', () => {
    const same = world(MINE);
    expect(same.save(MINE, TEXT).status).toBe(200);
    const gone = world(TEXT);
    fs.rmSync(gone.file);
    expect(gone.save(MINE, TEXT).status).toBe(200);
    expect(gone.disk()).toBe(MINE);
  });

  it('PUT passes the text on: 409 when the file changed, 400 when it is not text', async () => {
    const w = await bootLoop();
    const id = await w.session();
    const url = `/api/sessions/${id}/workflow`;
    const put = (body: unknown) => request(w.srv, 'PUT', url, { body });
    const p = '.reins/workflows/demo.reins.md';
    expect((await put({ path: p, text: TEXT })).status).toBe(200);
    fs.writeFileSync(path.join(w.cwd, p), THEIRS);
    expect((await put({ path: p, text: MINE, was: TEXT })).status).toBe(409);
    expect((await put({ path: p, text: MINE, was: 5 })).status).toBe(400);
    expect(fs.readFileSync(path.join(w.cwd, p), 'utf8')).toBe(THEIRS);
    expect((await put({ path: p, text: MINE })).status).toBe(200);
  }, 60_000);
});
