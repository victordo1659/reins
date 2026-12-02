import { describe, expect, it } from 'vitest';
import type { AgentToolSpec } from '@reins/core';
import type { Playbook } from '../src/agent-tools.js';
import type { Offered } from '../src/mcp/pool.js';
import type { Skill } from '../src/skills.js';
import { SOURCES, countsLine, find, hintOf, items, loadItem, callOf, suggest, suggestNote, type FindCtx, type Item } from '../src/finder.js';

const skill = (name: string, description: string, triggers?: string[]): Skill => ({ name, description, dir: `/s/${name}`, source: 'home', read: true, ...(triggers ? { triggers } : {}) });
const tool = (server: string, name: string, description: string): Offered & { triggers?: string[] } => ({ name: `mcp__${server}__${name}`, server, tool: name, description, inputSchema: { type: 'object', properties: {} } });
const spec = (name: string, description: string): AgentToolSpec => ({ name, description, schema: { type: 'object', properties: {} } });

interface Setup { skills?: Skill[]; playbooks?: Playbook[]; blocks?: Array<{ id: string; label: string; description: string }>; specs?: AgentToolSpec[]; tools?: Offered[]; notes?: string[]; starting?: string[]; loaded?: string[]; onOne?: (id: string) => void }
function ctxOf(s: Setup = {}): FindCtx & { said: string[] } {
  const said: string[] = [];
  return {
    skills: () => s.skills ?? [],
    readSkill: async (name, file) => `[skill ${name}]${file ? ` file ${file}` : ''}`,
    playbooks: () => s.playbooks ?? [],
    blocks: () => s.blocks ?? [],
    specs: () => s.specs ?? [],
    mcp: {
      tools: () => ({ tools: s.tools ?? [], notes: s.notes ?? [], starting: s.starting ?? [] }),
      one: async (id) => { s.onOne?.(id); return { tools: s.tools ?? [], notes: s.notes ?? [], starting: [] }; },
    },
    loaded: new Set(s.loaded ?? []),
    signal: new AbortController().signal,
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

  it('orders by BM25 on a fixed set', () => {
    expect(idsOf(find(ctx(), 'draw chart numbers'))[0]).toBe('skill:chart');
    expect(idsOf(find(ctx(), 'render scene png'))[0]).toBe('mcp:mcp__blender__render');
  });

  it('an exact name beats a higher BM25 score', () => {
    const c = ctxOf({ skills: [skill('pdf', 'Short.'), skill('office', 'pdf pdf pdf pdf: everything about pdf and pdf files')] });
    expect(idsOf(find(c, 'pdf'))[0]).toBe('skill:pdf');
    const b = ctx();
    expect(idsOf(find(b, 'blender'))).toEqual(['mcp:mcp__blender__render', 'mcp:mcp__blender__mesh']);   // the server part of a tool
  });

  it('an mcp or tool line holds the first sentence of its description only', () => {
    const c = ctxOf({ tools: [tool('fake', 'echo', 'Echo the text. It also does much more than that.')] });
    expect(find(c, 'echo')).toBe('mcp:mcp__fake__echo: Echo the text.');
  });

  it('the kind filter works and the kind enum is the SOURCES kinds', () => {
    expect(idsOf(find(ctx(), 'scene', 'mcp')).every((i) => i.startsWith('mcp:'))).toBe(true);
    expect(find(ctx(), 'scene', 'skill')).toMatch(/^No item/);
    expect(SOURCES.map((r) => r.kind)).toHaveLength(5);
    expect(new Set(SOURCES.map((r) => r.kind)).size).toBe(5);
  });

  it('marks what is loaded', () => {
    const c = ctxOf({ skills: [skill('pdf', 'Read PDF files.')], loaded: ['skill:pdf'] });
    expect(find(c, 'pdf')).toBe('skill:pdf: Read PDF files. (loaded)');
  });

  it('at most 8 lines, then how many more', () => {
    const c = ctxOf({ skills: Array.from({ length: 12 }, (_, i) => skill(`tool-${i}`, 'Handy shared word report.')) });
    const out = find(c, 'report');
    expect(idsOf(out)).toHaveLength(8);
    expect(out.split('\n').at(-1)).toBe('4 more match; use more words or a kind.');
  });

  it('says which servers are still starting, and gives a failed server\'s words once', () => {
    const c = ctxOf({ skills: [skill('pdf', 'Read PDF files.')], starting: ['Blender', 'DaVinci'], notes: ['MCP server Unity did not answer within 60 s.'] });
    const out = find(c, 'pdf');
    expect(out).toContain('Not searched yet, still starting: Blender, DaVinci.');
    expect(out.match(/Unity did not answer/g)).toHaveLength(1);
    expect(find(c, 'nothing-here-at-all')).toContain('still starting');
  });

  it('an empty query with a kind lists the first 8 and a count; with no kind it asks for words', () => {
    const c = ctxOf({ skills: Array.from({ length: 10 }, (_, i) => skill(`s${i}`, `Does thing ${i}.`)) });
    const out = find(c, '', 'skill');
    expect(idsOf(out)).toHaveLength(8);
    expect(out).toContain('10 skills in all');
    expect(find(c, '')).toMatch(/few words/);
  });
});

describe('the table', () => {
  it('counts words are right and a kind with 0 items is left out', () => {
    const c = ctxOf({ skills: [skill('a', 'x'), skill('b', 'y')], playbooks: [{ id: 'p', purpose: 'z' }], specs: [spec('reins_parallel', 'd')] });
    expect(countsLine(c, { mcp: 8 })).toBe('Installed here: 2 skills, 1 playbook, 8 MCP servers, 1 Reins tool. None is loaded. Find one with reins_find (a few words, a kind if you know it), load it with reins_load, call a loaded tool with reins_call.');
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
    expect((await loadItem(c, 'skill:pdf')).text).toBe('[skill pdf]');
    expect((await loadItem(c, 'skill:pdf', 'a/b.md')).text).toBe('[skill pdf] file a/b.md');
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

  it('for the same text, suggest ids are a subset of find ids (the same ranker)', () => {
    const c = ctxOf({
      skills: [...Array.from({ length: 30 }, (_, i) => skill(`s${i}`, `Does generic thing number${i} with file code`)), skill('chart', 'Draw a chart from a table of numbers.'), skill('pdf', 'Read, fill and merge PDF files.')],
      tools: [tool('blender', 'render', 'Render the open scene to a PNG.')],
    });
    for (const text of ['draw a chart from a table of numbers and merge the pdf', 'render the scene to a png with blender', 'thanks, looks good']) {
      const hinted = ids(suggest(text, items(c), new Set()));
      const found = idsOf(find(c, text, undefined, 1000));
      for (const id of hinted) expect(found, text).toContain(id);
    }
  });

  it('the hint and the note use the one line form of find', () => {
    const list = [one('skill:pdf', 'Read PDF files.')];
    expect(hintOf(list)).toBe('[Reins note, not from the user] These installed items may fit this message. Load one with reins_load if it fits; if not, ignore this note.\n- skill:pdf: Read PDF files.');
    expect(suggestNote([...list, one('skill:b', 'x')])).toBe('Suggested: skill:pdf, skill:b.');
  });
});
