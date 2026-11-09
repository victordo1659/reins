// The contract with Knowl 5.28.1 (always runs): the recorded tools/list checks every call before it is sent,
// and every typed function reads the recorded answers. The REAL group (memory-knowl-real.test.ts) re-records both fixtures.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCall, context, enumOf, feedback, query, queryOne, store, timeline, ToolError, update, type Answer, type Client, type Tool } from '../src/mods/memory-knowl/client.js';

const read = (name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'));
const tools: Tool[] = read('knowl-tools-5.28.1.json').tools;
const answers: Record<string, Answer> = read('knowl-answers-5.28.1.json').answers;
const NEED = ['knowl_query', 'knowl_store', 'knowl_update', 'knowl_context'];
const SAMPLE: Record<string, Record<string, unknown>> = {
  knowl_store: { category: 'fact', title: 'T', content: 'C', tags: ['a'], source: 'reins', affectedPaths: ['a.ts'], provenance: 'observed', conflictKey: 'k', conflictExclusive: false, supersedes: 'x', local: false },
  knowl_query: { query: 'words', id: 'abc', status: 'active', tags: ['a'], limit: 5, explain: true, scope: 'local' },
  knowl_update: { id: 'abc', title: 'T', content: 'C', category: 'decision', status: 'archived' },
  knowl_context: { tokenBudget: 500 },
  knowl_feedback: { itemId: 'abc', useful: true },
  knowl_timeline: { itemId: 'abc' },
};
const text = (label: string) => answers[label].content[0].text!;
const hex = (s: string) => s.match(/[0-9a-f]{16}/)![0];
/** A client that answers every call with one recorded answer. */
const fake = (a: Answer): Client => ({ tools, serverVersion: '5.28.1', call: async () => a, close() {}, exited: Promise.resolve() });
const said = (...lines: string[]): Answer => ({ content: lines.map((t) => ({ type: 'text', text: t })) });
const failed = (t: string): Answer => ({ content: [{ type: 'text', text: t }], isError: true });

describe('the fixtures', () => {
  it('2 every tool the backend needs is in the recorded tools/list', () => {
    for (const n of NEED) expect(tools.map((t) => t.name), n).toContain(n);
  });
  it('4 the category and status enums are the twelve words the app guard relies on', () => {
    expect(enumOf(tools, 'knowl_store', 'category').sort()).toEqual(['architecture', 'constraint', 'decision', 'fact', 'goal', 'skill', 'state']);
    expect(enumOf(tools, 'knowl_update', 'status').sort()).toEqual(['active', 'archived', 'deprecated', 'rejected', 'superseded']);
  });
});

describe('checkCall', () => {
  it('1 passes the sample input of each typed function', () => {
    for (const [tool, input] of Object.entries(SAMPLE)) expect(() => checkCall(tools, tool, input), tool).not.toThrow();
  });
  it('1 refuses a category outside the enum, naming the field', () => {
    expect(() => checkCall(tools, 'knowl_store', { ...SAMPLE.knowl_store, category: 'nope' })).toThrow(/category/);
    expect(() => checkCall(tools, 'knowl_store', { ...SAMPLE.knowl_store, category: 'nope' })).toThrow(ToolError);
  });
  it('1 refuses a store with no title', () => {
    const { title: _t, ...rest } = SAMPLE.knowl_store;
    expect(() => checkCall(tools, 'knowl_store', rest)).toThrow(/title/);
  });
  it('1 refuses a query of 501 characters and takes one of 500', () => {
    expect(() => checkCall(tools, 'knowl_query', { query: 'x'.repeat(501) })).toThrow(/query/);
    expect(() => checkCall(tools, 'knowl_query', { query: 'x'.repeat(500) })).not.toThrow();
  });
  it('1 refuses a context call that sends tokens and no tokenBudget', () => {
    expect(() => checkCall(tools, 'knowl_context', { tokens: 500 })).toThrow(/tokenBudget|tokens/);
    expect(() => checkCall(tools, 'knowl_context', { tokenBudget: 50 })).toThrow(/tokenBudget/);
    expect(() => checkCall(tools, 'knowl_context', { tokenBudget: 4001 })).toThrow(/tokenBudget/);
  });
  it('refuses a limit above 25, a tag list of the wrong type and a tool that is not there', () => {
    expect(() => checkCall(tools, 'knowl_query', { limit: 26 })).toThrow(/limit/);
    expect(() => checkCall(tools, 'knowl_query', { tags: 'a' })).toThrow(/tags/);
    expect(() => checkCall(tools, 'knowl_gone', {})).toThrow(/knowl_gone/);
  });
});

describe('the parsers, on the recorded answers', () => {
  it('3 store: a new item, a duplicate, a conflict, and a store that replaces another', async () => {
    expect(await store(fake(answers.storeOk), SAMPLE.knowl_store as never)).toEqual({ id: hex(text('storeOk')) });
    expect(await store(fake(answers.storeDuplicate), SAMPLE.knowl_store as never)).toEqual({ id: hex(text('storeDuplicate')), duplicate: true });
    expect(await store(fake(answers.storeConflict), SAMPLE.knowl_store as never)).toEqual({ conflict: true });
    // the id of the NEW item, not the predecessor named later in the text
    expect(await store(fake(answers.storeSupersedes), SAMPLE.knowl_store as never)).toEqual({ id: hex(text('storeSupersedes')) });
  });
  it('3 update gives the id', async () => {
    expect(await update(fake(answers.update), { id: 'x', status: 'archived' })).toEqual({ id: hex(text('update')) });
  });
  it('3 query: a list of rows, an empty list with a note after it, and one item by id', async () => {
    const rows = await query(fake(answers.queryList), { query: 'x' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: hex(text('queryList')), category: 'fact', title: 'Reins test port beta' });
    expect(rows[0].namespace).toBeUndefined();
    expect((await query(fake(answers.queryDefault), { query: 'x' })).map((r) => r.title)).toEqual(['Reins test plain note']);
    expect(await query(fake(said('[]', 'RECALL CHAIN: the store missed. A note follows the empty list.')), { query: 'x' })).toEqual([]);
    expect(await queryOne(fake(answers.queryById), 'x')).toMatchObject({ id: hex(text('queryById')), category: 'fact', status: 'active', provenance: 'observed', title: 'Reins test port beta' });
  });
  it('3 query asks for this repo only: scope local beside explain, and the by-id read sends neither', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const spy: Client = { ...fake(answers.queryList), call: async (_n, input) => { sent.push(input); return answers.queryList; } };
    await query(spy, { query: 'x' });
    await queryOne(spy, 'abc');
    expect(sent[0]).toMatchObject({ explain: true, scope: 'local' });
    expect(sent[1]).toEqual({ id: 'abc' });
  });
  it('3 a row that carries a namespace keeps it', async () => {
    const rows = await query(fake(said(JSON.stringify([{ id: 'a1', category: 'fact', title: 'T', content: 'C', namespace: 'global' }]))), { query: 'x' });
    expect(rows[0].namespace).toBe('global');
  });
  it('3 context gives the sections, each item with only category, title and content', async () => {
    const ctx = await context(fake(answers.context), 500);
    expect(ctx.sections.map((s) => s.name)).toEqual(['Pinned constraints', 'Relevant knowledge']);
    // the served `namespace` of each item is dropped: only these three fields remain
    expect(ctx.sections[1].items).toContainEqual({ category: 'fact', title: 'Reins test port beta', content: 'The reins test service listens on port 4200.' });
  });
  it('3 timeline gives the entries, and `more` when a second block says the list was cut', async () => {
    const t = await timeline(fake(answers.timeline), 'x');
    expect(t.entries).toEqual([{ at: expect.stringMatching(/^2026-/), text: 'The reins test service listens on port 4200.' }]);
    expect(t.more).toBe(false);
    const cut = await timeline(fake(said(text('timeline'), 'TIMELINE TRUNCATED: showing the 5 most recent of 9 assertions.')), 'x');
    expect(cut.more).toBe(true);
    expect(cut.entries).toHaveLength(1);
  });
  it('3 feedback is a success when the answer is not an error', async () => {
    await expect(feedback(fake(answers.feedback), 'x', true)).resolves.toBeUndefined();
    await expect(feedback(fake(failed('no')), 'x', true)).rejects.toBeInstanceOf(ToolError);
  });
  it('3 an error answer with no match throws ToolError holding the first line, cut to 200', async () => {
    const long = `${'w'.repeat(300)}\nsecond line`;
    const err = await queryOne(fake(failed(long)), 'x').catch((e) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toBe('w'.repeat(200));
    await expect(queryOne(fake(answers.notFound), 'nope')).rejects.toThrow(/No knowledge item "nope"/);
  });
  it('3 a store answer that is an error but not a conflict is a ToolError', async () => {
    await expect(store(fake(failed('Error executing tool "knowl_store": disk full')), SAMPLE.knowl_store as never)).rejects.toBeInstanceOf(ToolError);
  });
});
