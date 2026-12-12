// Characterization of the ordinary gate. A future revision-bound gate must behave differently.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openStore } from '../src/store.js';
import { askedQuestion, bootLoop, cleanup, tmpDir } from './http-helpers.js';

const workflow = '---\nreins: 1\nname: render-trace\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## gate\nid: preview\nuntil: you approve\n\n## run `node launch.cjs`\n';

afterEach(cleanup);

it.each([
  { changed: false, guarded: false, starts: 'frame 267\n' },
  { changed: true, guarded: false, starts: 'frame 297\n' },
  { changed: false, guarded: true, starts: 'frame 267\n' },
  { changed: true, guarded: true, starts: null },
])('app gate after restart (cue changed: $changed, fixture dispatch check: $guarded)', async ({ changed, guarded, starts }) => {
  const db = path.join(tmpDir(), 'reins.db');
  const dir = tmpDir();
  const first = await bootLoop([], { dir, store: openStore(db) });
  const id = await first.session();
  const playbook = path.join(first.cwd, 'trace.reins.md');
  const cue = path.join(first.cwd, 'cue.txt');
  const log = path.join(first.cwd, 'starts.log');
  fs.writeFileSync(playbook, workflow);
  fs.writeFileSync(cue, 'frame 267');
  // The fixture records what the pending card represents; this is not yet a Reins approval record.
  fs.writeFileSync(path.join(first.cwd, 'launch.cjs'), `
    const fs = require('node:fs');
    const cue = fs.readFileSync('cue.txt', 'utf8');
    if (${guarded} && cue !== fs.readFileSync('preview.txt', 'utf8')) {
      fs.writeFileSync('blocked.txt', 'cue changed');
    } else {
      fs.appendFileSync('starts.log', cue + '\\n');
    }
  `);
  expect((await first.post(id, 'run', { path: playbook })).status).toBe(200);
  expect((await first.answer(id, (await askedQuestion(first.store, id, 'trust')).id, 'y')).status).toBe(200);
  const original = await askedQuestion(first.store, id, 'gate');
  const runId = first.rows(id, 'run_started')[0]!.runId!;
  await first.srv.close();
  first.store.close();

  const second = await bootLoop([], { dir, store: openStore(db), provider: first.fake });
  expect((await second.post(id, 'resume', { runId })).status).toBe(200);
  const resumed = await askedQuestion(second.store, id, 'gate');
  expect(resumed.id).not.toBe(original.id);
  expect(fs.existsSync(log)).toBe(false);
  expect((await second.answer(id, original.id, 'approve')).status).not.toBe(200);
  fs.writeFileSync(path.join(first.cwd, 'preview.txt'), fs.readFileSync(cue));
  if (changed) fs.writeFileSync(cue, 'frame 297');
  expect((await second.answer(id, resumed.id, 'approve')).status).toBe(200);
  await expect.poll(() => second.rows(id, 'run_finished').length, { timeout: 15_000 }).toBe(1);
  if (starts === null) {
    expect(fs.existsSync(log)).toBe(false);
    expect(fs.readFileSync(path.join(first.cwd, 'blocked.txt'), 'utf8')).toBe('cue changed');
  } else {
    expect(fs.readFileSync(log, 'utf8')).toBe(starts);
  }
}, 45_000);
