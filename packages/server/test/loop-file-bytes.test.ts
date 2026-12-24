// The bytes Write and Edit leave behind: line ends, letters that are not UTF-8, and whole lines taken out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confine } from '../src/loop/paths.js';
import { findTool, type ToolCtx, type ToolOut } from '../src/loop/tools.js';

let tmp = '';
let cwd = '';
let ctx: ToolCtx;
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-bytes-')));
  cwd = path.join(tmp, 'proj');
  fs.mkdirSync(cwd);
  ctx = {
    cwd, home: path.join(tmp, 'home'), policy: () => ({ mode: 'write', guards: [], allowShell: true }), signal: new AbortController().signal,
    redact: (t: string, m?: number) => (m === undefined ? t : t.slice(0, m)), redactAll: (t: string) => t, platform: process.platform, reads: new Map(),
  } as unknown as ToolCtx;
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function run(name: string, input: Record<string, unknown>): Promise<ToolOut> {
  const at = confine(input.file_path as string, { cwd, home: ctx.home, platform: process.platform });
  if (!at.ok) throw new Error(at.reason);
  return await findTool(name)!.run!(input, ctx, { abs: at.abs, root: at.root });
}
const get = (n: string) => fs.readFileSync(path.join(cwd, n));
/** The file with `text`, read, then edited: the answer and what the file holds. */
async function edited(text: string, old_string: string, new_string: string, replace_all = false) {
  fs.writeFileSync(path.join(cwd, 'f'), text);
  await run('Read', { file_path: 'f' });
  const r = await run('Edit', { file_path: 'f', old_string, new_string, replace_all });
  return { said: r.text, bad: !!r.isError, text: get('f').toString() };
}

describe('Edit keeps the line ends of each place', () => {
  it('LF lines of a file with one stray CRLF stay LF', async () => {
    const r = await edited('#!/bin/sh\necho one\necho two\n# pasted\r\necho end\n', 'echo one\necho two\n', 'echo 1\necho 2\n');
    expect(r.text).toBe('#!/bin/sh\necho 1\necho 2\n# pasted\r\necho end\n');
  });
  it('the CRLF line of a mixed file stays CRLF', async () => {
    expect((await edited('a\nb\r\nc\n', 'b', 'x\ny')).text).toBe('a\nx\r\ny\r\nc\n');
  });
  it('replace_all finds the text over both kinds', async () => {
    const r = await edited('a\nb\nx\r\na\r\nb\r\n', 'a\nb', 'Q', true);
    expect(r.said).toContain('replaced 2 occurrences');
    expect(r.text).toBe('Q\nx\r\nQ\r\n');
  });
  it('a CRLF file stays CRLF, at its last line without a break too', async () => {
    expect((await edited('a\r\nb\r\nc', 'c', 'd\ne')).text).toBe('a\r\nb\r\nd\r\ne');
    expect((await edited('a\r\nb\r\n', 'a\r\nb\r\n', 'x\r\n')).text).toBe('x\r\n');
  });
  it('the same text over both kinds is not unique', async () => {
    expect(await edited('a\nb\nx\na\r\nb\r\n', 'a\nb', 'Q')).toMatchObject({ bad: true, said: expect.stringContaining('2 times') });
  });
  it('an LF file is untouched but for the edit, with $ and lone CR as text', async () => {
    expect((await edited('a\rb\nc\n', 'c', '$& $1')).text).toBe('a\rb\n$& $1\n');
  });
});

describe('a loose Edit', () => {
  it('that takes a whole line out leaves no blank line', async () => {
    expect((await edited('def f():\n    a = 1\n    b = 2\n    c = 3\n', 'b = 2 \n', '')).text).toBe('def f():\n    a = 1\n    c = 3\n');
  });
  it('of the last line, with no break after it, leaves the lines before', async () => {
    expect((await edited('a\n    b = 2', 'b = 2 \n', '')).text).toBe('a\n');
  });
  it('in a CRLF file writes CRLF', async () => {
    expect((await edited('x\r\n    one\r\n    two\r\ny\r\n', 'one\ntwo\n', 'uno\n\ndos\n')).text).toBe('x\r\n    uno\r\n\r\n    dos\r\ny\r\n');
  });
});

describe('Write over a file', () => {
  const written = async (bytes: string | Buffer, content: string) => {
    fs.writeFileSync(path.join(cwd, 'f'), bytes);
    await run('Read', { file_path: 'f' });
    return run('Write', { file_path: 'f', content });
  };
  it('refuses to lose the letters of a Latin-1 file, and leaves it as it was', async () => {
    const was = Buffer.from('name=caf\xe9\nport=1\n', 'latin1');
    const r = await written(was, 'name=caf\ufffd\nport=2\n');
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining('not UTF-8') });
    expect(get('f').equals(was)).toBe(true);
  });
  it('writes new text over such a file when no letter is lost', async () => {
    expect((await written(Buffer.from('caf\xe9\n', 'latin1'), 'café\n')).isError).toBeFalsy();
    expect(get('f').toString()).toBe('café\n');
  });
  it('keeps the Windows line ends and says so', async () => {
    const r = await written('@echo off\r\nset A=1\r\n', '@echo off\nset A=2\n');
    expect(get('f').toString()).toBe('@echo off\r\nset A=2\r\n');
    expect(r.text).toContain('line ends were kept');
  });
  it('leaves an LF and a mixed file to the content given', async () => {
    await written('a\nb\n', 'c\nd\n');
    expect(get('f').toString()).toBe('c\nd\n');
    await written('a\r\nb\n', 'c\nd\n');
    expect(get('f').toString()).toBe('c\nd\n');
  });
});

it('a text that fits in two overlapping places is not one place (W64)', async () => {
  const r = await edited('f(() => {\n  h(() => {\n  }\n  }\n  }\n', '  }\n  }\n', '  }\n  // here\n  }\n');
  expect(r.bad).toBe(true);
  expect(r.said).toContain('overlap');
});
