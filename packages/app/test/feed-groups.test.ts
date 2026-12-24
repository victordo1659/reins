import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Feed } from '../src/FeedView.js';
import type { LogRow } from '@reins/server/store.js';
import { initial, mergeOutput, reduceAll } from '../src/state.js';
import { runView } from '../src/runState.js';
import { feed, isOpen, type Piece } from '../src/feed.js';
import { cutParts, holdsRow, packPieces, packRows, packWords, shortWords, turnParts, workedWords, type Packed } from '../src/feedGroups.js';
import { renderRow } from '../src/rows.js';

let seq = 0;
const row = (type: string, data: unknown = {}): LogRow => ({ sessionId: 's1', seq: ++seq, ts: 1000 * seq, type, data });
const eng = (data: object) => row('engine', data);
const call = (tool: string, id: string, input: object = {}) => eng({ type: 'tool_call', id, tool, input });
const result = (tool: string, o: object = {}) => eng({ type: 'tool_result', tool, output: 'ok', ...o });   // state.ts pairs a result by its tool
const done = (tool: string, id: string, o: object = {}) => [call(tool, id), result(tool, o)];
const text = (t: string) => eng({ type: 'text', text: t });

const build = (rows: LogRow[]) => {
  const s = reduceAll(initial(), rows, 0).sessions.s1!;
  const f = feed(mergeOutput(s.rows), runView(s), new Set(s.open));
  const k = f.pieces.filter((p): p is Extract<Piece, { type: 'turn' }> => p.type === 'turn').at(-1)!.knot;
  return { s, f, k };
};
const name = (r: LogRow) => { const d = r.data as { type?: string; id?: string; text?: string }; return r.type === 'engine' ? `${d.type}${d.id ? `:${d.id}` : d.text ? `:${d.text}` : ''}` : r.type; };

describe('cutParts (W64)', () => {
  it('a new piece never moves an older one; loose rows stay together, up to ten parts', () => {
    const of = (types: string) => [...types].map((t) => ({ type: t === 'b' ? 'bead' : 'note' })) as never;
    const cut = (types: string) => cutParts(of(types), 3).map((p) => p.length);
    expect(cut('nnnnnnn')).toEqual([3, 3, 1]);
    expect(cut('nnbbbbbnn')).toEqual([7, 2]);
    expect(cut('b'.repeat(65))).toEqual([30, 30, 5]);
    const all = 'nbbbbnnbnnnnbbbn';
    for (let i = 1; i < all.length; i++) expect(cut(all).slice(0, cut(all.slice(0, i)).length - 1)).toEqual(cut(all.slice(0, i)).slice(0, -1));
  });
});

describe('packPieces: loose rows pack too (W64)', () => {
  it("a helper's steps after the reply become one line between its words; messages and turns stay as they are", () => {
    seq = 0;
    const of = (r: LogRow): LogRow => ({ ...r, data: { ...(r.data as object), step: 'helper-1' } });
    const { s, f } = build([
      row('message', { role: 'user', text: 'go' }), text('started'), row('turn_ended', { cost: 0.01 }),
      ...[...done('Read', 'a'), ...done('Bash', 'b'), ...done('Edit', 'c')].map(of), of(text('halfway')), ...[...done('Read', 'd'), ...done('Read', 'e')].map(of),
    ]);
    const items = packPieces(f.pieces, { calls: s.calls });
    expect(items.map((p) => (p.type === 'pack' ? packWords({ ...p.p, ms: 0 }) : p.type))).toEqual(['note', 'turn', 'Worked: 1 read, 1 command, 1 edit', 'bead', 'Worked: 2 reads']);
    const inPack = s.rows.find((r) => (r.data as { id?: string }).id === 'b')!.seq;
    expect(items.map((p) => holdsRow(p, inPack))).toEqual([false, false, true, false, false]);
    expect(holdsRow(items[0]!, 1)).toBe(true);
  });
});

describe('turnParts: a finished turn splits into work, what stays, and the answer', () => {
  it('splits, and keeps questions, notes and shown media out of the work', () => {
    seq = 0;
    const { s, k } = build([
      row('message', { role: 'user', text: 'go' }), text('looking'), ...done('Read', 'a'), row('note', { text: 'hook' }),
      row('question', { id: 'q1', kind: 'gate', prompt: 'ok?' }), call('Bash', 'm'), result('Bash', { show: true, media: [{ sha: 'x', name: 'a.png', kind: 'image', mime: 'image/png' }] }),
      eng({ type: 'error', message: 'oops' }), ...done('Edit', 'e', { error: true }), text('the answer'), row('turn_ended', { cost: 0.02 }),
    ]);
    const p = turnParts(k, s.calls);
    expect(p.work.map(name)).toEqual(['text:looking', 'tool_call:a', 'tool_call:e']);
    expect(p.keep.map(name)).toEqual(['note', 'question', 'tool_call:m', 'error']);
    expect(p.answer.map(name)).toEqual(['text:the answer']);
    expect(p).toMatchObject({ steps: 3, failed: 1 });
    expect(workedWords(k, p)).toBe(`Worked for ${Math.round((k.end! - k.start) / 1000)} s, 3 steps, $0.020, 1 failed`);
  });

  it('a turn that ends on a tool call keeps its last text visible', () => {
    seq = 0;
    const { s, k } = build([row('message', { text: 'go' }), text('first'), ...done('Read', 'a'), text('last words'), ...done('Edit', 'e'), row('turn_ended')]);
    const p = turnParts(k, s.calls);
    expect(p.answer).toEqual([]);
    expect(p.keep.map(name)).toEqual(['text:last words']);
    expect(p.work.map(name)).toEqual(['text:first', 'tool_call:a', 'tool_call:e']);
  });

  it('a turn with no tools has nothing to fold', () => {
    seq = 0;
    const { s, k } = build([row('message', { text: 'hi' }), eng({ type: 'thinking', tokens: 3, text: 'hm' }), text('yo'), row('turn_ended')]);
    expect(turnParts(k, s.calls).steps).toBe(0);
  });

  it('only a done turn that nobody opened is folded', () => {
    seq = 0;
    const tools = () => [row('message', { text: 'go' }), ...done('Read', 'a'), text('ok')];
    const ended = build([...tools(), row('turn_ended')]).k;
    expect(isOpen(ended, undefined)).toBe(false);
    expect(isOpen(ended, true)).toBe(true);
    expect(isOpen(build(tools()).k, undefined), 'running').toBe(true);
    expect(isOpen(build([...tools(), row('turn_ended', { stopped: true })]).k, undefined), 'stopped').toBe(true);
    expect(isOpen(build([...tools(), row('turn_failed', { error: 'x' })]).k, undefined), 'failed').toBe(true);
  });
});

describe('the feed draws the fold', () => {
  const draw = (rows: LogRow[], open: Record<string, boolean> = {}) => {
    const { s, f } = build(rows);
    return renderToStaticMarkup(createElement(Feed, { f, sess: s, run: runView(s), act: { answer: async () => {}, resume: () => {} }, thinking: { heads: new Set<number>() }, open, onToggle: () => {}, onBlock: () => {}, logRef: { current: null }, onScroll: () => {} }));
  };
  const turn = () => { seq = 0; return [row('message', { text: 'go' }), text('looking'), ...done('Read', 'a'), text('the answer'), row('turn_ended')]; };

  it('closed: one button and the answer; open: every row', () => {
    const closed = draw(turn());
    expect(closed).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Worked for [^<]*, 1 step</);
    expect(closed).toContain('the answer');
    expect(closed).not.toContain('looking');
    expect(closed).not.toContain('class="row tool"');
    const open = draw(turn(), { 'turn:2': true });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('looking');
    expect(open).toContain('class="row tool"');
  });
});

describe('packRows: neighbouring reasoning, reads and searches become one row', () => {
  const pack = (rows: LogRow[], o: { all?: boolean; asked?: Map<number, string>; now?: number } = {}) => {
    const { s, k } = build([{ sessionId: 's1', seq: 1, ts: 1000, type: 'message', data: { text: 'go' } }, ...rows]);   // each test starts its rows at seq 2
    const heads = new Set(k.beads.filter((r) => (r.data as { type?: string }).type === 'thinking').map((r) => r.seq));
    return packRows(k.beads, { calls: s.calls, heads, asked: o.asked, now: o.now, all: o.all ?? false });
  };
  const shape = (items: Array<LogRow | Packed>) => items.map((i) => ('rows' in i ? i.rows.map(name) : name(i)));
  const reads = (...ids: string[]) => ids.flatMap((id) => done('Read', id));

  it('five reads make one row, counted', () => {
    seq = 1;
    const out = pack([...reads('a', 'b', 'c', 'd', 'e'), text('x')]);
    expect(shape(out)).toEqual([['tool_call:a', 'tool_call:b', 'tool_call:c', 'tool_call:d', 'tool_call:e'], 'text:x']);
    expect(out[0]).toMatchObject({ counts: { read: 5 }, failed: 0 });
  });

  it('a failed read in the middle breaks the group', () => {
    seq = 1;
    expect(shape(pack([...reads('a', 'b'), ...done('Read', 'x', { error: true }), ...reads('c', 'd')])))
      .toEqual([['tool_call:a', 'tool_call:b'], 'tool_call:x', ['tool_call:c', 'tool_call:d']]);
  });

  it('reasoning joins the group and searches are counted apart from reads', () => {
    seq = 1;
    const out = pack([eng({ type: 'thinking', tokens: 1, text: 'hm' }), ...reads('a'), ...done('Grep', 'g'), ...done('Glob', 'l'), ...done('web_search', 'w'), ...done('Bash', 'b'), ...reads('c')]);
    expect(shape(out)).toEqual([['thinking:hm', 'tool_call:a', 'tool_call:g', 'tool_call:l', 'tool_call:w'], 'tool_call:b', 'tool_call:c']);
    expect(out[0]).toMatchObject({ counts: { read: 1, search: 3 } });
  });

  it('one read alone, an answered call, a refused call and shown media are not packed', () => {
    seq = 1;
    expect(shape(pack(reads('a')))).toEqual(['tool_call:a']);
    seq = 1;
    const two = reads('a', 'b');
    expect(shape(pack(two, { asked: new Map([[two[0]!.seq, 'y']]) }))).toEqual(['tool_call:a', 'tool_call:b']);
    seq = 1;
    expect(shape(pack([...reads('a'), call('Read', 'r'), eng({ type: 'refusal', id: 'r', reason: 'no' }), ...reads('b')]))).not.toContainEqual(expect.arrayContaining(['tool_call:r']));
    seq = 1;
    expect(shape(pack([...reads('a'), ...done('Read', 'm', { show: true, media: [{ sha: 'x', name: 'a.png' }] })]))).toEqual(['tool_call:a', 'tool_call:m']);
  });

  it('a turn that is not done packs every finished call, and the one at work stays on screen', () => {
    seq = 1;
    const out = pack([...reads('a'), ...done('Bash', 'b'), ...done('Edit', 'e', { error: true }), ...done('knowl_query', 'k'), call('Bash', 'open')], { all: true });
    expect(shape(out)).toEqual([['tool_call:a', 'tool_call:b', 'tool_call:e', 'tool_call:k'], 'tool_call:open']);
    expect(out[0]).toMatchObject({ counts: { read: 1, command: 1, edit: 1, 'other step': 1 }, failed: 1 });
  });

  it('a call cut by Stop and the live reasoning are not packed', () => {
    seq = 1;
    const rows = [...reads('a'), ...done('Bash', 'b'), ...done('Bash', 's', { error: true, stopped: true }), eng({ type: 'thinking', tokens: 9 })];
    expect(shape(pack(rows, { all: true, now: seq }))).toEqual([['tool_call:a', 'tool_call:b'], 'tool_call:s', 'thinking']);
  });

  const watch = (kind: string) => row('watch', { kind, key: 'b', words: kind, at: 1 });
  it('a slow command that writes now and then leaves no line per silence: only the one that lasts now', () => {
    seq = 1;
    const flood = () => [watch('silent'), watch('resumed'), watch('silent'), watch('resumed')];
    const rows = [...reads('a'), call('Bash', 'slow'), ...flood(), ...flood()];
    expect(shape(pack(rows, { all: true }))).toEqual(['tool_call:a', 'tool_call:slow']);
    expect(shape(pack([...rows, watch('silent')], { all: true }))).toEqual(['tool_call:a', 'tool_call:slow', 'watch']);
    seq = 1;
    expect(shape(pack([...reads('a'), ...flood(), watch('died')]))).toEqual(['tool_call:a', 'watch']);   // also in a turn that is done; what died stays
  });

  it('a background job that ended well folds too; a live silence and a failed job do not', () => {
    seq = 1;
    expect(shape(pack([...reads('a'), watch('silent'), watch('resumed'), row('bg_started', { bg: 'b1' }), row('bg_ended', { bg: 'b1', exit: 0 }), ...done('Bash', 'b')], { all: true })))
      .toEqual([['tool_call:a', 'bg_started', 'bg_ended', 'tool_call:b']]);
    seq = 1;
    expect(shape(pack([...reads('a', 'b'), watch('silent'), row('bg_ended', { bg: 'b1', exit: 1 })], { all: true })))
      .toEqual([['tool_call:a', 'tool_call:b'], 'watch', 'bg_ended']);
  });

  it('says what was done and how long it took', () => {
    expect(packWords({ counts: { search: 8, read: 12 }, failed: 0, ms: 4000 })).toBe('Worked: 12 reads, 8 searches, 4 s');
    expect(packWords({ counts: { read: 1, search: 1 }, failed: 0, ms: 200 })).toBe('Worked: 1 read, 1 search');
    expect(packWords({ counts: { 'other step': 2, command: 3 }, failed: 1, ms: 200 })).toBe('Worked: 3 commands, 2 other steps, 1 failed');
  });
});

describe('shortWords: the feed row only', () => {
  it('makes a path relative to the chat folder, on Windows and Unix paths', () => {
    expect(shortWords('Read', { file_path: 'C:\\work\\shop\\src\\cart.js' }, 'C:\\work\\shop')).toBe('Read src\\cart.js');
    expect(shortWords('Read', { path: 'c:/work/shop/cart.js' }, 'C:\\work\\shop')).toBe('Read cart.js');
    expect(shortWords('Edit', { file_path: '/w/shop/a/b.ts' }, '/w/shop/')).toBe('Edit a/b.ts');
    expect(shortWords('Write', { path: 'src/x.ts' }, '/w/shop')).toBe('Write src/x.ts');
  });
  it('a path outside the folder becomes its last part', () => {
    expect(shortWords('Read', { file_path: 'E:\\other\\x.ts' }, 'C:\\work')).toBe('Read x.ts');
    expect(shortWords('Read', { file_path: '/w/shopping/x.ts' }, '/w/shop')).toBe('Read x.ts');
  });
  it('a command, a search and a pattern are not changed', () => {
    expect(shortWords('Bash', { command: 'npm test -- /w/shop/a' }, '/w/shop')).toBe('Run npm test -- /w/shop/a');
    expect(shortWords('Grep', { pattern: 'discount', path: '/w/shop' }, '/w/shop')).toBe('Search discount');
    expect(shortWords('Glob', { pattern: '*.ts' }, '/w')).toBe('List *.ts');
    expect(shortWords('web_search', { query: 'vitest pool' }, '/w')).toBe('Search vitest pool');
  });
  it('shows hidden characters, and says nothing for a tool with no state or no detail', () => {
    expect(shortWords('Bash', { command: 'a‮b' }, '/w')).toBe('Run a<U+202E>b');
    expect(shortWords('TodoWrite', { todos: [] }, '/w')).toBeUndefined();
    expect(shortWords('Read', {}, '/w')).toBeUndefined();
  });

  it('the row shows the short words and keeps the full ones in its title; a tool with no state loses only "Use the tool"', () => {
    const sess = reduceAll(initial(), [{ sessionId: 's1', seq: 1, ts: 1, type: 'session_created', data: { cwd: '/w/shop' } }], 0).sessions.s1!;
    const draw = (tool: string, input: object, plain: string) => renderToStaticMarkup(renderRow({ sessionId: 's1', seq: 9, ts: 1, type: 'engine', data: { type: 'tool_call', tool, input, plain } }, { sess, act: { answer: async () => {}, resume: () => {} } }) as never);
    const read = draw('Read', { file_path: '/w/shop/src/a.ts' }, 'Read the file /w/shop/src/a.ts');
    expect(read).toContain('<span class="sx-plain" title="Read the file /w/shop/src/a.ts"><span class="sx-verb">Read</span> src/a.ts</span>');
    expect(draw('knowl_query', {}, 'Use the tool knowl_query: rules')).toContain('>Knowl query: rules</span>');
  });
});
