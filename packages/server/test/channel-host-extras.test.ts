// W39 T3: the rest of the channel host (commands, items, suggest, questions, media), in a real server with the toy channel mod.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { openStore, type Store } from '../src/store.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import type { ChannelHost } from '../src/mods/types.js';
import { shellToolName } from '../src/loop/tools.js';
import { askedQuestion, bootLoop, cleanup, tmpDir, type LoopBootOptions } from './http-helpers.js';
import { FAKE_PROVIDER, until } from './helpers.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 }); // a loaded machine: other builders run tests in this tree
afterEach(async () => { await cleanup(); });

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods', 'toy-channel');
const SHELL = shellToolName(process.platform);

async function boot(turns: Parameters<typeof bootLoop>[0] = [], o: LoopBootOptions = {}) {
  delete (globalThis as { __toyChannel?: unknown }).__toyChannel;
  const dir = o.dir ?? tmpDir();
  const folder = path.join(dir, 'mods', 'toy-channel');
  fs.cpSync(FIX, folder, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'toy-channel': hashFiles(readFolder(folder, 'toy-channel')) }));
  commandMod(dir, 'toy-other', 500, ['zz-other']);
  const w = await bootLoop(turns, { ...o, dir });
  const host = () => (globalThis as { __toyChannel?: { host: ChannelHost } }).__toyChannel!.host;
  // Any mod's Remove is a reload: this one is there for it, once.
  const reload = async () => {
    const r = await fetch(`http://127.0.0.1:${w.srv.port}/api/mods/toy-other`, { method: 'DELETE', headers: { authorization: `Bearer ${w.srv.token}` } });
    expect(r.status).toBe(200);
  };
  return { ...w, dir, host, reload };
}

const commandMod = (dir: string, id: string, order: number, names: string[]) => {
  const folder = path.join(dir, 'mods', id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'mod.json'), JSON.stringify({ reins: 1, id, kind: 'command', version: '1', label: id, order, commands: names.map((name) => ({ name, line: 'x', category: 'Chat', call: { action: 'compress' } })) }));
};

const playbook = (cwd: string, name: string) => {
  const folder = path.join(cwd, '.reins', 'workflows');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${name}.reins.md`);
  fs.writeFileSync(file, `---\nreins: 1\nname: ${name}\nbudget: { turns: 2, minutes: 5 }\nalways: []\n---\n\n## one\n> do it\n`);
  return file;
};

describe('commands and items', () => {
  it('commands() is the command mods in order; a new one shows after a reload and a disabled one goes', async () => {
    const dir = tmpDir();
    commandMod(dir, 'toy-late', 900, ['zz-late']);
    commandMod(dir, 'toy-early', 1, ['zz-early']);
    const w = await boot([], { dir });
    const names = () => w.host().commands().map((c) => c.name);
    expect(names()[0]).toBe('zz-early');
    expect(names().at(-1)).toBe('zz-late');
    expect(names()).toContain('effort');
    expect(w.host().commands()[0]).toEqual({ name: 'zz-early', line: 'x', category: 'Chat', call: { action: 'compress' } });
    commandMod(dir, 'toy-new', 901, ['zz-new']);
    fs.writeFileSync(path.join(dir, 'disabled-mods.json'), JSON.stringify(['toy-early']));
    await w.reload();
    expect(names().at(-1)).toBe('zz-new');
    expect(names()).not.toContain('zz-early');
  });

  it('items(cwd) is the app palette without its tags', async () => {
    const w = await boot();
    playbook(w.cwd, 'ship');
    const items = (await w.api('GET', `/api/palette?cwd=${encodeURIComponent(w.cwd)}`)).json.items as Array<{ name: string; chip?: string }>;
    expect(items.some((i) => i.chip === 'tags')).toBe(true);
    expect(items.map((i) => i.name)).toContain('ship');
    expect(w.host().items(w.cwd)).toEqual(items.filter((i) => i.chip !== 'tags'));
    expect(w.host().items('relative')).toEqual([]);
  });
});

describe('rows', () => {
  it('rows(chat, after) gives the logged rows; a rename is a settings row with the title (T8 reads both)', async () => {
    const w = await boot();
    const id = await w.session();
    expect(await w.host().act(id, 'settings', { title: 'renamed' })).toMatchObject({ ok: true });
    const rows = w.host().rows(id);
    const last = rows.at(-1)!;
    expect(last).toMatchObject({ type: 'settings', data: { title: 'renamed' } });
    expect(w.host().rows(id, last.seq)).toEqual([]);
    expect(w.host().rows(id, last.seq - 1)).toEqual([last]);
    expect(w.host().rows('000000000000')).toEqual([]);
  });
});

describe('suggest', () => {
  it('model: provider:model of installed providers, filtered, at most 25; effort: the chat provider levels; other args none', async () => {
    const models = ['fake-model', ...Array.from({ length: 30 }, (_, i) => `gp-${i}`)];
    const w = await boot([], { models });
    const file = path.join(w.dir, 'mods', FAKE_PROVIDER, 'mod.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] }));
    await w.reload();
    const id = await w.session();
    const gp = w.host().suggest(id, 'model', `${FAKE_PROVIDER}:GP`);
    expect(gp).toHaveLength(25);
    expect(gp[0]).toEqual({ label: `${FAKE_PROVIDER}:gp-0`, value: `${FAKE_PROVIDER}:gp-0` });
    expect(w.host().suggest(id, 'model', 'gp-29')).toEqual([{ label: `${FAKE_PROVIDER}:gp-29`, value: `${FAKE_PROVIDER}:gp-29` }]);
    expect(w.host().suggest(id, 'effort', '')).toEqual([{ label: 'Low', value: 'low' }, { label: 'High', value: 'high' }]);
    expect(w.host().suggest(id, 'effort', 'hi')).toEqual([{ label: 'High', value: 'high' }]);
    expect(w.host().suggest(id, 'task', '')).toEqual([]);
    expect(w.host().suggest('ffffffffffff', 'model', '')).toEqual([]);
  });

  it('the playbook command arg: the folder playbooks, the value is the path', async () => {
    const w = await boot();
    const ship = playbook(w.cwd, 'ship');
    playbook(w.cwd, 'test');
    const id = await w.session();
    const run = w.host().commands().find((c) => c.playbook === true)!;
    expect(w.host().suggest(id, run.arg!, 'shi')).toEqual([{ label: 'ship', value: ship }]);
    expect(w.host().suggest(id, run.arg!, '').map((c) => c.label)).toEqual(['ship', 'test']);
  });
});

describe('questions', () => {
  it('holds an open tool question with kind, prompt and detail, and is empty once answered', async () => {
    const w = await boot([{ tools: [{ name: SHELL, input: { command: 'echo hi' } }], text: 'done' }]);
    const id = await w.session();
    expect(w.host().questions(id)).toEqual([]);
    expect(await w.host().act(id, 'message', { text: 'run it' })).toMatchObject({ ok: true });
    const q = await askedQuestion(w.store, id, 'tool', 60_000);
    expect(w.host().questions(id)).toEqual([q]);
    expect(q).toMatchObject({ kind: 'tool', prompt: expect.any(String), detail: expect.any(String) });
    expect(await w.host().act(id, 'answer', { questionId: q.id, answer: 'y' })).toMatchObject({ ok: true });
    expect(w.host().questions(id)).toEqual([]);
    expect(w.host().questions('ffffffffffff')).toEqual([]);
    await w.settled(id, 1);
  });

  it('a bound gate carries human, also after a server restart', async () => {
    const db = path.join(tmpDir(), 'reins.db');
    const dir = tmpDir();
    const open = (): Store => openStore(db);
    const a = await boot([], { dir, store: open() });
    fs.writeFileSync(path.join(a.cwd, 'rules.txt'), 'cards start on the cue');
    fs.writeFileSync(path.join(a.cwd, 'cue.txt'), 'frame 267');
    fs.writeFileSync(path.join(a.cwd, 'preview.txt'), 'preview v1');
    const flow = path.join(a.cwd, 'flow.reins.md');
    fs.writeFileSync(flow, '---\nreins: 1\nname: job-rules\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## job-rules\nid: preview\nrules: rules.txt\ninputs: cue.txt\npreview: preview.txt\ncheck: node -e ""\naction: node -e ""\n');
    const id = await a.session();
    expect((await a.post(id, 'run', { path: flow })).status).toBe(200);
    expect((await a.answer(id, (await askedQuestion(a.store, id, 'trust', 60_000)).id, 'y')).status).toBe(200);
    const old = await askedQuestion(a.store, id, 'gate', 60_000);
    expect(a.host().questions(id)).toEqual([expect.objectContaining({ id: old.id, human: true, detail: old.detail })]);
    const runId = a.rows(id, 'run_started')[0]!.runId!;
    await a.srv.close();
    a.store.close();

    const b = await boot([], { dir, store: open(), provider: a.fake });
    expect(b.host().questions(id)).toEqual([]); // the restart closed the old one
    expect((await b.post(id, 'resume', { runId })).status).toBe(200);
    const fresh = await askedQuestion(b.store, id, 'gate', 60_000);
    await until(() => b.host().questions(id).length === 1);
    expect(b.host().questions(id)).toEqual([expect.objectContaining({ id: fresh.id, human: true })]);
  });
});

describe('media', () => {
  it('putMedia stores the bytes, act(message) sends them, readMedia gives them back; a bad sha rejects', async () => {
    const w = await boot([{ text: 'ONE' }]);
    const id = await w.session();
    const put = await w.host().putMedia(Readable.from([Buffer.from('hello')]), 'a.txt') as { sha: string; name: string; size: number; mime: string };
    expect(put).toEqual({ sha: expect.stringMatching(/^[0-9a-f]{64}$/), name: 'a.txt', size: 5, mime: expect.any(String) });
    expect(await w.host().act(id, 'message', { text: 'see', media: [{ sha: put.sha, name: put.name }] })).toMatchObject({ ok: true });
    expect((w.rows(id, 'message')[0]!.data as { media: Array<{ sha: string }> }).media[0]!.sha).toBe(put.sha);
    expect((await w.host().readMedia(put.sha)).toString()).toBe('hello');
    await expect(w.host().readMedia('../secrets.json')).rejects.toThrow('That is not a stored file.');
    const cut = new Readable({ read() { this.destroy(new Error(`no room in ${w.dir}`)); } });
    expect(await w.host().putMedia(cut, 'b.txt')).toEqual({ error: 'The file could not be stored.' });
    await w.settled(id, 1);
  });
});
