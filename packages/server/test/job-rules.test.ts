// The opt-in `job-rules` block against the real server (HTTP, restart from disk) and the real `reins run`: one app-controlled preview gate, one protected action.
// Each case counts the starts of the action in a log file the action itself writes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { startRunCli } from '../src/run-cli.js';
import { openStore } from '../src/store.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, tmpDir, type LoopWorld } from './http-helpers.js';
import { cleanupAll, fakeHome, loopEngines } from './cli-fake.js';
import { until } from './helpers.js';

const head = '---\nreins: 1\nname: job-rules\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n';
const flow = head + '## job-rules\nid: preview\nrules: rules.txt\ninputs: cue.txt, ref.txt\npreview: preview.txt\ncheck: node check.cjs\naction: node launch.cjs\n';

afterEach(async () => { await cleanup(); await cleanupAll(); });

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } })();
if (!hasFfmpeg) console.warn('ffmpeg is not on PATH: the sound checks on real files were not run.');

/** The staged job in `cwd`: rules, two inputs, the preview, a checker that wants `frame` in the cue, and an action that logs the cue it started with. */
function stage(cwd: string, text = flow) {
  const w = (n: string, c: string) => fs.writeFileSync(path.join(cwd, n), c);
  w('flow.reins.md', text);
  w('rules.txt', 'cards start on the cue');
  w('cue.txt', 'frame 267');
  w('ref.txt', 'reference v1');
  w('preview.txt', 'preview v1');
  w('check.cjs', "const fs = require('node:fs'); process.exit(fs.readFileSync('cue.txt', 'utf8').includes('frame') ? 0 : 1);");
  w('launch.cjs', `
    const fs = require('node:fs');
    fs.appendFileSync('starts.log', fs.readFileSync('cue.txt', 'utf8') + '\\n');
    while (fs.existsSync('hold.txt')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    if (fs.existsSync('fail.txt')) process.exit(3);
  `);
  return { file: path.join(cwd, 'flow.reins.md'), at: (n: string) => path.join(cwd, n), starts: () => (fs.existsSync(path.join(cwd, 'starts.log')) ? fs.readFileSync(path.join(cwd, 'starts.log'), 'utf8') : '') };
}

async function start(w: LoopWorld, file: string) {
  const id = await w.session();
  expect((await w.post(id, 'run', { path: file })).status).toBe(200);
  expect((await w.answer(id, (await askedQuestion(w.store, id, 'trust')).id, 'y')).status).toBe(200);
  return id;
}
const gates = (w: LoopWorld, id: string) => openQuestions(w.store.readLog(id)).filter((q) => q.kind === 'gate');
const refused = (w: LoopWorld, id: string) => w.rows(id, 'jobrules_refused').map((r) => (r.data as { why: string }).why);

describe('job-rules block (real server)', () => {
  /** A job whose preview is a film with a tone at 0.5 to 0.7 s and 2.0 to 2.2 s, and a rule that wants sound at each cue of cue.json. */
  function stageSound(cwd: string, seconds: number[]) {
    const s = stage(cwd, flow.replace('rules: rules.txt', 'rules: rules.json').replace('inputs: cue.txt, ref.txt', 'inputs: cue.json, cue.txt').replace('preview: preview.txt', 'preview: final.mp4'));
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=s=64x64:r=30:d=4', '-f', 'lavfi', '-i', "aevalsrc='0.125*sin(2*PI*1000*t)*(between(t,0.5,0.7)+between(t,2,2.2))':s=48000:d=4", '-c:v', 'mpeg4', '-c:a', 'aac', s.at('final.mp4')], { windowsHide: true });
    fs.writeFileSync(s.at('cue.json'), JSON.stringify(seconds.map((start) => ({ start }))));
    fs.writeFileSync(s.at('rules.json'), JSON.stringify([{ id: 'whoosh', instruction: 'Each card has its whoosh', appliesTo: ['Sound'], check: { heard: 'final.mp4', cues: { file: 'cue.json', at: 'start' }, fps: 30, within: 3 } }]));
    return s;
  }

  it.skipIf(!hasFfmpeg)('listens to the preview itself, shows the verdict on the gate and starts the action after approval', async () => {
    const w = await bootLoop();
    const s = stageSound(w.cwd, [0.6, 2.1]);
    const id = await start(w, s.file);
    const q = await askedQuestion(w.store, id, 'gate');
    expect(JSON.stringify(w.store.readLog(id))).toContain('Passed: sound at all 2 cues in final.mp4');
    expect((await w.answer(id, q.id, 'approve')).status).toBe(200);
    await expect.poll(() => w.rows(id, 'run_finished').length, { timeout: 15_000 }).toBe(1);
    expect(s.starts()).toBe('frame 267\n');
  }, 60_000);

  it.skipIf(!hasFfmpeg)('blocks without a question when a cue has no sound in the preview', async () => {
    const w = await bootLoop();
    const s = stageSound(w.cwd, [0.6, 1.2]);
    const id = await start(w, s.file);
    await expect.poll(() => refused(w, id), { timeout: 15_000 }).toEqual(['Required rule check did not pass.']);
    const log = JSON.stringify(w.store.loadRun(w.rows(id, 'run_started')[0]!.runId!)!.snapshot);   // the held run keeps the card's words
    expect(log).toContain('Failed: frame 36 in final.mp4 is under the floor');
    expect(log).toContain('Action blocked');
    expect(gates(w, id)).toHaveLength(0);
    expect(s.starts()).toBe('');
  }, 60_000);

  it('hands two read-only workers only their named rules, then rejects a mismatched assembled cue despite both replies', async () => {
    const w = await bootLoop([{ text: 'Scene looks good.' }, { text: 'Sound looks good.' }]);
    const rules = { shared: 'CARD-HIT-SAME-FRAME', scene: 'SCENE-LIGHTING-REFERENCE', sound: 'SOUND-NO-HARSH-PEAKS' };
    for (const [name, body] of Object.entries(rules)) {
      const dir = path.join(w.cwd, '.agents', 'skills', name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Rules for ${name}.\n---\n${body}\n`);
    }
    const s = stage(w.cwd, head + [
      '## subagent Scene\nmode: read-only\nskills: scene, shared\n> Inspect ref.txt and propose the card placement.',
      '## subagent Sound\nmode: read-only\nskills: sound, shared\n> Inspect cue.txt and propose the hit placement.',
      flow.slice(head.length),
    ].join('\n\n'));
    fs.writeFileSync(s.at('cue.txt'), '{"card":267,"hit":297}');
    fs.writeFileSync(s.at('check.cjs'), "const {card, hit} = JSON.parse(require('node:fs').readFileSync('cue.txt')); process.exit(Number(card !== hit));");
    const id = await start(w, s.file);
    await expect.poll(() => refused(w, id), { timeout: 15_000 }).toEqual([expect.stringContaining('check failed')]);
    const [scene, sound] = w.fake.requests.map(r => JSON.stringify(r.body.messages));
    expect(scene).toContain(rules.scene);
    expect(scene).toContain(rules.shared);
    expect(scene).not.toContain(rules.sound);
    expect(sound).toContain(rules.sound);
    expect(sound).toContain(rules.shared);
    expect(sound).not.toContain(rules.scene);
    expect(gates(w, id)).toHaveLength(0);
    expect(s.starts()).toBe('');
  }, 45_000);

  it('sends each worker the rules.json rules that apply to it, by its title, with no skill to write', async () => {
    const w = await bootLoop([{ text: 'Scene ok.' }, { text: 'Sound ok.' }]);
    const s = stage(w.cwd, head + [
      '## subagent Scene\nmode: read-only\nrules: rules.json\n> Place the card.',
      '## subagent Sound\nmode: read-only\nrules: rules.json\n> Place the hit.',
      flow.slice(head.length),
    ].join('\n\n'));
    fs.writeFileSync(s.at('rules.json'), JSON.stringify([
      { id: 'scare', instruction: 'SHOW-CARD-ON-SCARE', appliesTo: ['Scene', 'Sound'] },
      { id: 'light', instruction: 'MATCH-REF-LIGHTING', appliesTo: ['scene'] },
      { id: 'peaks', instruction: 'NO-HARSH-PEAKS', appliesTo: ['Sound'] },
    ]));
    fs.writeFileSync(s.at('cue.txt'), '{"card":267,"hit":297}');
    fs.writeFileSync(s.at('check.cjs'), 'process.exit(1);');
    const id = await start(w, s.file);
    await expect.poll(() => w.fake.requests.length, { timeout: 15_000 }).toBe(2);
    const [scene, sound] = w.fake.requests.map(r => JSON.stringify(r.body.messages));
    expect(scene).toContain('SHOW-CARD-ON-SCARE');
    expect(scene).toContain('MATCH-REF-LIGHTING');
    expect(scene).not.toContain('NO-HARSH-PEAKS');
    expect(sound).toContain('SHOW-CARD-ON-SCARE');
    expect(sound).toContain('NO-HARSH-PEAKS');
    expect(sound).not.toContain('MATCH-REF-LIGHTING');
    expect(w.rows(id, 'subagent_started').map(r => (r.data as { rules?: string }).rules)).toEqual(['scare, light', 'scare, peaks']);
    expect(s.starts()).toBe('');
  }, 45_000);

  it('tells a worker plainly when its rule file cannot be read, and logs no rules for it', async () => {
    const w = await bootLoop([{ text: 'ok' }]);
    const s = stage(w.cwd, head + ['## subagent Scene\nmode: read-only\nrules: gone.json\n> Place the card.', flow.slice(head.length)].join('\n\n'));
    fs.writeFileSync(s.at('check.cjs'), 'process.exit(1);');
    await start(w, s.file);
    await expect.poll(() => w.fake.requests.length, { timeout: 15_000 }).toBe(1);
    expect(JSON.stringify(w.fake.requests[0]!.body.messages)).toContain('Cannot read rules from gone.json');
  }, 45_000);

  it('asks about a real-sized job: three staged inputs in a stage folder are not over the revision limit', async () => {
    const w = await bootLoop();
    const long = flow.replace('inputs: cue.txt, ref.txt', 'inputs: stage/props_vi.json, stage/cues.json, stage/mix_vi.wav, cue.txt, ref.txt').replace('rules: rules.txt', 'rules: stage/rules.json');
    const s = stage(w.cwd, long);
    fs.mkdirSync(s.at('stage'));
    for (const f of ['props_vi.json', 'cues.json', 'mix_vi.wav']) fs.writeFileSync(s.at(`stage/${f}`), f);
    fs.writeFileSync(s.at('stage/rules.json'), JSON.stringify([{ id: 'scare', instruction: 'Show the card on the scare', appliesTo: ['Scene'] }]));
    const id = await start(w, s.file);
    const q = await askedQuestion(w.store, id, 'gate');
    expect(q.detail).toMatch(/stage\/mix_vi\.wav=\S+ .*revision=[a-f0-9]{64}$/);
    expect(refused(w, id)).toEqual([]);
  }, 45_000);

  it('shows the pinned revision, starts the action once after approval, and spends the approval before it runs', async () => {
    const w = await bootLoop();
    const s = stage(w.cwd);
    fs.writeFileSync(s.at('hold.txt'), '');
    const id = await start(w, s.file);
    const q = await askedQuestion(w.store, id, 'gate');
    expect(q.human).toBe(true);
    expect(q.detail).toMatch(/rules=\S+ .*cue\.txt=\S+ .*ref\.txt=\S+ .*preview=\S+ .*action=\S+/);
    expect((await w.answer(id, q.id, 'approve')).status).toBe(200);
    await expect.poll(s.starts, { timeout: 15_000 }).toBe('frame 267\n');
    // The action is still running: the approval is already recorded as spent in the saved run.
    const runId = w.rows(id, 'run_started')[0]!.runId!;
    const snap = w.store.loadRun(runId)!.snapshot;
    expect((snap as { approved?: unknown }).approved ?? {}).toEqual({});
    expect(snap.events.some((e) => e.type === 'jobrules_started')).toBe(true);
    fs.rmSync(s.at('hold.txt'));
    await expect.poll(() => w.rows(id, 'run_finished').length, { timeout: 15_000 }).toBe(1);
    expect(s.starts()).toBe('frame 267\n');
  }, 45_000);

  it('refuses a cue changed while the question waits, names it, and asks again about the new revision', async () => {
    const w = await bootLoop();
    const s = stage(w.cwd);
    const id = await start(w, s.file);
    const first = await askedQuestion(w.store, id, 'gate');
    fs.writeFileSync(s.at('cue.txt'), 'frame 297');
    expect((await w.answer(id, first.id, 'approve')).status).toBe(200);
    await expect.poll(() => gates(w, id).find((q) => q.id !== first.id) !== undefined, { timeout: 15_000 }).toBe(true);
    expect(s.starts()).toBe('');
    expect(refused(w, id)).toHaveLength(1);
    expect(refused(w, id)[0]).toContain('cue.txt');
    const second = gates(w, id).find((q) => q.id !== first.id)!;
    expect(second.detail).not.toBe(first.detail);
    expect((await w.answer(id, second.id, 'approve')).status).toBe(200);
    await expect.poll(() => w.rows(id, 'run_finished').length, { timeout: 15_000 }).toBe(1);
    expect(s.starts()).toBe('frame 297\n');
  }, 45_000);

  it.each([{ changed: true }, { changed: false }])('after a restart the old question is dead and the pin still holds (cue changed: $changed)', async ({ changed }) => {
    const db = path.join(tmpDir(), 'reins.db');
    const dir = tmpDir();
    const a = await bootLoop([], { dir, store: openStore(db) });
    const s = stage(a.cwd);
    const id = await start(a, s.file);
    const old = await askedQuestion(a.store, id, 'gate');
    const runId = a.rows(id, 'run_started')[0]!.runId!;
    await a.srv.close();
    a.store.close();

    const b = await bootLoop([], { dir, store: openStore(db), provider: a.fake });
    expect((await b.post(id, 'resume', { runId })).status).toBe(200);
    const fresh = await askedQuestion(b.store, id, 'gate');
    expect(fresh.id).not.toBe(old.id);
    expect(fresh.detail).toBe(old.detail);
    expect((await b.answer(id, old.id, 'approve')).status).not.toBe(200);
    expect(s.starts()).toBe('');
    if (changed) fs.writeFileSync(s.at('ref.txt'), 'reference v2');
    expect((await b.answer(id, fresh.id, 'approve')).status).toBe(200);
    if (changed) {
      await expect.poll(() => gates(b, id).find((q) => q.id !== fresh.id && q.id !== old.id) !== undefined, { timeout: 15_000 }).toBe(true);
      expect(s.starts()).toBe('');
      expect(refused(b, id)[0]).toContain('ref.txt');
    } else {
      await expect.poll(() => b.rows(id, 'run_finished').length, { timeout: 15_000 }).toBe(1);
      expect(s.starts()).toBe('frame 267\n');
    }
  }, 60_000);

  it('rechecks after restoring the checkpoint saved at approval, before dispatch', async () => {
    const db = path.join(tmpDir(), 'reins.db');
    const dir = tmpDir();
    const store = openStore(db);
    const save = store.saveSnapshot.bind(store);
    let approved: Parameters<typeof save>[1] | undefined;
    store.saveSnapshot = (rid, snap) => {
      save(rid, snap);
      if (!approved && snap.approved?.preview) {
        approved = structuredClone(snap);
        throw new Error('simulated interruption after saving approval');
      }
    };
    const a = await bootLoop([], { dir, store });
    const s = stage(a.cwd);
    const id = await start(a, s.file);
    const q = await askedQuestion(store, id, 'gate');
    expect(q.detail).toMatch(/revision=[a-f0-9]{64}$/);
    const runId = a.rows(id, 'run_started')[0]!.runId!;
    await a.answer(id, q.id, 'approve');
    await expect.poll(() => approved?.approved?.preview).toBe(q.detail);
    await a.srv.close();
    expect(s.starts()).toBe('');
    save(runId, approved!);
    store.close();

    fs.writeFileSync(s.at('cue.txt'), 'frame 297');
    const b = await bootLoop([], { dir, store: openStore(db), provider: a.fake });
    expect((await b.post(id, 'resume', { runId })).status).toBe(200);
    const resumed = await askedQuestion(b.store, id, 'resume');
    expect((await b.answer(id, resumed.id, 'resume')).status).toBe(200);
    await expect.poll(() => refused(b, id), { timeout: 15_000 }).toEqual([expect.stringContaining('cue.txt')]);
    expect(s.starts()).toBe('');
  }, 60_000);

  it('does not ask when an input is missing or the check fails, and says which', async () => {
    const w = await bootLoop();
    const s = stage(w.cwd);
    fs.rmSync(s.at('ref.txt'));
    const id = await start(w, s.file);
    await expect.poll(() => refused(w, id).length, { timeout: 15_000 }).toBe(1);
    expect(refused(w, id)[0]).toMatch(/missing.*ref\.txt/);
    expect(gates(w, id)).toHaveLength(0);
    expect(s.starts()).toBe('');

    const v = await bootLoop();
    const t = stage(v.cwd);
    fs.writeFileSync(t.at('cue.txt'), 'no cue here');
    const id2 = await start(v, t.file);
    await expect.poll(() => refused(v, id2).length, { timeout: 15_000 }).toBe(1);
    expect(refused(v, id2)[0]).toMatch(/check failed/);
    expect(gates(v, id2)).toHaveLength(0);
    expect(t.starts()).toBe('');
  }, 60_000);

  it('does not start the action a second time on Resume after a failed start: it asks again', async () => {
    const w = await bootLoop();
    const s = stage(w.cwd);
    fs.writeFileSync(s.at('fail.txt'), '');
    const id = await start(w, s.file);
    const q = await askedQuestion(w.store, id, 'gate');
    expect((await w.answer(id, q.id, 'approve')).status).toBe(200);
    const stopped = await askedQuestion(w.store, id, 'resume');
    expect(s.starts()).toBe('frame 267\n');
    fs.rmSync(s.at('fail.txt'));
    expect((await w.answer(id, stopped.id, 'resume')).status).toBe(200);
    await expect.poll(() => gates(w, id).find((g) => g.id !== q.id) !== undefined, { timeout: 15_000 }).toBe(true);
    expect(s.starts()).toBe('frame 267\n');
    expect(refused(w, id)[0]).toMatch(/no approval/);
  }, 45_000);

  it('leaves an ordinary gate as it was: no detail, not human-only, an empty approval event, nothing in the snapshot', async () => {
    const w = await bootLoop();
    fs.writeFileSync(path.join(w.cwd, 'plain.reins.md'), head + '## gate\nid: g\nuntil: you approve\n');
    const id = await start(w, path.join(w.cwd, 'plain.reins.md'));
    const q = await askedQuestion(w.store, id, 'gate');
    expect(q.human).toBeUndefined();
    expect(q.detail).toBeUndefined();
    expect(q.long).toBeUndefined();
    expect((await w.answer(id, q.id, 'approve')).status).toBe(200);
    await expect.poll(() => w.rows(id, 'run_finished').length, { timeout: 15_000 }).toBe(1);
    expect(w.rows(id, 'gate_approved').map((r) => r.data)).toEqual([{}]);
    expect(w.store.loadRun(w.rows(id, 'run_started')[0]!.runId!)!.snapshot).not.toHaveProperty('approved');
  }, 45_000);
});

describe('job-rules block (reins run)', () => {
  it('--yes does not approve the preview; a typed answer does, after the revision is printed', async () => {
    const f = await fakeHome([]);
    const s = stage(f.cwd);
    const { makeEngine } = await loopEngines(f);
    const input = new PassThrough();
    const output = new PassThrough();
    let text = '';
    output.setEncoding('utf8');
    output.on('data', (d: string) => { text += d; });
    const h = startRunCli({ file: s.file, store: openStore(':memory:'), yes: true, cwd: f.cwd, input, output, fullDetail: true, makeEngine });
    await until(() => /approve \/ changes <note> \/ stop/.test(text), 30_000);
    expect(text).not.toContain('approved (--yes)');
    expect(text).toMatch(/cue\.txt=\S+/);
    expect(s.starts()).toBe('');
    input.write('approve\n');
    const res = await h.done;
    expect(res.status).toBe('done');
    expect(s.starts()).toBe('frame 267\n');
  }, 60_000);
});
