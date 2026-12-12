// LOCAL DEMO ONLY, not committed: the built app with a mart01 copy waiting on its Rules & checks card. Opens no window; the owner opens the printed one-time link.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { browserLoop } from './browser-loop.js';
import { askedQuestion, request, tmpDir } from './http-helpers.js';

const appDir = fileURLToPath(new URL('../../app/dist/', import.meta.url));
const SRC = 'C:/Users/Admin/AppData/Local/hermes/cache/scratch/reins-mart01-real/';
const CLIP = 'C:/Users/Admin/AppData/Local/hermes/cache/scratch/reins-mart01-probe/reins-excerpt.mp4';
const MINUTES = 60;

it.runIf(process.env.REINS_DEMO === '1')('demo', async () => {
  const { srv, store, cwd, engine } = await browserLoop([{ text: 'Scene: card placed on the scare beat, lighting matched to the reference.' }, { text: 'Sound: hit placed on each card.' }], { server: { appDir, catalogDir: path.join(tmpDir(), 'no-catalog') } });
  const put = (name: string, text: string) => fs.writeFileSync(path.join(cwd, name), text);
  fs.mkdirSync(path.join(cwd, 'stage'));
  for (const f of ['props_vi.json', 'cues.json']) fs.copyFileSync(SRC + f, path.join(cwd, 'stage', f));
  fs.copyFileSync(CLIP, path.join(cwd, 'stage', 'preview.mp4'));
  put('stage/rules.json', JSON.stringify([
    { id: 'scare-hit', instruction: 'Each rule card lands on its sound hit', appliesTo: ['Scene', 'Sound'],
      check: { each: { file: 'stage/props_vi.json', list: 'mcards', at: 'start' }, near: { file: 'stage/cues.json', where: { kind: 'state' }, at: 'start' }, fps: 30, within: 1 } },
    { id: 'lighting', instruction: 'Match the reference lighting: warm shelves, cold door', appliesTo: ['Scene'] },
    { id: 'peaks', instruction: 'No harsh audio peaks; the voice stays loudest', appliesTo: ['Sound'] },
  ]));
  put('render.cjs', "require('node:fs').appendFileSync('renders.txt', 'demo render ' + new Date().toISOString() + '\\n'); console.log('Demo only: nothing rendered or posted.');");
  put('mart01.reins.md', '---\nreins: 1\nname: mart01 render (demo copy)\nbudget: { turns: 10, minutes: 60 }\nalways: []\n---\n\n'
    + '## subagent Scene\nmode: read-only\nrules: stage/rules.json\n> Check the card placement and lighting against the staged files.\n\n'
    + '## subagent Sound\nmode: read-only\nrules: stage/rules.json\n> Check that each card has its sound hit.\n\n'
    + '## job-rules\nid: render\nrules: stage/rules.json\ninputs: stage/props_vi.json, stage/cues.json, render.cjs\npreview: stage/preview.mp4\naction: node render.cjs\n');
  const api = (url: string, body: unknown) => request(srv, 'POST', url, { body });
  const id = (await api('/api/sessions', { cwd, engine, title: 'mart01 render (demo copy)' })).json.id as string;
  await api(`/api/sessions/${id}/run`, { path: path.join(cwd, 'mart01.reins.md') });
  await api(`/api/sessions/${id}/answer`, { questionId: (await askedQuestion(store, id, 'trust')).id, answer: 'y' });
  await askedQuestion(store, id, 'gate');
  // A one-time link: the token stays out of chat and logs; the first visit is redirected to the app, then the link is dead.
  const nonce = `/${randomUUID()}`;
  const relay = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== nonce) { res.writeHead(404).end(); return; }
    res.writeHead(302, { Location: `${srv.url}&s=${encodeURIComponent(id)}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
    relay.close();
  });
  await new Promise<void>((r) => relay.listen(0, '127.0.0.1', () => r()));
  fs.writeFileSync(process.env.REINS_DEMO_LINK!, `http://127.0.0.1:${(relay.address() as { port: number }).port}${nonce}\n`);
  console.log(`DEMO READY folder=${cwd}`);
  await new Promise((r) => setTimeout(r, MINUTES * 60_000));
}, (MINUTES + 2) * 60_000);
