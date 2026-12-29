import { describe, expect, it, vi } from 'vitest';
import type { AgentToolSpec } from '@reins/core';
import type { Playbook } from '../src/agent-tools.js';
import type { Offered } from '../src/mcp/pool.js';
import type { Skill } from '../src/skills.js';
import { SOURCES, countsLine, find, fits, hintOf, items, loadItem, callOf, namesBlock, pinOf, resolve, suggest, suggestNote, type FindCtx, type Item } from '../src/finder.js';

const skill = (name: string, description: string, triggers?: string[]): Skill => ({ name, description, dir: `/s/${name}`, source: 'home', read: true, ...(triggers ? { triggers } : {}) });
const tool = (server: string, name: string, description: string): Offered & { triggers?: string[] } => ({ name: `mcp__${server}__${name}`, server, tool: name, description, inputSchema: { type: 'object', properties: {} } });
const spec = (name: string, description: string): AgentToolSpec => ({ name, description, schema: { type: 'object', properties: {} } });

interface Setup { skills?: Skill[]; playbooks?: Playbook[]; blocks?: Array<{ id: string; label: string; description: string }>; specs?: AgentToolSpec[]; tools?: Offered[]; notes?: string[]; starting?: string[]; startingIds?: string[]; cached?: Offered[]; loaded?: string[]; onOne?: (id: string) => void; one?: (id: string) => Promise<void>; signal?: AbortSignal }
function ctxOf(s: Setup = {}): FindCtx & { said: string[] } {
  const said: string[] = [];
  return {
    skills: () => s.skills ?? [],
    readSkill: async (name, file) => `[skill ${name}]${file ? ` file ${file}` : ''}`,
    playbooks: () => s.playbooks ?? [],
    blocks: () => s.blocks ?? [],
    specs: () => s.specs ?? [],
    mcp: {
      tools: () => ({ tools: s.tools ?? [], notes: s.notes ?? [], starting: s.starting ?? [], ...(s.startingIds && { startingIds: s.startingIds }), ...(s.cached && { cached: s.cached }) }),
      one: async (id) => { s.onOne?.(id); await s.one?.(id); return { tools: s.tools ?? [], notes: s.notes ?? [], starting: [] }; },
    },
    loaded: new Set(s.loaded ?? []),
    signal: s.signal ?? new AbortController().signal,
    note: (t) => said.push(t),
    said,
  };
}
const idsOf = (text: string) => text.split('\n').map((l) => /^([a-z]+:[^ ]+?): /.exec(l)?.[1]).filter((x): x is string => x !== undefined);

describe('find', () => {
  const ctx = () => ctxOf({
    skills: [skill('pdf', 'Read, fill and merge PDF files.'), skill('deploy', 'Ship the app to the server.'), skill('chart', 'Draw a chart from a table of numbers.')],
    playbooks: [{ id: 'fix-tests', purpose: 'Make the failing tests pass.' }],
    tools: [tool('blender', 'render', 'Render the open scene to a PNG.'), tool('blender', 'mesh', 'Add a mesh to the scene.')],
    specs: [spec('reins_parallel', 'Run big pieces of the job at the same time.')],
    blocks: [{ id: 'fork', label: 'Fork', description: 'Run branches side by side.' }],
  });

  it('orders by BM25 on a fixed set', async () => {
    expect(idsOf(await find(ctx(), 'draw chart numbers'))[0]).toBe('skill:chart');
    expect(idsOf(await find(ctx(), 'render scene png'))[0]).toBe('mcp:mcp__blender__render');
  });

  it('an exact name beats a higher BM25 score', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'Short.'), skill('office', 'pdf pdf pdf pdf: everything about pdf and pdf files')] });
    expect(idsOf(await find(c, 'pdf'))[0]).toBe('skill:pdf');
    const b = ctx();
    expect(idsOf(await find(b, 'blender'))).toEqual(['mcp:mcp__blender__render', 'mcp:mcp__blender__mesh']);   // the server part of a tool
  });

  it('an mcp or tool line holds the first sentence of its description only', async () => {
    const c = ctxOf({ tools: [tool('fake', 'echo', 'Echo the text. It also does much more than that.')] });
    expect(await find(c, 'echo')).toBe('mcp:mcp__fake__echo: Echo the text.');
  });

  it('a kind with no match shows the items of other kinds that match (an MCP tool is not hidden by a playbook search)', async () => {
    const c = ctxOf({ tools: [tool('flip', 'text_flip', 'Reverse a word or a text.')] });
    const out = await find(c, 'reverse word', 'playbook');
    expect(out.split('\n')[0]).toBe('No playbook matches "reverse word". Other items that match:');
    expect(idsOf(out)).toContain('mcp:mcp__flip__text_flip');
    expect(await find(c, 'zzz nothing', 'playbook')).toMatch(/^No item matches/);
  });

  it('the kind filter works and the kind enum is the SOURCES kinds', async () => {
    expect(idsOf(await find(ctx(), 'scene', 'mcp')).every((i) => i.startsWith('mcp:'))).toBe(true);
    expect(await find(ctx(), 'scene', 'skill')).toMatch(/^No skill matches "scene"\. Other items that match:\nmcp:/);
    expect(SOURCES.map((r) => r.kind)).toHaveLength(5);
    expect(new Set(SOURCES.map((r) => r.kind)).size).toBe(5);
  });

  it('marks what is loaded', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'Read PDF files.')], loaded: ['skill:pdf'] });
    expect(await find(c, 'pdf')).toBe('skill:pdf: Read PDF files. (loaded)');
  });

  it('at most 8 lines, then how many more', async () => {
    const c = ctxOf({ skills: Array.from({ length: 12 }, (_, i) => skill(`tool-${i}`, 'Handy shared word report.')) });
    const out = await find(c, 'report');
    expect(idsOf(out)).toHaveLength(8);
    expect(out.split('\n').at(-1)).toBe('4 more match; use more words or a kind.');
  });

  it('says which servers are still starting, and gives a failed server\'s words once', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'Read PDF files.')], starting: ['Blender', 'DaVinci'], notes: ['MCP server Unity did not answer within 60 s.'] });
    const out = await find(c, 'pdf');
    expect(out).toContain('Not searched yet, still starting: Blender, DaVinci.');
    expect(out.match(/Unity did not answer/g)).toHaveLength(1);
    expect(await find(c, 'nothing-here-at-all')).toContain('still starting');
  });

  it('an empty query with a kind lists the first 8 and a count; with no kind it asks for words', async () => {
    const c = ctxOf({ skills: Array.from({ length: 10 }, (_, i) => skill(`s${i}`, `Does thing ${i}.`)) });
    const out = await find(c, '', 'skill');
    expect(idsOf(out)).toHaveLength(8);
    expect(out).toContain('10 skills in all');
    expect(await find(c, '')).toMatch(/few words/);
  });
});

describe('the table', () => {
  it('counts words are right and a kind with 0 items is left out', () => {
    const c = ctxOf({ skills: [skill('a', 'x'), skill('b', 'y')], playbooks: [{ id: 'p', purpose: 'z' }], specs: [spec('reins_parallel', 'd')] });
    expect(countsLine(c, { mcp: 8 })).toBe('Installed here: 2 skills, 1 playbook, 8 MCP servers, 1 Reins tool. None is loaded.');
    expect(countsLine(c)).not.toContain('MCP');
    expect(countsLine(ctxOf())).toBe('');
  });

  it('ids parse, a bare name resolves, an unknown or shared name is refused with words', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'Read PDF files.'), skill('same', 'One.')], playbooks: [{ id: 'same', purpose: 'Two.', steps: 'do it' }] });
    expect(await loadItem(c, 'skill:pdf')).toMatchObject({ item: { id: 'skill:pdf' } });
    expect(await loadItem(c, 'pdf')).toMatchObject({ item: { id: 'skill:pdf' } });
    const shared = await loadItem(c, 'same');
    expect(shared).toMatchObject({ error: true });
    expect(shared.text).toContain('skill:same');
    expect(shared.text).toContain('playbook:same');
    expect(await loadItem(c, 'nope')).toMatchObject({ error: true, text: expect.stringContaining('reins_find') });
  });

  it('a load is marked loaded; a refusal is not', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'x')], playbooks: [{ id: 'bad', broken: 'It has a problem.' }] });
    await loadItem(c, 'skill:pdf');
    await loadItem(c, 'playbook:bad');
    expect([...c.loaded]).toEqual(['skill:pdf']);
  });

  it('a skill load reads the skill and a file of it', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'x')] });
    expect((await loadItem(c, 'skill:pdf')).text).toBe('[skill pdf]\n\nIf this skill turns out wrong or misses a step, fix it with reins_skill (action patch).');
    expect((await loadItem(c, 'skill:pdf', 'a/b.md')).text).toBe('[skill pdf] file a/b.md');
    // a project skill is edited with the file tools: no reins_skill line
    const p = ctxOf({ skills: [{ ...skill('pdf', 'x'), source: 'project' }] });
    expect((await loadItem(p, 'skill:pdf')).text).toBe('[skill pdf]');
  });

  it('a playbook load gives purpose, needs, budget, steps and the run words', async () => {
    const c = ctxOf({ playbooks: [{ id: 'fix-tests', purpose: 'Make the tests pass.', needs: 'check', usd: 1.5, steps: 'Run them.' }] });
    const { text } = await loadItem(c, 'playbook:fix-tests');
    expect(text).toContain('Make the tests pass.');
    expect(text).toContain('Needs: a test command.');
    expect(text).toContain('Budget: $1.5.');
    expect(text).toContain('Run them.');
    expect(text).toContain('reins_call { id: "playbook:fix-tests", input: {} }');
  });

  it('a tool and an mcp load give the description, the schema and the call words', async () => {
    const c = ctxOf({ tools: [tool('fake', 'echo', 'Echo the text.')], specs: [spec('reins_parallel', 'Run pieces.')] });
    const m = await loadItem(c, 'mcp:mcp__fake__echo');
    expect(m.text).toContain('Echo the text.');
    expect(m.text).toContain('"type":"object"');
    expect(m.text).toContain('reins_call { id: "mcp:mcp__fake__echo", input: {...} }');
    expect((await loadItem(c, 'tool:reins_parallel')).text).toContain('Run pieces.');
  });

  it('a load of a tool on a server that is still starting waits for that server only, with the note', async () => {
    const asked: string[] = [];
    const t = tool('slow', 'echo', 'Echo.');
    const c = ctxOf({ starting: ['Slow'], onOne: (id) => asked.push(id) });
    const up = { ...c, mcp: { ...c.mcp, one: async (id: string) => { asked.push(id); return { tools: [t], notes: [], starting: [] }; } } };
    const r = await loadItem(up, 'mcp:mcp__slow__echo');
    expect(asked).toEqual(['slow']);
    expect(c.said).toEqual(['Waiting for MCP server slow to start.']);
    expect(r.text).toContain('Echo.');
    expect(up.loaded.has('mcp:mcp__slow__echo')).toBe(true);
  });

  it('a failed server returns its words and loads nothing', async () => {
    const c = ctxOf({ notes: ['MCP server Slow did not start: boom.'] });
    const r = await loadItem(c, 'mcp:mcp__slow__echo');
    expect(r).toMatchObject({ error: true });
    expect(r.text).toContain('boom');
    expect(c.loaded.size).toBe(0);
  });

  it('each row\'s call maps an id to the real tool name and input; skills and blocks have none', () => {
    const c = ctxOf({
      skills: [skill('pdf', 'x')], playbooks: [{ id: 'fix', purpose: 'x' }], blocks: [{ id: 'fork', label: 'Fork', description: 'x' }],
      specs: [spec('reins_parallel', 'x')], tools: [tool('fake', 'echo', 'x')],
    });
    const by = (id: string) => items(c).find((i) => i.id === id)!;
    expect(callOf(by('mcp:mcp__fake__echo'), { text: 'a' })).toEqual({ name: 'mcp__fake__echo', input: { text: 'a' } });
    expect(callOf(by('tool:reins_parallel'), { tasks: [] })).toEqual({ name: 'reins_parallel', input: { tasks: [] } });
    expect(callOf(by('playbook:fix'), { task: 'go' })).toEqual({ name: 'reins_run_playbook', input: { task: 'go', name: 'fix' } });
    expect(callOf(by('skill:pdf'), {})).toBeUndefined();
    expect(callOf(by('block:fork'), {})).toBeUndefined();
  });
});

describe('suggest', () => {
  // Generated filler: every item holds a few words of its own and the words "file" and "code".
  const filler = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ id: `skill:gen${i}`, kind: 'skill', name: `gen${i}`, line: `Item ${i}`, words: `gen${i} alpha${i} beta${i} gamma${i} file code` }));
  const one = (id: string, words: string, triggers?: string[], server?: string): Item => ({ id, kind: 'skill', name: id.split(':')[1]!, line: words, words: `${id.split(':')[1]} ${words}`, ...(triggers ? { triggers } : {}), ...(server ? { server } : {}) });
  const ids = (xs: Item[]) => xs.map((i) => i.id);

  it('a message that sounds parallel never gets tool:reins_parallel offered, even when it names it', () => {
    const par: Item = { id: 'tool:reins_parallel', kind: 'tool', name: 'reins_parallel', line: 'Run big pieces of the job at the same time.', words: 'reins_parallel Run big pieces of the job at the same time in parallel' };
    expect(suggest('Use subagents for this: in parallel, run big pieces of the job at the same time with reins_parallel', [...filler(20), par], new Set())).toEqual([]);
  });

  it('a trigger item comes first even when another item has a higher BM25 score', () => {
    const list = [...filler(50), one('skill:chart', 'draw a chart from a table of numbers quickly'), one('skill:zq', 'unrelated words only', ['zorblax'])];
    expect(ids(suggest('draw a chart table numbers with zorblax', list, new Set()))).toEqual(['skill:zq', 'skill:chart']);
  });

  it('a phrase trigger matches only when its words stand in order', () => {
    const list = [...filler(20), one('skill:rel', 'unrelated words only', ['release notes'])];
    expect(ids(suggest('write the release notes', list, new Set()))).toEqual(['skill:rel']);
    expect(suggest('notes for the release', list, new Set())).toEqual([]);
    expect(suggest('write the releases notes', list, new Set())).toEqual([]);   // whole words
  });

  it('"thanks, looks good" against 400 generated items gives no suggestion', () => {
    expect(suggest('thanks, looks good', filler(400), new Set())).toEqual([]);
  });

  it('a long task message needs more telling words than a short one: the explain template is not offered for a recreate-from-scratch task', () => {
    const explain: Item = { id: 'playbook:template-explain', kind: 'playbook', name: 'template-explain', line: 'Reads the project and explains how it is built, how to run it and how to test it. Changes nothing.', words: 'template-explain Explain this project Reads the project and explains how it is built, how to run it and how to test it. Changes nothing.' };
    const list = [...filler(40), explain];
    const task = 'Recreate a program from scratch. You get a reference executable and its documentation, and nothing else to look at. Write the source so that the project builds and every test of the reference passes. The tests compare output byte by byte on many inputs, including odd flags, empty files, long lines and bad arguments, so check each case against the executable before you finish, and keep the code tidy.';
    expect(suggest(task, list, new Set())).toEqual([]);
    expect(ids(suggest('Please explain this project and how to test it', list, new Set()))).toEqual(['playbook:template-explain']);
    expect(ids(suggest(`${task} Then explain how the project is built and how to test it.`, list, new Set()))).toEqual(['playbook:template-explain']);
  });

  it('one shared word only gives no suggestion; two do', () => {
    const list = [...filler(40), one('skill:chart', 'draw a chart from a table of numbers')];
    expect(suggest('please draw something', list, new Set())).toEqual([]);
    expect(ids(suggest('please draw a chart', list, new Set()))).toEqual(['skill:chart']);
  });

  it('function words and words in many items do not count: a plain question gets no hint (owner dogfood)', () => {
    const long = (i: number) => one(`mcp:mcp__dv__t${i}`, `Actions on the project. Tells you what it does and what the server keeps in its media pool. ${i}`);
    const list = [...filler(300), ...Array.from({ length: 40 }, (_, i) => long(i))];
    expect(suggest('In one line: what does packages/server/src/mcp/pool.ts do?', list, new Set())).toEqual([]);
  });

  it('a 60k-character pasted blob is scanned at once (no backtracking hang)', () => {
    const t0 = Date.now();
    expect(suggest('hello ' + 'a'.repeat(60_000) + ' x/' + 'b'.repeat(60_000), filler(400), new Set())).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('the floor reads the name and the first line, not words deep in a long text', () => {
    const deep = { ...one('mcp:mcp__dv__media', 'Project media analysis. Later on: reply with a single word summary of each clip.'), line: 'Project media analysis.' };
    expect(suggest('Reply with the single word one.', [...filler(40), deep], new Set())).toEqual([]);
    expect(ids(suggest('run the project media analysis', [...filler(40), deep], new Set()))).toEqual(['mcp:mcp__dv__media']);
  });

  it('words inside a path or a file name are not message words', () => {
    const list = [...filler(40), one('mcp:mcp__dv__media', 'Clips in the media pool kept by the render server.')];
    expect(suggest('what does packages/server/src/mcp/pool.ts do?', list, new Set())).toEqual([]);
    expect(suggest('explain server.ts and pool.go', list, new Set())).toEqual([]);
    expect(ids(suggest('which server holds the media pool?', list, new Set()))).toEqual(['mcp:mcp__dv__media']);
  });

  it('a word that most items hold does not count toward the 2', () => {
    const list = [...filler(40), one('skill:fc', 'file code things')];   // "file" and "code" are in every item
    expect(suggest('please check this file code', list, new Set())).toEqual([]);
  });

  it('the exact id, name or server in the message surfaces the item', () => {
    const list = [...filler(20), one('skill:pdf', 'a'), { ...one('mcp:mcp__blender__render', 'x'), server: 'blender' }];
    expect(ids(suggest('open the pdf', list, new Set()))).toEqual(['skill:pdf']);
    const blocks: Item[] = ['if', 'run'].map((b) => ({ id: `block:${b}`, kind: 'block', name: b, line: `The ${b} block.`, words: `${b} block` }));
    expect(suggest('If it builds, you can run the check', blocks, new Set())).toEqual([]);   // block names are plain words in a message
    expect(ids(suggest('use blender please', list, new Set()))).toEqual(['mcp:mcp__blender__render']);
  });

  it('loaded and already-suggested ids are skipped', () => {
    const list = [...filler(20), one('skill:pdf', 'a'), one('skill:zq', 'b', ['zorblax'])];
    expect(ids(suggest('pdf and zorblax', list, new Set(['skill:pdf'])))).toEqual(['skill:zq']);
    expect(suggest('pdf and zorblax', list, new Set(['skill:pdf', 'skill:zq']))).toEqual([]);
  });

  it('at most 5 come back', () => {
    const list = [...filler(20), ...Array.from({ length: 9 }, (_, i) => one(`skill:t${i}`, 'x', ['zorblax']))];
    expect(suggest('zorblax now', list, new Set())).toHaveLength(5);
  });

  it('for the same text, suggest ids are a subset of find ids (the same ranker)', async () => {
    const c = ctxOf({
      skills: [...Array.from({ length: 30 }, (_, i) => skill(`s${i}`, `Does generic thing number${i} with file code`)), skill('chart', 'Draw a chart from a table of numbers.'), skill('pdf', 'Read, fill and merge PDF files.')],
      tools: [tool('blender', 'render', 'Render the open scene to a PNG.')],
    });
    for (const text of ['draw a chart from a table of numbers and merge the pdf', 'render the scene to a png with blender', 'thanks, looks good']) {
      const hinted = ids(suggest(text, items(c), new Set()));
      const found = idsOf(await find(c, text, undefined, 1000));
      for (const id of hinted) expect(found, text).toContain(id);
    }
  });

  it('the hint and the note use the one line form of find', () => {
    const list = [one('skill:pdf', 'Read PDF files.')];
    expect(hintOf(list)).toBe('[Reins note, not from the user] The installed items that best fit this message, best first. If one fits even in part, load it with reins_load and use it.\n- skill:pdf: Read PDF files.');
    expect(suggestNote([...list, one('skill:b', 'x')])).toBe('Suggested: skill:pdf, skill:b.');
  });
});

describe('find waits for a server that is still starting (2.1)', () => {
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const latch = () => { let go!: () => void; const p = new Promise<void>((r) => { go = r; }); return { p, go }; };
  const settled = async <T>(p: Promise<T>) => { let done = false; void p.then(() => { done = true; }); await tick(); return done; };
  /** A ctx whose servers come up only when the latch opens. */
  const up = (starting: string[], ids: string[], extra: Setup = {}) => {
    const l = latch();
    const asked: string[] = [];
    const s: Setup = { starting, startingIds: ids, ...extra, onOne: (id) => asked.push(id), one: async () => { await l.p; s.tools = [tool('blender', 'scene_objects', 'List the objects in the open scene.')]; s.starting = []; s.startingIds = []; } };
    return { c: ctxOf(s), l, asked };
  };

  it('"blender scene objects" waits for blender, logs the note, then lists the tool', async () => {
    const { c, l, asked } = up(['Blender'], ['blender']);
    const p = find(c, 'blender scene objects');
    expect(await settled(p)).toBe(false);
    expect(asked).toEqual(['blender']);
    expect(c.said).toEqual(['Waiting for MCP server blender to start.']);
    l.go();
    const out = await p;
    expect(idsOf(out)).toEqual(['mcp:mcp__blender__scene_objects']);
    expect(out).not.toContain('still starting');
  });

  it('a label in the words names the server too; two named servers are awaited together', async () => {
    const { c, l, asked } = up(['DaVinci Resolve', 'Blender', 'Ledger'], ['dv', 'blender', 'ledger']);
    const p = find(c, 'blender and davinci resolve');
    await tick();
    expect(asked.sort()).toEqual(['blender', 'dv']);   // both asked before either is done; ledger is not named
    l.go();
    await p;
  });

  it('after the 15 s cap it returns its items and the starting line', async () => {
    vi.useFakeTimers();
    try {
      const { c, asked } = up(['Blender'], ['blender']);
      const p = find(c, 'blender scene objects');
      await vi.advanceTimersByTimeAsync(14_900);
      expect(asked).toEqual(['blender']);
      let out = '';
      void p.then((x) => { out = x; });
      await vi.advanceTimersByTimeAsync(0);
      expect(out).toBe('');
      await vi.advanceTimersByTimeAsync(200);
      expect(out).toContain('Not searched yet, still starting: Blender.');
    } finally { vi.useRealTimers(); }
  });

  it('words that name no starting server return at once', async () => {
    const { c, asked } = up(['Blender'], ['blender']);
    const out = await find(c, 'invoice');
    expect(asked).toEqual([]);
    expect(out).toContain('Not searched yet, still starting: Blender.');
    expect(c.said).toEqual([]);
  });

  it('a Stop ends the wait', async () => {
    const stop = new AbortController();
    const { c } = up(['Blender'], ['blender'], { signal: stop.signal });
    const p = find(c, 'blender scene objects');
    expect(await settled(p)).toBe(false);
    stop.abort();
    expect(await Promise.race([p, new Promise((r) => setTimeout(() => r('still waiting'), 1000))])).toContain('still starting');   // not the 15 s cap
  });

  it('a server with a cached list is not waited for; its tools are listed and the line says so', async () => {
    const { c, asked } = up(['Blender'], ['blender'], { cached: [tool('blender', 'scene_objects', 'List the objects in the open scene.')] });
    const out = await find(c, 'blender scene objects');
    expect(asked).toEqual([]);
    expect(idsOf(out)).toEqual(['mcp:mcp__blender__scene_objects']);
    expect(out).toContain('Starting (tools from its last run are listed; a load waits for it): Blender.');
  });

  it('a kind that is not mcp never waits', async () => {
    const { c, asked } = up(['Blender'], ['blender']);
    await find(c, 'blender scene objects', 'skill');
    expect(asked).toEqual([]);
  });
});

describe('one id in two folders', () => {
  const two = () => ctxOf({ playbooks: [{ id: 'ship', purpose: 'Ship this project.', steps: 'Project step.' }, { id: 'ship', purpose: 'Ship any project.', steps: 'Home step.' }] });

  it('the first (the project\'s) loads, and find, the counts and the names show it once', async () => {
    const r = await loadItem(two(), 'playbook:ship');
    expect(r.error).toBeUndefined();
    expect(r.text).toContain('Project step.');
    expect(r.text).not.toContain('Home step.');
    expect((await loadItem(two(), 'ship')).text).toContain('Project step.');
    expect(await find(two(), 'ship')).toBe('playbook:ship: Ship this project.');
    expect(countsLine(two())).toContain('1 playbook.');
    expect(namesBlock(items(two()))).toContain('Playbooks: ship\n');
  });

  it('a skill and a playbook that share a name still ask', async () => {
    const c = ctxOf({ skills: [skill('ship', 'Ship.')], playbooks: two().playbooks() });
    expect(await loadItem(c, 'ship')).toMatchObject({ error: true, text: 'More than one item is named "ship": skill:ship, playbook:ship. Use the full id.' });
  });
});

describe('words of other languages', () => {
  const other = Array.from({ length: 10 }, (_, i) => skill(`other-${i}`, `Handles subject${i} for the team.`));
  const hits = async (description: string, query: string) => idsOf(await find(ctxOf({ skills: [...other, skill('it', description)] }), query));

  it.each([
    ['Chinese', '部署网站到服务器', '部署'],
    ['Chinese, two words with no space', '部署网站到服务器', '网站服务器'],
    ['Chinese next to English', '把Web应用部署到服务器', '部署'],
    ['Japanese', 'サーバーにデプロイする', 'デプロイ'],
    ['Thai', 'แปลงไฟล์เป็นเอกสาร', 'เอกสาร'],
    ['Thai with vowel marks', 'สร้างรายงานจากตารางตัวเลข', 'รายงาน'],
    ['Vietnamese', 'Triển khai trang web lên máy chủ', 'triển khai'],
    ['Vietnamese typed with no marks', 'Triển khai trang web lên máy chủ', 'may chu'],
    ['Vietnamese, a description with no marks', 'Trien khai trang web len may chu, dong goi', 'đóng gói'],
    ['Vietnamese in split-up letters', 'Triển khai trang web'.normalize('NFD'), 'triển'],
  ])('%s: a word inside the description is found', async (_l, description, query) => {
    expect(await hits(description, query)).toEqual(['skill:it']);
  });

  it('a word that is not there is not found', async () => {
    expect(await hits('部署网站到服务器', '天气')).toEqual([]);
    expect(await hits('แปลงไฟล์เป็นเอกสาร', 'อากาศ')).toEqual([]);
    expect(await hits('Triển khai trang web', 'hình ảnh')).toEqual([]);
  });

  it('a trigger inside a Chinese message brings its item up', () => {
    const list: Item[] = [{ id: 'skill:it', kind: 'skill', name: 'it', line: 'x', words: 'it x', triggers: ['部署'] }];
    expect(suggest('请部署网站', list, new Set()).map((i) => i.id)).toEqual(['skill:it']);
  });

  it('English stays as strict: part of a word is no match, and an emoji by a word changes nothing', async () => {
    expect(await hits('Redeployment planner', 'deploy')).toEqual([]);
    expect(await hits('⚙️Deploy the app', 'deploy')).toEqual(['skill:it']);
  });

  it('a very long pasted text in Chinese or Vietnamese does not hang or throw', () => {
    const t0 = Date.now();
    for (const t of ['部署网站到服务器'.repeat(15_000), 'triển'.repeat(24_000), 'Triển khai máy chủ. '.repeat(6_000)]) suggest(t, items(ctxOf({ skills: other })), new Set());
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

describe('resolve and pin', () => {
  it('resolve gives the item for an id, a unique bare name or a pending mcp id; else words', async () => {
    const c = ctxOf({ skills: [skill('pdf', 'x')], tools: [tool('fake', 'echo', 'Echo.')] });
    expect(resolve(c, 'skill:pdf')).toMatchObject({ item: { id: 'skill:pdf' } });
    expect(resolve(c, 'mcp__fake__echo')).toMatchObject({ item: { id: 'mcp:mcp__fake__echo' } });
    expect(resolve(c, 'mcp__later__thing')).toMatchObject({ item: { id: 'mcp:mcp__later__thing', server: 'later' } });
    expect(resolve(c, 'nope')).toMatchObject({ error: true, text: expect.stringContaining('reins_find') });
  });

  it('a cached tool resolves and loads by waiting for its server', async () => {
    const asked: string[] = [];
    const cached = [tool('blender', 'scene_objects', 'List.')];
    const c = ctxOf({ starting: ['Blender'], startingIds: ['blender'], cached, onOne: (id) => asked.push(id), tools: [] });
    expect(resolve(c, 'mcp__blender__scene_objects')).toMatchObject({ item: { id: 'mcp:mcp__blender__scene_objects' } });
    await loadItem(c, 'mcp__blender__scene_objects');
    expect(asked).toEqual(['blender']);
  });

  it('pinOf: an mcp tool gives its spec, a tool gives its spec, the rest give their load text', async () => {
    const c = ctxOf({ tools: [tool('fake', 'echo', 'Echo the text.')], specs: [spec('reins_parallel', 'Run pieces.')], skills: [skill('pdf', 'x')], blocks: [{ id: 'fork', label: 'Fork', description: 'Run branches.' }] });
    const by = (id: string) => items(c).find((i) => i.id === id)!;
    expect(await pinOf(c, by('mcp:mcp__fake__echo'))).toEqual({ spec: { name: 'mcp__fake__echo', description: 'Echo the text.', schema: { type: 'object', properties: {} } } });
    expect(await pinOf(c, by('tool:reins_parallel'))).toEqual({ spec: spec('reins_parallel', 'Run pieces.') });
    expect(await pinOf(c, by('skill:pdf'))).toEqual({ text: expect.stringMatching(/^\[skill pdf\]\n\nIf this skill turns out wrong/) });
    expect(await pinOf(c, by('block:fork'))).toEqual({ text: 'Fork: Run branches.' });
  });

  it('pinOf: an mcp tool with neither a live nor a cached list is refused with the note words', async () => {
    const c = ctxOf();
    const r = resolve(c, 'mcp__gone__x');
    await expect(pinOf(c, (r as { item: Item }).item)).rejects.toThrow('Pinned mcp:mcp__gone__x is not available now; find it with reins_find.');
  });

  it('pinOf: a cached tool gives its spec', async () => {
    const c = ctxOf({ starting: ['Blender'], startingIds: ['blender'], cached: [tool('blender', 'scene_objects', 'List.')] });
    expect(await pinOf(c, (resolve(c, 'mcp__blender__scene_objects') as { item: Item }).item)).toMatchObject({ spec: { name: 'mcp__blender__scene_objects' } });
  });
});

describe('countsLine names the MCP servers (2.4)', () => {
  const c = ctxOf({ skills: [skill('a', 'x')] });
  it('a list gives the count and the labels; a number still works', () => {
    expect(countsLine(c, { mcp: ['Blender', 'DaVinci Resolve'] })).toContain('1 skill, 2 MCP servers (Blender, DaVinci Resolve). None is loaded.');
    expect(countsLine(c, { mcp: ['Blender'] })).toContain('1 MCP server (Blender)');
    expect(countsLine(c, { mcp: 3 })).toContain('3 MCP servers. None');
  });
  it('an empty list is left out', () => {
    expect(countsLine(c, { mcp: [] })).not.toContain('MCP');
  });
  it('the labels are capped at 600 characters with "and N more"', () => {
    const labels = Array.from({ length: 100 }, (_, i) => `Server number ${i}`);
    const line = countsLine(c, { mcp: labels });
    const list = /\((.*)\)\./.exec(line)![1]!;
    expect(list.length).toBeLessThanOrEqual(600);
    expect(line).toContain('100 MCP servers (');
    expect(list).toMatch(/, and \d+ more$/);
    const shown = list.split(', ').length - 1;
    expect(list.endsWith(`and ${100 - shown} more`)).toBe(true);
  });
});

describe('a skill folder that is also a playbook (W31)', () => {
  const folder = (name: string, description = 'Make the sales report from a CSV file.'): Skill => ({ ...skill(name, description), playbook: `/s/${name}/playbook.reins.md` });
  const asPlaybook = (id: string, over: Partial<Playbook> = {}): Playbook => ({ id, purpose: 'Make the sales report from a CSV file.', skill: true, ...over });
  const big = `${'Know how to read the CSV. '.repeat(120)}END-OF-BODY`;

  it('is one playbook item, not also a skill item, and the counts line counts it once', async () => {
    const c = ctxOf({ skills: [folder('csv-report')], playbooks: [asPlaybook('csv-report')] });
    expect(idsOf(await find(c, 'csv report'))).toEqual(['playbook:csv-report']);
    expect(await find(c, '', 'skill')).toBe('0 skills in all.');
    expect(countsLine(c)).toMatch(/^Installed here: 1 playbook\. /);
  });

  it('its load gives the skill text past 2,000 chars, no file list of the folder, the temp files and the run line', async () => {
    const c = { ...ctxOf({ skills: [folder('csv-report')], playbooks: [asPlaybook('csv-report', { files: ['/tmp/p/csv-report/scripts/run.py'] })] }), readSkill: async () => `[skill csv-report begins]\n${big}\n[skill csv-report ends]\n\nFiles in /home/.reins/skills/csv-report:\n- SKILL.md` };
    const r = await loadItem(c, 'playbook:csv-report');
    expect(r.error).toBeUndefined();
    expect(r.text).toContain('END-OF-BODY');
    expect(r.text.length).toBeGreaterThan(3000);
    expect(r.text).not.toContain('Files in /home');
    expect(r.text).toContain('/tmp/p/csv-report/scripts/run.py');
    expect(r.text).toContain('Only when the user asks for a watched run: reins_call { id: "playbook:csv-report", input: {} }.');
    expect(r.text).toContain('Know-how of csv-report (follow it in this chat):\n');
    expect(r.text).not.toContain('or run it as a run');
  });

  it('a playbook that stops for the user\'s OK is to be run, not followed in the chat; other steps in its run file are said', async () => {
    const c = { ...ctxOf({ skills: [folder('gated')], playbooks: [asPlaybook('gated', { gated: true, differs: true })] }), readSkill: async () => 'Know.' };
    const text = (await loadItem(c, 'playbook:gated')).text;
    expect(text).toContain('Do this job as a run, not in this chat: reins_call { id: "playbook:gated", input: {} }.');
    expect(text).not.toContain('follow it in this chat');
    expect(text).toContain('does not have the same steps as SKILL.md');
  });

  it('a plain playbook still shows its steps, cut as before', async () => {
    const c = ctxOf({ playbooks: [{ id: 'plain', purpose: 'Do it.', steps: 'Step one.' }] });
    const text = (await loadItem(c, 'playbook:plain')).text;
    expect(text).toContain('Steps of plain (follow them in this chat):\nStep one.');
    expect(text).toContain('Only when the user asks for a watched run: reins_call { id: "playbook:plain", input: {} }.');
  });

  it('a playbook with no steps to follow still says to run it', async () => {
    const c = ctxOf({ playbooks: [{ id: 'bare', purpose: 'Do it.' }] });
    const text = (await loadItem(c, 'playbook:bare')).text;
    expect(text).toContain('\nRun it with reins_call { id: "playbook:bare", input: {} }.');
  });

  it('a broken playbook.reins.md keeps the skill item', async () => {
    const c = ctxOf({ skills: [folder('csv-report')], playbooks: [asPlaybook('csv-report', { broken: 'Unknown block kind.' })] });
    expect(idsOf(await find(c, 'csv report'))).toEqual(['skill:csv-report']);
  });

  it('a name a workflow or template holds (no skill playbook of that name) keeps the skill item', async () => {
    const c = ctxOf({ skills: [folder('csv-report')], playbooks: [{ id: 'csv-report', purpose: 'The workflow of that name.' }] });
    expect(idsOf(await find(c, 'csv report')).sort()).toEqual(['playbook:csv-report', 'skill:csv-report']);
  });

  it('a skill with disable-model-invocation is neither item for the agent', async () => {
    const c = ctxOf({ skills: [{ ...folder('csv-report'), userOnly: true }], playbooks: [] });
    expect(countsLine(c)).toBe('');
  });
});

describe('W52 fits, stem, names, other kinds, playbook skills', () => {
  const filler = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ id: `skill:gen${i}`, kind: 'skill', name: `gen${i}`, line: `Item ${i}`, words: `gen${i} alpha${i} beta${i} gamma${i} file code` }));
  const one = (id: string, words: string): Item => ({ id, kind: 'skill', name: id.split(':')[1]!, line: words, words: `${id.split(':')[1]} ${words}` });
  const ids = (xs: Item[]) => xs.map((i) => i.id);
  const WP = 'Use when you have a spec or requirements for a multi-step task, before touching code';
  const TDD = 'TDD: enforce RED-GREEN-REFACTOR, tests before code.';
  const world = () => ctxOf({
    skills: [...Array.from({ length: 40 }, (_, i) => skill(`gen${i}`, `Item ${i} alpha${i} beta${i} file code`)), skill('writing-plans', WP), skill('test-driven-development', TDD)],
    playbooks: [{ id: 'template-milestone', purpose: 'Plans a milestone, builds each task with tests first, merges and reviews.', skills: ['writing-plans', 'test-driven-development'] }],
  });

  it('fits: the playbook that fits comes back and its line names its skills', () => {
    const hits = fits('plan and build feature X with tests', items(world()), new Set());
    expect(ids(hits)).toContain('playbook:template-milestone');
    expect(hintOf(hits, new Set(['writing-plans', 'test-driven-development']))).toContain('Uses skills: writing-plans, test-driven-development.');
  });

  it('hintOf: the Uses skills list comes after the 100 character cut and says what is not installed', () => {
    const long: Item = { id: 'playbook:p', kind: 'playbook', name: 'p', line: 'x'.repeat(300), words: 'p', uses: ['a', 'b'] };
    const out = hintOf([long], new Set(['a']));
    expect(out).toContain(`- playbook:p: ${'x'.repeat(97)}... Uses skills: a, b (not installed here).`);
  });

  it('fits: "yo" and "thanks, looks good" give nothing', () => {
    expect(fits('yo', filler(400), new Set())).toEqual([]);
    expect(fits('thanks, looks good', filler(400), new Set())).toEqual([]);
    expect(fits('thanks, looks good', [...filler(40), one('skill:ty', 'Write thank-you notes')], new Set())).toEqual([]);
  });

  it('fits: at most 6, never tool:reins_parallel, no path words, skips loaded ids', () => {
    const many = Array.from({ length: 9 }, (_, i) => one(`skill:t${i}`, 'x', ));
    const list = [...filler(20), ...many.map((m) => ({ ...m, triggers: ['zorblax'] })), { id: 'tool:reins_parallel', kind: 'tool', name: 'reins_parallel', line: 'Run pieces in parallel.', words: 'reins_parallel Run pieces in parallel', triggers: ['zorblax'] }];
    const hits = fits('zorblax now', list, new Set());
    expect(hits).toHaveLength(6);
    expect(ids(hits)).not.toContain('tool:reins_parallel');
    expect(ids(fits('zorblax now', list, new Set(['skill:t0']))).includes('skill:t0')).toBe(false);
    const media = [...filler(40), one('mcp:mcp__dv__media', 'Clips in the media pool kept by the render server.')];
    expect(fits('what does packages/server/src/mcp/pool.ts do?', media, new Set())).toEqual([]);
    expect(ids(fits('which server holds the media pool?', media, new Set()))).toEqual(['mcp:mcp__dv__media']);
  });

  it('fits: the owner\'s "Copy chat id" message gets no noise, and bare kind words are not exact names', () => {
    const msg = 'I want to add a Copy chat id item to the chat menu in the app. Do not edit any files. Tell me in 5 lines how you would go about it and which of my skills or playbooks you would use.';
    const mk = (id: string, line: string, words = line): Item => ({ id, kind: id.split(':')[0]!, name: id.split(':')[1]!, line, words: `${id.split(':')[1]} ${words}` });
    const list = [
      ...filler(40),
      mk('skill:skill', 'Manage local skills - list, add, remove, search, edit, setup wizard'),
      mk('block:playbook', 'Runs another playbook as one step.'),
      mk('skill:localsend-send', 'Use when sending files to William\'s PC (or any LocalSend receiver) over Tailscale. One script, no setup.'),
      mk('playbook:template-explain', 'Reads the project and explains how it is built, how to run it and how to test it. Changes nothing.', 'Explain this project Reads the project and explains how it is built, how to run it and how to test it. Changes nothing.'),
      mk('skill:copywriting', 'When the user wants to write, rewrite, or improve marketing copy for any page, including homepages.'),
      mk('tool:reins_background', 'List or stop this chat\'s background jobs.'),
      mk('playbook:template-add-feature', 'Writes one failing test at a time and the code that makes it pass, until every requirement has a test.', 'Add a feature Writes one failing test at a time and the code that makes it pass, until every requirement has a test.'),
    ];
    const hits = ids(fits(msg, list, new Set()));
    for (const noise of ['skill:skill', 'block:playbook', 'skill:localsend-send', 'skill:copywriting']) expect(hits).not.toContain(noise);
    // template-add-feature does not pass the floor: its name and line share only "add" with the message, and a word under 4 letters is not a telling word. Empty beats noise.
    expect(hits).toEqual([]);
    // A bare kind word in a message is not the exact name of the skill named "skill" (or of anything else).
    expect(ids(fits('which skill fits here', list, new Set()))).toEqual([]);
  });

  it('stem: plan finds writing-plans, tests finds a skill that says test', async () => {
    expect(idsOf(await find(world(), 'plan'))).toContain('skill:writing-plans');
    const c = ctxOf({ skills: [...Array.from({ length: 10 }, (_, i) => skill(`g${i}`, `Does thing${i}`)), skill('runner', 'Run one test at a time')] });
    expect(idsOf(await find(c, 'tests'))).toContain('skill:runner');
  });

  it('a find with a kind adds the other kinds that match', async () => {
    const out = await find(world(), 'plan feature tests', 'playbook');
    expect(out.split('\n').at(-1)).toMatch(/^Other kinds that match: (skill:[a-z-]+(, )?)+\.$/);
    expect(out).toContain('skill:writing-plans');
    expect(out).toContain('skill:test-driven-development');
    expect(await find(ctxOf({ playbooks: [{ id: 'solo', purpose: 'Only playbook here.' }] }), 'solo', 'playbook')).not.toContain('Other kinds');
  });

  it('namesBlock: the rule, then every name by row, sorted; empty for no items', () => {
    const c = ctxOf({
      skills: [skill('pdf', 'Read PDF files.'), skill('deploy', 'Ship it.'), skill('chart', 'Draw.')],
      playbooks: [{ id: 'fix-tests', purpose: 'x' }],
      specs: [spec('reins_parallel', 'x')],
    });
    const out = namesBlock(items(c));
    expect(out).toContain('Before you reply, scan the installed names below.');
    expect(out).toContain('Naming one is not using it');
    expect(out).toContain('<installed>\nSkills: chart, deploy, pdf\nPlaybooks: fix-tests\nReins tools: reins_parallel\n</installed>');
    expect(out).not.toContain('Blocks:');
    expect(out).not.toContain('MCP tools:');
    expect(namesBlock([])).toBe('');
  });

  it('namesBlock: MCP names by server with the prefix once; 250 names are small and every one loads by its full name', () => {
    const tools = Array.from({ length: 250 }, (_, i) => tool(`server${i % 10}`, `do_thing_${i}`, 'x'));
    const c = ctxOf({ tools });
    const all = items(c);
    const out = namesBlock(all);
    expect(out).toContain('MCP tools (put the prefix in front of the name):\nmcp__server0__: do_thing_0, do_thing_10,');
    expect(out).toContain('Load by the name shown (an MCP tool with its prefix)');
    for (let s = 0; s < 10; s++) expect(out.split(`mcp__server${s}__`)).toHaveLength(2);
    for (let i = 0; i < 250; i++) expect(out).toMatch(new RegExp(`[ ]do_thing_${i}(,|\\n)`));
    const mcp = out.slice(out.indexOf('MCP tools'), out.indexOf('\n</installed>'));
    expect(Math.ceil(mcp.length / 4)).toBeLessThan(1150);
    for (const t of tools) expect(resolve(c, t.name, all)).toMatchObject({ item: { name: t.name } });
  });

  it('namesBlock: 400 skills, no cut', () => {
    const c = ctxOf({ skills: Array.from({ length: 400 }, (_, i) => skill(`pinned-skill-${i}`, 'x')) });
    const out = namesBlock(items(c));
    for (let i = 0; i < 400; i++) expect(out).toContain(`pinned-skill-${i}`);
  });

  it('a playbook load names the skills its steps use, and which are not installed', async () => {
    const c = ctxOf({ skills: [skill('writing-plans', 'x')], playbooks: [{ id: 'm', purpose: 'Plan.', steps: 'Do.', skills: ['writing-plans', 'nope'] }] });
    const { text } = await loadItem(c, 'playbook:m');
    expect(text).toContain('Skills its steps use: writing-plans, nope (not installed here). Load each with reins_load before its step.');
  });
});