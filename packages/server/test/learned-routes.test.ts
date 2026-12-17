// W40 T6: the learned routes, `/learned`, the one Undo path, a command's message and the Learning settings.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendLine, newId, readLines, type LearnLine } from '../src/learn-log.js';
import { shaOf } from '../src/skill-undo.js';
import { bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';

afterEach(cleanup);

const RULE = 'Use pnpm, not npm.';
const rulesOf = (w: LoopWorld) => fs.readFileSync(path.join(w.dir, 'USER.md'), 'utf8');
const notes = (w: LoopWorld, id: string) => w.rows(id, 'note').map((r) => r.data as { text: string; undid?: number });
const note = (w: LoopWorld, id: string, data: Record<string, unknown>) => w.store.appendLog(id, { type: 'note', data }).seq;
const change = (w: LoopWorld, l: Partial<LearnLine> & Pick<LearnLine, 'kind' | 'what' | 'chat' | 'undo'>): string => {
  const line: LearnLine = { v: 1, id: newId(), at: Date.now(), by: 'learn', why: { signal: 'model', quote: 'no man, pnpm not npm' }, ...l };
  appendLine(w.dir, line);
  return line.id;
};
/** A rule in About you, its log line and its chat line. */
function ruleLine(w: LoopWorld, session: string) {
  fs.writeFileSync(path.join(w.dir, 'USER.md'), `- ${RULE}\n`);
  const seq = note(w, session, { text: 'Learned a rule.' });
  const id = change(w, { kind: 'memory', what: `a rule in About you: "${RULE}"`, chat: { session, seq }, undo: { target: 'user', op: 'add', text: RULE } });
  return { id, seq };
}
/** A home skill patched from `old` to `new`, with its backup, note row and (when `learn`) log line. */
function skillLine(w: LoopWorld, session: string, name: string, learn = true) {
  const file = path.join(w.dir, 'skills', name, 'SKILL.md');
  const backup = path.join(w.dir, 'skill-undo', name, '1-SKILL.md');
  const text = (body: string) => `---\nname: ${name}\ndescription: d\n---\n${body}\n`;
  for (const f of [file, backup]) fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(backup, text('old'));
  fs.writeFileSync(file, text('new'));
  const row = { skill: name, action: 'patch', file: 'SKILL.md', backup, sha: shaOf(text('new')) };
  const id = learn ? newId() : undefined;
  const seq = note(w, session, { text: 'Saved skill', ...row, ...(id ? { learn: id } : {}) });
  if (id) appendLine(w.dir, { v: 1, id, at: Date.now(), kind: 'skill', by: 'agent', what: `a fix to the skill ${name} (SKILL.md)`, chat: { session, seq }, undo: row });
  return { id: id!, seq, file, old: text('old') };
}

describe('GET and POST /api/learned', () => {
  it('lists newest first with code, undone and undoable', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const first = ruleLine(w, s);
    const second = change(w, { kind: 'knowl', what: 'a Knowl note', chat: { session: s, seq: 1 }, undo: null, by: 'agent' });
    appendLine(w.dir, { v: 1, undid: first.id, at: 5 });
    const r = await w.api('GET', '/api/learned');
    expect(r.status).toBe(200);
    expect(r.json.changes.map((c: any) => [c.id, c.code, c.undone, c.undoable])).toEqual([[second, second.slice(2, 6), undefined, false], [first.id, first.id.slice(2, 6), 5, true]]);
    expect((await w.api('GET', '/api/learned?limit=1')).json.changes).toHaveLength(1);
  });

  it('undoes a memory line and says so in the chat it came from', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const { id, seq } = ruleLine(w, s);
    const r = await w.api('POST', `/api/learned/${id}/undo`);
    expect(r.status).toBe(200);
    expect(r.json.undone).toContain('Undone: a rule in About you');
    expect(rulesOf(w)).not.toContain(RULE);
    expect(notes(w, s).at(-1)).toEqual({ text: r.json.undone, undid: seq });
    const again = await w.api('POST', `/api/learned/${id}/undo`);
    expect([again.status, again.json.error]).toEqual([409, 'This change is undone already.']);
  });

  it('undoes a skill line, and refuses a changed file with its words', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const a = skillLine(w, s, 'release-notes');
    fs.appendFileSync(a.file, 'edited by hand\n');
    const no = await w.api('POST', `/api/learned/${a.id}/undo`);
    expect([no.status, no.json.error]).toEqual([409, 'The file changed after the save, so it was left as it is.']);
    const b = skillLine(w, s, 'other-skill');
    expect((await w.api('POST', `/api/learned/${b.id}/undo`)).status).toBe(200);
    expect(fs.readFileSync(b.file, 'utf8')).toBe(b.old);
  });
});

describe('the chat skill line', () => {
  it('with learn goes through the one undo path', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const a = skillLine(w, s, 'release-notes');
    const r = await w.api('POST', `/api/sessions/${s}/skill`, { body: { seq: a.seq } });
    expect(r.status).toBe(200);
    expect(r.json.undone).toBe('Undone: a fix to the skill release-notes (SKILL.md).');
    expect(fs.readFileSync(a.file, 'utf8')).toBe(a.old);
    expect(readLines(w.dir).filter((l) => 'undid' in l)).toMatchObject([{ undid: a.id }]);
    expect(notes(w, s).at(-1)).toEqual({ text: r.json.undone, undid: a.seq });
    const again = await w.api('POST', `/api/sessions/${s}/skill`, { body: { seq: a.seq } });
    expect([again.status, again.json.error]).toEqual([409, 'This change is undone already.']);
  });

  it('whose log line is gone falls back to the old path', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const a = skillLine(w, s, 'release-notes');
    fs.rmSync(path.join(w.dir, 'learned.jsonl'));
    const r = await w.api('POST', `/api/sessions/${s}/skill`, { body: { seq: a.seq } });
    expect([r.status, r.json.undone]).toEqual([200, 'Put back the old SKILL.md of the skill release-notes.']);
  });

  it('guard: without learn keeps the old path', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const a = skillLine(w, s, 'release-notes', false);
    const r = await w.api('POST', `/api/sessions/${s}/skill`, { body: { seq: a.seq } });
    expect(r.json.undone).toBe('Put back the old SKILL.md of the skill release-notes.');
    expect(readLines(w.dir)).toEqual([]);
  });
});

describe('/learned', () => {
  it('says there is nothing, then lists with codes and the elsewhere line', async () => {
    const w = await bootLoop();
    const s = await w.session();
    expect((await w.say(s, '/learned')).status).toBe(200);
    expect(notes(w, s).at(-1)!.text).toBe('Reins has not changed anything about itself yet.');
    const { id } = ruleLine(w, s);
    expect((await w.say(s, '/learned')).status).toBe(200);
    const text = notes(w, s).at(-1)!.text;
    expect(text).toContain('What Reins changed about itself, newest first:');
    expect(text).toContain(`${id.slice(2, 6)}  Today`);
    expect(text).toContain('Why: you said "no man, pnpm not npm"');
    expect(text).toContain('Memory changes made elsewhere (kept notes, tidy) are on the Memory page.');
    expect(w.rows(s, 'message')).toEqual([]);
    expect(w.fake.requests).toHaveLength(0);
  });

  it('undoes by code from another chat: a line there and in the source chat', async () => {
    const w = await bootLoop();
    const a = await w.session();
    const b = await w.session();
    const { id, seq } = ruleLine(w, a);
    expect((await w.say(b, `/learned ${id.slice(2, 6)}`)).status).toBe(200);
    expect(rulesOf(w)).not.toContain(RULE);
    expect(notes(w, a).at(-1)).toMatchObject({ undid: seq });
    expect(notes(w, b)).toHaveLength(1);
    expect(notes(w, b)[0]!.text).toContain('Undone: a rule in About you');
    expect(notes(w, b)[0]!.undid).toBeUndefined();
  });

  it('undoes in its own chat with one line, and names an unknown code', async () => {
    const w = await bootLoop();
    const s = await w.session();
    const { id } = ruleLine(w, s);
    const before = notes(w, s).length;
    await w.say(s, `/learned ${id.slice(2, 6)}`);
    expect(notes(w, s)).toHaveLength(before + 1);
    await w.say(s, '/learned zzzz');
    expect(notes(w, s).at(-1)!.text).toBe('There is no change with the code zzzz. Type /learned to see the codes.');
  });

  it('asks for more of a code that two changes share', async () => {
    const w = await bootLoop();
    const s = await w.session();
    for (const id of ['l_abcdef01', 'l_abcdef02']) change(w, { id, kind: 'knowl', what: 'n', chat: { session: s, seq: 1 }, undo: null });
    await w.say(s, '/learned abcdef');
    expect(notes(w, s).at(-1)!.text).toBe('Two changes start with that code. Use more of it.');
  });

  it('is in the palette', async () => {
    const w = await bootLoop();
    const r = await w.api('GET', `/api/palette?cwd=${encodeURIComponent(w.cwd)}`);
    expect(r.json.items.find((i: any) => i.name === 'learned')).toMatchObject({ arg: 'code', call: { action: 'learned' } });
  });
});

describe('a command whose call is a message', () => {
  it('logs the command name on the message', async () => {
    const dir = tmpDir();
    const mod = path.join(dir, 'mods', 'toy-ship');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-ship', kind: 'command', version: '1', label: 'Ship', commands: [{ name: 'ship', line: 'x', category: 'Chat', arg: 'what', call: { action: 'message', body: { text: 'Ship it {arg}' } } }] }));
    const w = await bootLoop([{ text: 'ok' }], { dir });
    const s = await w.session();
    expect((await w.say(s, '/ship more')).status).toBe(200);
    await w.settled(s, 1);
    expect(w.rows(s, 'message')[0]!.data).toMatchObject({ role: 'user', text: 'Ship it more', command: 'ship' });
  });
});

describe('a command whose call is a card', () => {
  it('logs the command name on what it sends', async () => {
    const dir = tmpDir();
    const mod = path.join(dir, 'mods', 'toy-nudge');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-nudge', kind: 'command', version: '1', label: 'Nudge', commands: [{ name: 'nudge', line: 'x', category: 'Chat', arg: 'what', call: { action: 'card', body: { kind: 'steer', text: 'Nudge {arg}' } } }] }));
    const w = await bootLoop([{ text: 'ok' }], { dir });
    const s = await w.session();
    expect((await w.say(s, '/nudge more')).status).toBe(200);
    await w.settled(s, 1);
    expect(w.rows(s, 'message')[0]!.data).toMatchObject({ role: 'user', text: 'Nudge more', command: 'nudge' });
  });
});

describe('the Learning settings', () => {
  it('refuses a bad value and saves a good one', async () => {
    const w = await bootLoop();
    const put = (key: string, value: unknown) => w.api('PUT', '/api/restore/settings', { body: { key, value } });
    const get = async () => (await w.api('GET', '/api/restore/settings')).json;
    expect(await get()).toMatchObject({ 'learn.on': true, 'learn.dayMax': 5, 'learn.dayPasses': 20, 'learn.dayUsd': 0.5 });
    for (const [key, bad] of [['learn.on', 'yes'], ['learn.dayMax', 0], ['learn.dayPasses', 101], ['learn.dayUsd', 11]] as const) expect((await put(key, bad)).status, key).toBe(400);
    for (const [key, good] of [['learn.on', false], ['learn.dayMax', 50], ['learn.dayPasses', 1], ['learn.dayUsd', 0]] as const) expect((await put(key, good)).status, key).toBe(200);
    expect(await get()).toMatchObject({ 'learn.on': false, 'learn.dayMax': 50, 'learn.dayPasses': 1, 'learn.dayUsd': 0 });
  });
});
