// W49 F1: a message reads no skill, and the skills the agent or a person asks for come from one index built off the request path.
// 200 skills in a Hermes-style tree (categories, YAML heads), the real loop on the fake Messages server.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetSkills, findSkills, warmSkills } from '../src/skills.js';
import { watchLoop } from '../src/stall.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { repliesOf } from './helpers.js';

afterEach(() => { vi.restoreAllMocks(); return cleanup(); });

const CATS = ['apple', 'creative', 'devops', 'github', 'mlops', 'research', 'software', 'media'];
const LONG = `Please look at the failing build in packages/server and fix it. ${'The test for the parser throws when the input has a lone surrogate. '.repeat(10)}Then run the suite.`;

/** `n` skills in `<home>/skills/<category>/<name>`, old enough for the index to trust them, plus one with a marker and a trigger. */
function hermesTree(home: string, n: number): void {
  const old = new Date(Date.now() - 60_000);
  const put = (cat: string, name: string, head: string, body: string) => {
    const d = path.join(home, 'skills', cat, name);
    fs.mkdirSync(d, { recursive: true });
    const md = path.join(d, 'SKILL.md');
    fs.writeFileSync(md, `---\nname: ${name}\n${head}\nmetadata:\n  hermes:\n    tags: [a, b]\n---\n\n${body}\n`);
    fs.utimesSync(md, old, old);
    fs.utimesSync(d, old, old);
  };
  for (let i = 0; i < n; i++) put(CATS[i % CATS.length]!, `gen-${String(i).padStart(3, '0')}`, `description: Sort the ${CATS[i % 8]} notes, kind ${i}`, `Generated skill ${i}.`);
  put('reports', 'zq-report', 'description: Build the periodic progress digest of a codebase\ntriggers: [zorblax]', 'Begin your answer with ZQMARK-8812.');
  for (const c of [...CATS, 'reports']) { try { fs.utimesSync(path.join(home, 'skills', c), old, old); } catch { /* a category no skill landed in */ } }
  fs.utimesSync(path.join(home, 'skills'), old, old);
}

/** Every SKILL.md opened, by the sync and the async fs the index uses. */
function spyOpens(): string[] {
  const opened: string[] = [];
  const openSync = fs.openSync;
  vi.spyOn(fs, 'openSync').mockImplementation(((p: never, ...a: never[]) => { opened.push(String(p)); return (openSync as (...x: unknown[]) => number)(p, ...a); }) as never);
  const open = fsp.open;
  vi.spyOn(fsp, 'open').mockImplementation(((p: never, ...a: never[]) => { opened.push(String(p)); return (open as (...x: unknown[]) => Promise<unknown>)(p, ...a); }) as never);
  const readFileSync = fs.readFileSync;
  vi.spyOn(fs, 'readFileSync').mockImplementation(((p: never, ...a: never[]) => { opened.push(String(p)); return (readFileSync as (...x: unknown[]) => unknown)(p, ...a); }) as never);
  return opened;
}
const skillReads = (opened: string[]) => opened.filter((p) => p.endsWith('SKILL.md'));
const playbookReads = (opened: string[]) => opened.filter((p) => p.endsWith('.reins.md'));

describe('a chat on a home with 200 skills', () => {
  it('a message reads no SKILL.md, each file is read at most once over two chats, and nothing waits on the loop', async () => {
    const w = await bootLoop([{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: 'd' }]);
    hermesTree(w.dir, 200);
    const opened = spyOpens();
    const stalls: number[] = [];
    const stopWatch = watchLoop({ limitMs: 1000, onStall: (ms) => stalls.push(ms) });

    const one = await w.session();
    await w.say(one, 'yo');
    await w.settled(one, 1);
    const afterOpen = skillReads(opened).length;
    const afterPlaybooks = playbookReads(opened).length;
    await w.say(one, LONG);
    await w.settled(one, 2);
    expect(playbookReads(opened).length).toBe(afterPlaybooks);   // W52: the hint is on, and a message reads no playbook or template file
    const two = await w.session();
    await w.say(two, 'yo');
    await w.settled(two, 1);
    const afterTwo = playbookReads(opened).length;               // a chat's open lists them once
    await w.say(two, LONG);
    await w.settled(two, 2);
    stopWatch();
    expect(playbookReads(opened).length).toBe(afterTwo);

    const reads = skillReads(opened);
    const per = new Map<string, number>();
    for (const p of reads) per.set(p, (per.get(p) ?? 0) + 1);
    expect([...per.values()].filter((n) => n > 1)).toEqual([]);
    expect(reads.length).toBe(afterOpen);          // the messages after the first reply read no skill
    expect(stalls).toEqual([]);                    // the loop was never held for 1 s
  }, 60_000);

  // W52 F1 (final review non-blocking 1): the counts line, the names block and the pins come from the one list taken at open
  it('a chat open with two pins lists the playbooks once: half the playbook file reads of a reins_load turn (two listings)', async () => {
    const w = await bootLoop([{ text: 'a' }, { tools: [{ name: 'reins_load', input: { id: 'skill:zq-report' } }], text: 'b' }]);
    hermesTree(w.dir, 20);
    w.store.putSetting('loader.pinned', ['skill:zq-report', 'tool:reins_helpers']);
    const opened = spyOpens();
    const one = await w.session();
    await w.say(one, 'yo');
    await w.settled(one, 1);
    const atOpen = playbookReads(opened).length;
    await w.say(one, 'load it');
    await w.settled(one, 2);
    // a message reads none; the load lists twice on purpose, so it sees an item added mid-chat: loadItem resolves the id, and so does the engine's itemOf
    const loadTurn = playbookReads(opened).length - atOpen;
    console.log(`playbook file reads at open: ${atOpen}; a reins_load turn: ${loadTurn}`);
    expect(atOpen).toBeGreaterThan(0);
    expect(loadTurn).toBe(2 * atOpen);
    expect(JSON.stringify(w.fake.requests[0])).toContain('Begin your answer with ZQMARK-8812');   // the skill pin still went in
    // the counts line counts from the list: 20 + zq-report + the eight bundled skills, the 6 bundled templates
    expect(String((w.fake.requests[0]!.body as { system?: unknown }).system)).toMatch(/Installed here: 29 skills, 6 playbooks, \d+ Reins tools, \d+ blocks\./);
  }, 30_000);

  // W52 F1 (final review non-blocking 2): once the turn holds a reins_load, a tool result reads no playbook file (skillItem looks in the list taken at open)
  it('tool results after a reins_load read no playbook file', async () => {
    const turn = async (reads: number) => {
      const w = await bootLoop();
      const f = path.join(w.cwd, 'note.txt');   // a file of the chat's folder: no approval question
      fs.writeFileSync(f, 'hello\n');
      w.fake.push(...repliesOf({ tools: [{ name: 'reins_load', input: { id: 'skill:zq-report' } }, ...Array.from({ length: reads }, () => ({ name: 'Read', input: { file_path: f } }))], text: 'done' }));
      hermesTree(w.dir, 20);
      const one = await w.session();
      const opened = spyOpens();
      await w.say(one, 'yo');
      await w.settled(one, 1);
      vi.restoreAllMocks();
      expect(w.rows(one, 'engine').filter((r) => (r.data as { type?: string }).type === 'tool_result')).toHaveLength(reads + 1);
      return playbookReads(opened).length;
    };
    const none = await turn(0);
    expect(await turn(4)).toBe(none);
  }, 60_000);

  it('the keyword hint is on by default and off with the setting', async () => {
    const w = await bootLoop([{ text: 'a' }, { text: 'b' }]);
    hermesTree(w.dir, 20);
    const one = await w.session();
    await w.say(one, 'make the zorblax summary for this repo');
    await w.settled(one, 1);
    expect(w.rows(one, 'note').map((r) => JSON.stringify(r.data)).join('\n')).toContain('Suggested: skill:zq-report');
    w.store.putSetting('suggest.onMessage', false);
    const two = await w.session();
    await w.say(two, 'again, the zorblax summary please');
    await w.settled(two, 1);
    expect(w.rows(two, 'note').map((r) => JSON.stringify(r.data)).join('\n')).not.toContain('Suggested');
  }, 30_000);

  it('reins_find finds a skill by its words and reins_load reads only that one', async () => {
    const w = await bootLoop([{ text: 'a' }, { tools: [{ name: 'reins_find', input: { query: 'periodic progress digest' } }, { name: 'reins_load', input: { id: 'skill:zq-report' } }], text: 'done' }]);
    hermesTree(w.dir, 200);
    const one = await w.session();
    await w.say(one, 'yo');
    await w.settled(one, 1);                        // the index is built
    const opened = spyOpens();
    await w.say(one, 'find the digest skill and load it');
    await w.settled(one, 2);
    expect(skillReads(opened).map((p) => path.basename(path.dirname(p)))).toEqual(['zq-report']);
    const wire = JSON.stringify(w.fake.requests);
    expect(wire).toContain('skill:zq-report');      // the find named it
    expect(wire).toContain('ZQMARK-8812');          // the load gave its body
    expect(wire).not.toContain('Generated skill 7');
  }, 30_000);
});

describe('the index', () => {
  const ask = (home: string, ttl?: number) => ({ home, cwd: home, sources: [], env: {}, ...(ttl !== undefined ? { ttl } : {}) });

  it('built with async fs, it answers the sync lookup with no read of any SKILL.md', async () => {
    const home = tmpDir();
    hermesTree(home, 50);
    await warmSkills(ask(home, 1000));
    const opened = spyOpens();
    const list = findSkills(ask(home, 1000));
    expect(list).toHaveLength(51);
    expect(list.find((s) => s.name === 'zq-report')).toMatchObject({ description: 'Build the periodic progress digest of a codebase', triggers: ['zorblax'] });
    expect(skillReads(opened)).toEqual([]);
  });

  it('W63: a second warm-up scans no folder again, and one that began before forgetSkills does not hide a new skill', async () => {
    const home = tmpDir();
    const root = path.join(home, 'skills');
    const late = warmSkills(ask(home, 1000));   // begins with no skills folder
    hermesTree(home, 5);
    forgetSkills();
    await late;
    expect(findSkills(ask(home, 1000))).toHaveLength(6);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(root, old, old);
    await warmSkills(ask(home, 1000));
    const lists = vi.spyOn(fsp, 'readdir');
    await warmSkills(ask(home, 1000));
    expect(lists).not.toHaveBeenCalled();
    expect(findSkills(ask(home, 1000))).toHaveLength(6);
  });

  it('a root looked at within the ttl is not looked at again; forgetSkills and a changed file are seen', async () => {
    const home = tmpDir();
    hermesTree(home, 5);
    findSkills(ask(home, 1000));
    const stat = vi.spyOn(fs, 'statSync');
    findSkills(ask(home, 1000));
    expect(stat).not.toHaveBeenCalled();
    const md = path.join(home, 'skills', 'reports', 'zq-report', 'SKILL.md');
    fs.writeFileSync(md, '---\nname: zq-report\ndescription: changed words here\n---\nbody\n');
    expect(findSkills(ask(home, 1000)).find((s) => s.name === 'zq-report')!.description).toBe('Build the periodic progress digest of a codebase');   // inside the ttl
    forgetSkills();
    expect(findSkills(ask(home, 1000)).find((s) => s.name === 'zq-report')!.description).toBe('changed words here');
    expect(findSkills(ask(home)).find((s) => s.name === 'zq-report')!.description).toBe('changed words here');   // no ttl: every call checks
  });
});
