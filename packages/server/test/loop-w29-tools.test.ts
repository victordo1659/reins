// W29 TL: the tool gaps closed in code: descriptions, Grep context and paging, loose Edit, newest-first Glob, TodoWrite, read before write, the shell guard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Policy } from '@reins/core';
import { confine } from '../src/loop/paths.js';
import { checkInput, findTool, offered, toolSpecs, type ToolCtx, type ToolOut } from '../src/loop/tools.js';
import { fileWriteWords } from '../src/loop/shell-guard.js';
import { systemPrompt } from '../src/loop/system.js';
import { SETTINGS } from '../src/settings.js';
import { WIRES, rig, toolResults, type Rig } from './loop-harness.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
let tmp = '';
let cwd = '';
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w29tl-')));
  cwd = path.join(tmp, 'proj');
  fs.mkdirSync(cwd);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (rel: string, text: string) => {
  const abs = path.join(cwd, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
};
const ctxOf = (extra: Partial<ToolCtx> = {}): ToolCtx => ({
  cwd, home: path.join(tmp, 'home'), policy: () => WRITE_MODE, signal: new AbortController().signal, redact: (t, m) => (m === undefined ? t : t.slice(0, m)), redactAll: (t) => t, platform: process.platform, ...extra,
});
async function run(name: string, input: Record<string, unknown>, ctx = ctxOf()): Promise<ToolOut> {
  const tool = findTool(name)!;
  const at = confine((input[tool.path?.arg ?? ''] as string | undefined) ?? '.', { cwd: ctx.cwd, home: ctx.home, platform: ctx.platform });
  if (!at.ok) throw new Error(at.reason);
  return await tool.run!(input, ctx, { abs: at.abs, root: at.root });
}
const desc = (n: string) => findTool(n)!.description;

describe('1. description text', () => {
  it('Write, Edit, Grep, Read and the shell timeout say what the audit asked', () => {
    expect(desc('Write')).toContain('Read an existing file first');
    expect(desc('Write')).toContain('do not read the file again');
    expect(desc('Edit')).toContain('a number, a tab, then the text');
    expect(desc('Edit')).toContain('do not read the file again');
    expect(desc('Grep')).toContain('not grep or rg in the shell');
    expect(desc('Grep')).toContain('line by line');
    expect(desc('Read')).toContain('Read only the part you need');
    expect((findTool('Bash')!.schema.properties.timeout as { description: string }).description).toContain('returns as soon as the command ends, so set it high');
  });

  it('the system prompt tells the model to batch independent calls, and only when there are tools', () => {
    const p = (tools: string[]) => systemPrompt({ cwd, platform: 'linux', tools, nonce: 'n' }).system;
    expect(p(['Read', 'Write'])).toContain('make them all in the same reply');
    expect(p([])).not.toContain('same reply');
  });
});

describe('2. Grep context', () => {
  beforeEach(() => put('a.txt', ['l1', 'l2', 'HIT a', 'l4', 'l5', 'l6', 'l7', 'l8', 'HIT b', 'l10'].join('\n') + '\n'));

  it('-C 1: hits with :, context with -, a gap marked --', async () => {
    expect((await run('Grep', { pattern: 'HIT', '-C': 1 })).text).toBe('a.txt-2-l2\na.txt:3:HIT a\na.txt-4-l4\n--\na.txt-8-l8\na.txt:9:HIT b\na.txt-10-l10');
  });

  it('close hits share their context with no repeat and no gap', async () => {
    expect((await run('Grep', { pattern: 'HIT', '-C': 5 })).text.split('\n')).toEqual(['a.txt-1-l1', 'a.txt-2-l2', 'a.txt:3:HIT a', 'a.txt-4-l4', 'a.txt-5-l5', 'a.txt-6-l6', 'a.txt-7-l7', 'a.txt-8-l8', 'a.txt:9:HIT b', 'a.txt-10-l10']);
  });

  it('no -C: as before, and more than 10 is refused by the input check', async () => {
    expect((await run('Grep', { pattern: 'HIT' })).text).toBe('a.txt:3:HIT a\na.txt:9:HIT b');
    expect(checkInput(findTool('Grep')!, { pattern: 'x', '-C': 11 })).toContain('at most 10');
  });

  it('a gap is also marked between two files', async () => {
    put('b.txt', 'HIT c\n');
    expect((await run('Grep', { pattern: 'HIT c|HIT a', '-C': 1 })).text).toBe('a.txt-2-l2\na.txt:3:HIT a\na.txt-4-l4\n--\nb.txt:1:HIT c');
  });
});

describe('3. Edit loose fallback', () => {
  const edit = (input: Record<string, unknown>) => run('Edit', { file_path: 'f.ts', ...input });

  it('matches when indentation and trailing spaces differ, keeps the file indentation, and says it was loose', async () => {
    put('f.ts', 'function a() {\n    if (x) {   \n        go();\n    }\n}\n');
    const out = await edit({ old_string: 'if (x) {\n    go();\n}', new_string: 'if (y) {\n    stop();\n}' });
    expect(out.isError).toBeUndefined();
    expect(out.text).toContain('matched loosely');
    expect(fs.readFileSync(path.join(cwd, 'f.ts'), 'utf8')).toBe('function a() {\n    if (y) {\n        stop();\n    }\n}\n');
  });

  it('an exact match is not reported as loose', async () => {
    put('f.ts', 'a\nb\n');
    expect((await edit({ old_string: 'a', new_string: 'c' })).text).toBe('Edited f.ts: replaced 1 occurrence.');
  });

  it('two loose places: refused, file unchanged', async () => {
    put('f.ts', '  x();\n\tx();\n');
    const out = await edit({ old_string: '    x();', new_string: 'y();' });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('was not found');
    expect(fs.readFileSync(path.join(cwd, 'f.ts'), 'utf8')).toBe('  x();\n\tx();\n');
  });

  it('never with replace_all', async () => {
    put('f.ts', '    x();\n');
    const out = await edit({ old_string: '\tx();', new_string: 'y();', replace_all: true });
    expect(out.isError).toBe(true);
    expect(fs.readFileSync(path.join(cwd, 'f.ts'), 'utf8')).toBe('    x();\n');
  });

  it('different text is still not found, and a CRLF file stays CRLF', async () => {
    put('f.ts', '  a\r\n  b\r\n');
    expect((await edit({ old_string: 'zzz', new_string: 'q' })).isError).toBe(true);
    expect((await edit({ old_string: 'a\nb', new_string: 'c\nd' })).text).toContain('matched loosely');
    expect(fs.readFileSync(path.join(cwd, 'f.ts'), 'utf8')).toBe('  c\r\n  d\r\n');
  });

  const refusedLoose = async (file: string, text: string, input: Record<string, unknown>) => {
    put(file, text);
    const out = await run('Edit', { file_path: file, ...input });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('was not found');
    expect(fs.readFileSync(path.join(cwd, file), 'utf8')).toBe(text);
  };

  it('uneven nesting (YAML): lines that differ by different amounts are refused, not shifted', async () => {
    await refusedLoose('f.yml', 'a:\n  b: 1\nc: 2\n', { old_string: '  b: 1\n  c: 2', new_string: '  b: 2\n  c: 3' });
  });

  it('tabs against spaces (Makefile): refused, the tab is never replaced by spaces', async () => {
    await refusedLoose('Makefile', 'all:\n\tgcc -o a a.c\n', { old_string: '    gcc -o a a.c', new_string: '    gcc -o b a.c' });
  });

  it('a tab-indented file: the same tab shift on every line is taken and stays tabs; spaces in old_string against tabs are refused', async () => {
    put('f.py', 'def f():\n\tif x:\n\t\tgo()\n');
    const ok = await edit({ file_path: 'f.py', old_string: 'if x:\n\tgo()', new_string: 'if y:\n\tstop()' });
    expect(ok.isError).toBeUndefined();
    expect(ok.text).toContain('read the changed lines');
    expect(fs.readFileSync(path.join(cwd, 'f.py'), 'utf8')).toBe('def f():\n\tif y:\n\t\tstop()\n');
    await refusedLoose('g.py', 'def f():\n\tif x:\n\t\tgo()\n', { old_string: '    if x:\n        go()', new_string: '    if y:\n        stop()' });
  });

  it('an old_string that ends with a line break adds no blank line', async () => {
    put('f.ts', '  a();\n  b();\n');
    const out = await edit({ old_string: '    a();\n', new_string: '    c();\n' });
    expect(out.text).toContain('matched loosely');
    expect(fs.readFileSync(path.join(cwd, 'f.ts'), 'utf8')).toBe('  c();\n  b();\n');
  });
});

describe('4. Grep paging and path globs', () => {
  it('head_limit cuts and names the next offset; offset skips', async () => {
    put('a.txt', 'hit 1\nhit 2\nhit 3\nhit 4\nhit 5\n');
    expect((await run('Grep', { pattern: 'hit', head_limit: 2 })).text).toBe('a.txt:1:hit 1\na.txt:2:hit 2\n[results cut at 2: use offset 2 for more]');
    expect((await run('Grep', { pattern: 'hit', head_limit: 2, offset: 2 })).text).toBe('a.txt:3:hit 3\na.txt:4:hit 4\n[results cut at 2: use offset 4 for more]');
    expect((await run('Grep', { pattern: 'hit', head_limit: 2, offset: 4 })).text).toBe('a.txt:5:hit 5');
  });

  it('paging works for files too', async () => {
    for (const n of ['a', 'b', 'c']) put(`${n}.txt`, 'x\n');
    expect((await run('Grep', { pattern: 'x', output_mode: 'files_with_matches', offset: 1, head_limit: 1 })).text).toBe('b.txt\n[results cut at 1: use offset 2 for more]');
  });

  it('a glob with a slash matches the path below the search folder; one without matches the name', async () => {
    put('src/a/x.ts', 'needle\n');
    put('lib/x.ts', 'needle\n');
    put('src/y.js', 'needle\n');
    expect((await run('Grep', { pattern: 'needle', glob: 'src/**/*.ts', output_mode: 'files_with_matches' })).text).toBe('src/a/x.ts');
    expect((await run('Grep', { pattern: 'needle', glob: '*.ts', output_mode: 'files_with_matches' })).text.split('\n').sort()).toEqual(['lib/x.ts', 'src/a/x.ts']);
  });
});

describe('5. Glob is newest first', () => {
  it('orders by modification time before anything is cut', async () => {
    for (const [n, t] of [['old', 1], ['new', 3], ['mid', 2]] as const) fs.utimesSync(put(`${n}.txt`, ''), t * 1000, t * 1000);
    expect((await run('Glob', { pattern: '*.txt' })).text).toBe('new.txt\nmid.txt\nold.txt');
  });
});

describe('6. TodoWrite', () => {
  it('echoes the whole list back, and the empty list says so', async () => {
    const first = await run('TodoWrite', { todos: [{ content: 'read', status: 'completed' }, { content: 'fix', status: 'in_progress' }] });
    expect(first.text).toBe('Task list:\n1. [x] read\n2. [~] fix');
    expect((await run('TodoWrite', { todos: [{ content: 'ship', status: 'pending' }] })).text).toBe('Task list:\n1. [ ] ship');
    expect((await run('TodoWrite', { todos: [] })).text).toBe('Task list is empty.');
  });

  it('rejects a wrong status or a missing field before it runs', () => {
    const t = findTool('TodoWrite')!;
    expect(checkInput(t, { todos: [{ content: 'a', status: 'done' }] })).toContain('must be one of');
    expect(checkInput(t, { todos: [{ content: 'a' }] })).toContain('"status" is required');
    expect(checkInput(t, { todos: 'no' })).toContain('must be a list');
    expect(checkInput(t, { todos: [{ content: 'a', status: 'pending' }] })).toBeUndefined();
  });

  it('is a core tool: offered on every platform with no path and no approval, and short', () => {
    for (const p of ['linux', 'win32', 'darwin'] as const) expect(offered(p).map((t) => t.name)).toContain('TodoWrite');
    const t = findTool('TodoWrite')!;
    expect(t.class).toBe('read');
    expect(t.path).toBeUndefined();
    expect(t.description.length).toBeLessThan(260);
    expect(JSON.stringify(toolSpecs('linux').find((s) => s.name === 'TodoWrite')).length).toBeLessThan(900);
  });
});

describe('7. read before write', () => {
  const reads = () => ({ reads: new Map<string, number>() });

  it('an existing file that was not read is refused by Write and Edit; a new file passes', async () => {
    const ctx = ctxOf(reads());
    put('old.txt', 'one\n');
    const w = await run('Write', { file_path: 'old.txt', content: 'x' }, ctx);
    expect(w.isError).toBe(true);
    expect(w.text).toContain('Read it first');
    const e = await run('Edit', { file_path: 'old.txt', old_string: 'one', new_string: 'two' }, ctx);
    expect(e.isError).toBe(true);
    expect(e.text).toContain('old.txt has not been read in this chat, so nothing was changed.');
    expect(fs.readFileSync(path.join(cwd, 'old.txt'), 'utf8')).toBe('one\n');
    expect((await run('Write', { file_path: 'new.txt', content: 'n' }, ctx)).isError).toBeUndefined();
  });

  it('after a Read both work, and Reins\' own write keeps the file readable-for-write', async () => {
    const ctx = ctxOf(reads());
    put('old.txt', 'one\n');
    await run('Read', { file_path: 'old.txt' }, ctx);
    expect((await run('Edit', { file_path: 'old.txt', old_string: 'one', new_string: 'two' }, ctx)).isError).toBeUndefined();
    expect((await run('Edit', { file_path: 'old.txt', old_string: 'two', new_string: 'three' }, ctx)).isError).toBeUndefined();
    expect((await run('Write', { file_path: 'old.txt', content: 'four\n' }, ctx)).isError).toBeUndefined();
    expect((await run('Edit', { file_path: 'old.txt', old_string: 'four', new_string: '5' }, ctx)).isError).toBeUndefined();
    // a file made by Write counts as read
    await run('Write', { file_path: 'made.txt', content: 'm\n' }, ctx);
    expect((await run('Edit', { file_path: 'made.txt', old_string: 'm', new_string: 'n' }, ctx)).isError).toBeUndefined();
  });

  it('a file changed after the read is refused until it is read again', async () => {
    const ctx = ctxOf(reads());
    const abs = put('old.txt', 'one\n');
    await run('Read', { file_path: 'old.txt' }, ctx);
    fs.writeFileSync(abs, 'changed\n');
    fs.utimesSync(abs, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const out = await run('Edit', { file_path: 'old.txt', old_string: 'changed', new_string: 'x' }, ctx);
    expect(out.text).toContain('old.txt changed since you read it, so nothing was changed.');
    await run('Read', { file_path: 'old.txt' }, ctx);
    expect((await run('Edit', { file_path: 'old.txt', old_string: 'changed', new_string: 'x' }, ctx)).isError).toBeUndefined();
  });

  const TAIL = ' The lines around old_string are below and count as a read. If the edit is still right, send the same call again.';
  const numbered = (n: number, text: string) => `${String(n).padStart(6)}\t${text}`;

  it('a refused Edit of an unread file shows 60 lines each side, changes nothing, and the same Edit then works', async () => {
    const ctx = ctxOf(reads());
    const body = Array.from({ length: 200 }, (_, i) => `line ${i + 1};`).join('\n') + '\n';
    const abs = put('big.txt', body);
    const input = { file_path: 'big.txt', old_string: 'line 100;', new_string: 'changed;' };
    const out = await run('Edit', input, ctx);
    expect(out.isError).toBe(true);
    const [head, ...lines] = out.text.split('\n');
    expect(head).toBe(`big.txt has not been read in this chat, so nothing was changed.${TAIL}`);
    expect(lines).toHaveLength(121);
    expect(lines[0]).toBe(numbered(40, 'line 40;'));
    expect(lines.at(-1)).toBe(numbered(160, 'line 160;'));
    expect(fs.readFileSync(abs, 'utf8')).toBe(body);
    expect((await run('Edit', input, ctx)).isError).toBeUndefined();
    expect(fs.readFileSync(abs, 'utf8')).toContain('changed;');
  });

  it('the same for a file changed after the read', async () => {
    const ctx = ctxOf(reads());
    const abs = put('old.txt', 'one\n');
    await run('Read', { file_path: 'old.txt' }, ctx);
    fs.writeFileSync(abs, 'two\n');
    fs.utimesSync(abs, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const input = { file_path: 'old.txt', old_string: 'two', new_string: '3' };
    expect((await run('Edit', input, ctx)).text).toBe(`old.txt changed since you read it, so nothing was changed.${TAIL}\n${numbered(1, 'two')}`);
    expect((await run('Edit', input, ctx)).isError).toBeUndefined();
    expect(fs.readFileSync(abs, 'utf8')).toBe('3\n');
  });

  it('CRLF: old_string with plain line breaks finds its lines, and the same Edit works', async () => {
    const ctx = ctxOf(reads());
    const abs = put('w.txt', 'a\r\nb\r\nc\r\n');
    const input = { file_path: 'w.txt', old_string: 'a\nb', new_string: 'x\ny' };
    expect((await run('Edit', input, ctx)).text.split('\n').slice(1)).toEqual([numbered(1, 'a'), numbered(2, 'b'), numbered(3, 'c')]);
    expect((await run('Edit', input, ctx)).isError).toBeUndefined();
    expect(fs.readFileSync(abs, 'utf8')).toBe('x\r\ny\r\nc\r\n');
  });

  it.each([
    ['no match', 'one\n', 'zzz'],
    ['two matches', 'one\none\n', 'one'],
    ['lines too long to show', `one ${'x'.repeat(13_000)}\n`, 'one'],
    ['not UTF-8', Buffer.from([0x6f, 0x6e, 0x65, 0xff, 0x0a]), 'one'],
  ])('%s: today\'s refusal, and the file stays unread', async (_name, body, old) => {
    const ctx = ctxOf(reads());
    fs.writeFileSync(path.join(cwd, 'f.txt'), body);
    const out = await run('Edit', { file_path: 'f.txt', old_string: old, new_string: 'q' }, ctx);
    expect(out.text).toBe('f.txt already exists and has not been read in this chat. Read it first.');
    expect(ctx.reads!.size).toBe(0);
    expect((await run('Write', { file_path: 'f.txt', content: 'x' }, ctx)).text).toContain('Read it first');
  });

  it('a saved key in the shown lines is redacted', async () => {
    const ctx = ctxOf({ ...reads(), redactAll: (t) => t.replaceAll('sk-SECRET', '[redacted]') });
    put('k.txt', 'key = sk-SECRET\nname = a\n');
    const out = await run('Edit', { file_path: 'k.txt', old_string: 'name = a', new_string: 'name = b' }, ctx);
    expect(out.text).toContain('[redacted]');
    expect(out.text).not.toContain('sk-SECRET');
  });

  it('a file time that a float stat rounds up to the next millisecond is the same time for Read, Edit and Write', async () => {
    const ctx = ctxOf(reads());
    put('odd.txt', 'one\n');
    // A sub-millisecond part above .9998 (about 1 file in 5,000) comes out one ms high from a float stat and exact from a bigint one. Some file
    // systems cannot hold such a time, so the float answer is made here: the plain stat reads one ms high, the bigint stat is the real one.
    const real = fs.lstatSync;
    const spy = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
      const st = real(p, o as never) as fs.Stats;
      return o?.bigint ? st : new Proxy(st, { get: (t, k) => (k === 'mtimeMs' ? t.mtimeMs + 1 : Reflect.get(t, k)) });
    }) as typeof fs.lstatSync);
    try {
      await run('Read', { file_path: 'odd.txt' }, ctx);
      expect((await run('Edit', { file_path: 'odd.txt', old_string: 'one', new_string: 'two' }, ctx)).isError).toBeUndefined();
      expect((await run('Edit', { file_path: 'odd.txt', old_string: 'two', new_string: 'three' }, ctx)).isError).toBeUndefined();
      expect((await run('Write', { file_path: 'odd.txt', content: 'four\n' }, ctx)).isError).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('a file Read refuses (binary, too big) still counts as read, so Write can replace it', async () => {
    const ctx = ctxOf(reads());
    fs.writeFileSync(path.join(cwd, 'u16.txt'), Buffer.from('﻿hi\r\n', 'utf16le'));
    expect((await run('Write', { file_path: 'u16.txt', content: 'x' }, ctx)).text).toContain('Read it first');
    expect((await run('Read', { file_path: 'u16.txt' }, ctx)).text).toContain('looks like a binary file');
    expect((await run('Write', { file_path: 'u16.txt', content: 'x' }, ctx)).isError).toBeUndefined();
  });

  it('a host with no map is not held to the rule', async () => {
    put('old.txt', 'one\n');
    expect((await run('Write', { file_path: 'old.txt', content: 'x' })).isError).toBeUndefined();
  });
});

describe.each(WIRES)('7. through the engine, on %s', (wire) => {
  const rigs: Rig[] = [];
  afterEach(async () => {
    for (const r of rigs.splice(0)) await r.cleanup();
  });
  const call = (id: string, name: string, args: unknown) => ({ id, name, args: JSON.stringify(args) });
  const calls = (...c: ReturnType<typeof call>[]) => ({ toolCalls: c });

  it('a Write of an unread file is refused, a Read then Write works; a resumed chat needs one new Read', async () => {
    const r = await rig(wire, { strictPairs: true });
    rigs.push(r);
    const file = put('old.txt', 'one\n');
    r.push(
      calls(call('c1', 'Write', { file_path: 'old.txt', content: 'blind' })),
      calls(call('c2', 'Read', { file_path: 'old.txt' }), call('c3', 'Write', { file_path: 'old.txt', content: 'two\n' })),
      { text: 'done' },
    );
    const s1 = await r.open({ cwd, policy: () => WRITE_MODE });
    const id = s1.sessionId;
    await s1.turn('go');
    expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toContain('Read it first');
    expect(toolResults(r.fake.requests[2]!.body).slice(-1)[0]!.content).toMatch(/^Wrote 4 bytes/);
    expect(fs.readFileSync(file, 'utf8')).toBe('two\n');
    await s1.close();

    r.push(calls(call('c4', 'Write', { file_path: 'old.txt', content: 'after resume' })), calls(call('c5', 'Read', { file_path: 'old.txt' }), call('c6', 'Write', { file_path: 'old.txt', content: 'three\n' })), { text: 'ok' });
    const s2 = await r.open({ cwd, policy: () => WRITE_MODE, sessionId: id });
    await s2.turn('again');
    const n = r.fake.requests.length;
    expect(toolResults(r.fake.requests[n - 2]!.body).slice(-1)[0]!.content).toContain('Read it first');
    expect(toolResults(r.fake.requests[n - 1]!.body).slice(-1)[0]!.content).toMatch(/^Wrote 6 bytes/);
    expect(fs.readFileSync(file, 'utf8')).toBe('three\n');
  });

  it('the lines of a refused Edit count as a read only after the reply\'s calls: a later Write or Edit in the same reply is still refused', async () => {
    const r = await rig(wire, { strictPairs: true });
    rigs.push(r);
    const file = put('old.txt', 'one\n');
    const fix = { file_path: 'old.txt', old_string: 'one', new_string: 'two' };
    r.push(calls(call('c1', 'Edit', fix), call('c2', 'Write', { file_path: 'old.txt', content: 'blind' }), call('c3', 'Edit', fix)), calls(call('c4', 'Edit', fix)), { text: 'done' });
    await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
    const first = toolResults(r.fake.requests[1]!.body).map((x) => x.content);
    expect(first[0]).toContain('count as a read');
    expect(first[1]).toContain('Read it first');
    expect(first[2]).toContain('count as a read');
    expect(toolResults(r.fake.requests[2]!.body).slice(-1)[0]!.content).toMatch(/^Edited old\.txt/);
    expect(fs.readFileSync(file, 'utf8')).toBe('two\n');
  });

  it('a refused Edit, a Read and a good Edit in one reply leave the new file time: the next Edit works', async () => {
    const r = await rig(wire, { strictPairs: true });
    rigs.push(r);
    const file = put('old.txt', 'one\n');
    fs.utimesSync(file, new Date(2000, 0, 1), new Date(2000, 0, 1));   // the Edit's write is sure to change the time
    r.push(
      calls(call('c1', 'Edit', { file_path: 'old.txt', old_string: 'one', new_string: 'two' }), call('c2', 'Read', { file_path: 'old.txt' }), call('c3', 'Edit', { file_path: 'old.txt', old_string: 'one', new_string: 'two' })),
      calls(call('c4', 'Edit', { file_path: 'old.txt', old_string: 'two', new_string: 'three' })),
      { text: 'done' },
    );
    await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
    expect(toolResults(r.fake.requests[1]!.body).map((x) => x.content)[2]).toMatch(/^Edited old\.txt/);
    expect(toolResults(r.fake.requests[2]!.body).slice(-1)[0]!.content).toMatch(/^Edited old\.txt/);
    expect(fs.readFileSync(file, 'utf8')).toBe('three\n');
  });

  it('TodoWrite runs through the engine with no question asked', async () => {
    let asks = 0;
    const r = await rig(wire, { strictPairs: true, host: { onApprove: async () => (asks++, { behavior: 'deny' as const, message: 'no' }) } });
    rigs.push(r);
    r.push(calls(call('t1', 'TodoWrite', { todos: [{ content: 'a', status: 'in_progress' }] })), { text: 'ok' });
    await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
    expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toBe('Task list:\n1. [~] a');
    expect(asks).toBe(0);
  });
});

describe('8. shell guard', () => {
  const refused = [
    // the jq run
    "cd /workspace && cat > main.go <<'EOF'\npackage main\n\nfunc main() {}\nEOF",
    "cat > f.txt <<EOF\nhello\nEOF",
    "cat >> f.txt <<'EOF'\nmore\nEOF",
    "cat <<EOF > f.txt\nhello\nEOF",
    "cat <<'EOF' >f.txt\nhello\nEOF",
    "cat > /tmp/x.py << 'PY'\nprint(1)\nPY",
    "cat <<-EOF > f.txt\n\thello\n\tEOF",
    "tee f.txt <<EOF\nhello\nEOF",
    "tee -a f.txt <<'EOF'\nhello\nEOF",
    "cat <<EOF | tee f.txt\nhello\nEOF",
    "mkdir -p a && cat > a/b.txt <<EOF\nx\nEOF\nls a",
    "sed -i 's/a/b/' f.txt",
    "sed -i.bak 's/a/b/' f.txt",
    "sed -ni '1p' f.txt",
    "sed --in-place -e 's/a/b/' f.txt",
    "sed -E -i 's/a+/b/' f.txt",
    "find . -name '*.ts' -exec sed -i 's/a/b/' {} +",
    "git ls-files | xargs sed -i 's/a/b/'",
    "perl -pi -e 's/a/b/' f.txt",
    "perl -i.bak -pe 's/a/b/' f.txt",
    "/usr/bin/sed -i s/a/b/ f.txt",
    'echo "line one\nline two" > f.txt',
    'echo -e "a\\nb" >> f.txt',
    "printf 'a\\nb\\n' > f.txt",
    "@'\ntext\nmore\n'@ | Set-Content f.txt",
    '@"\ntext\n"@ | Out-File f.txt',
    "@'\nx\n'@ > f.txt",
  ];
  const allowed = [
    'make > build.log',
    'make 2> err.txt',
    'make > build.log 2>&1',
    'make &> all.log',
    'npm test >> log.txt',
    'cmd > out.txt',
    'ls | grep foo',
    'git commit -m "msg" && git push',
    'git diff > changes.patch',
    'git log --oneline | head -5',
    'echo hello',
    'echo done > .flag',
    'echo "one line" >> notes.txt',
    'printf "%s" x > f.txt',
    'cat f.txt',
    'cat a.txt b.txt > merged.txt',
    'cat <<EOF\nprinted only\nEOF',
    "python - <<'PY'\nprint(1)\nPY",
    "python - <<'PY' > out.txt\nprint(1)\nPY",
    "git commit -F - <<'EOF'\nmessage\nEOF",
    "psql -f - <<EOF > result.txt\nselect 1;\nEOF",
    "bash <<'EOF'\ncat > not-a-write.txt\nEOF",
    "sed -n '1,5p' f.txt",
    "sed 's/a/b/' f.txt > out.txt",
    "sed -e 's/a/b/' f.txt",
    "perl -ne 'print if /x/' f.txt",
    "perl -Mstrict -e 'print 1'",
    "grep -i sed f.txt",
    'git log --grep "sed -i"',
    "echo 'sed -i is refused'",
    'ls 2>/dev/null',
    'cmd > /dev/null 2>&1',
    'cmd > NUL',
    'tee build.log < in.txt',
    'make | tee build.log',
    'cat f.txt | tee copy.txt',
    "grep -rn 'a\\nb' src > hits.txt",
    'Get-ChildItem | Out-File list.txt',
    'Set-Content f.txt "one line"',
    '@\'\ntext\n\'@ | Write-Output',
    // the review's false positives
    'cat <<EOF\nhi\nEOF\nnpm test | tee test.log',
    'echo "C:\\tools\\node\\bin" >> paths.txt',
    'echo "C:\\npm\\new" >> paths.txt',
    'printf \'x=%s\\n\' "$v" >> "$GITHUB_OUTPUT"',
    "printf '%s\\n' dist >> .gitignore",
    "printf '%s\\n' one two > f.txt",
  ];
  it.each(refused)('refuses %j', (cmd) => {
    expect(fileWriteWords(cmd), cmd).toMatch(/^Blocked by Reins: .*(Write|Edit)/);
  });
  it.each(allowed)('allows %j', (cmd) => {
    expect(fileWriteWords(cmd), cmd).toBeUndefined();
  });

  it('names the right tool', () => {
    expect(fileWriteWords("cat > f <<EOF\nx\nEOF")).toContain('Use Write for a whole file, or Edit');
    expect(fileWriteWords('sed -i s/a/b/ f')).toContain('Use Edit');
    expect(fileWriteWords('sed -i s/a/b/ f')).not.toContain('Write');
  });

  it('is on both shell tools, next to the Reins home refusal, which still comes first', () => {
    const rc = { home: path.join(tmp, '.reins'), cwd, platform: process.platform };
    for (const name of ['Bash', 'PowerShell']) {
      const tool = findTool(name)!;
      expect(tool.refuse!({ command: "cat > f <<'EOF'\nx\nEOF" }, rc)).toContain('Use Write');
      expect(tool.refuse!({ command: 'make > build.log' }, rc)).toBeUndefined();
      expect(tool.refuse!({ command: `cat ${path.join(rc.home, 'secrets.json')}` }, rc)).not.toContain('Use Write');
    }
  });

  it('the cat heredoc counts for its own pipeline only', () => {
    expect(fileWriteWords('cat <<EOF | tee f.txt\nhi\nEOF')).toContain('Use Write');
    expect(fileWriteWords('cat <<EOF\nhi\nEOF\nmake | tee f.txt')).toBeUndefined();
    expect(fileWriteWords('cat <<EOF && ls | tee f.txt\nhi\nEOF')).toBeUndefined();
  });

  it('shellGuard false turns the check off on both shell tools; the Reins home refusal stays', () => {
    const rc = { home: path.join(tmp, '.reins'), cwd, platform: process.platform };
    for (const name of ['Bash', 'PowerShell']) {
      const tool = findTool(name)!;
      const sed = { command: "sed -i 's/a/b/' f.txt" };
      expect(tool.refuse!(sed, { ...rc, shellGuard: true })).toContain('Use Edit');
      expect(tool.refuse!(sed, rc)).toContain('Use Edit');
      expect(tool.refuse!(sed, { ...rc, shellGuard: false })).toBeUndefined();
      expect(tool.refuse!({ command: `cat ${path.join(rc.home, 'secrets.json')}` }, { ...rc, shellGuard: false })).toBeDefined();
    }
  });

  it('the setting is shellWriteGuard, on by default, a boolean, and the engine passes it to the tool', async () => {
    expect(SETTINGS.shellWriteGuard.default).toBe(true);
    expect(SETTINGS.shellWriteGuard.valid(false)).toBe(true);
    expect(SETTINGS.shellWriteGuard.valid('no')).toBe(false);
    const r = await rig('openai-chat', { strictPairs: true, host: { settings: { maxCallsPerTurn: 0, shellWriteGuard: false } } });
    try {
      const shellName = process.platform === 'win32' ? 'PowerShell' : 'Bash';
      r.push({ toolCalls: [{ id: 's1', name: shellName, args: JSON.stringify({ command: "sed -i 's/a/b/' nothing.txt" }) }] }, { text: 'ok' });
      await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).not.toContain('Use Edit');
    } finally {
      await r.cleanup();
    }
  });

  it('a body that looks like a command is not read as one, and a refused heredoc is a plain refusal through the engine', async () => {
    expect(fileWriteWords("python - <<'PY'\nopen('f','w').write('a')\necho \"a\\nb\" > f\nsed -i x y\nPY")).toBeUndefined();
    const r = await rig('openai-chat', { strictPairs: true });
    try {
      r.push({ toolCalls: [{ id: 's1', name: findTool('Bash')!.name === 'Bash' && process.platform !== 'win32' ? 'Bash' : 'PowerShell', args: JSON.stringify({ command: "cat > f.txt <<'EOF'\nhi\nEOF" }) }] }, { text: 'ok' });
      await (await r.open({ cwd, policy: () => WRITE_MODE })).turn('go');
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toContain('Use Write for a whole file');
      expect(fs.existsSync(path.join(cwd, 'f.txt'))).toBe(false);
    } finally {
      await r.cleanup();
    }
  });
});
