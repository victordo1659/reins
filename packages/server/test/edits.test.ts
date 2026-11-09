import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { editOf, lineCount } from '../src/edits.js';
import { editCap } from '../src/settings.js';
import { openStore } from '../src/store.js';

const dirs: string[] = [];
const tmp = () => {
  // native: expands a Windows 8.3 temp name, so the outside and home cases are not refused by the `~1` rule instead
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-edits-')));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const MAX = 2_097_152;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
function rig() {
  const cwd = tmp();
  const home = tmp();
  fs.mkdirSync(path.join(cwd, 'src'));
  const put = (rel: string, text: string | Buffer) => fs.writeFileSync(path.join(cwd, rel), text);
  return { cwd, home, put, run: (tool: string, input: unknown, max = MAX) => editOf(cwd, home, tool, input, max) };
}

describe('lineCount', () => {
  it('counts lines', () => {
    expect(lineCount('')).toBe(0);
    expect(lineCount('a')).toBe(1);
    expect(lineCount('a\n')).toBe(1);
    expect(lineCount('a\nb')).toBe(2);
    expect(lineCount('a\r\nb\r\n')).toBe(2);
  });
});

describe('editOf: Edit', () => {
  it('locates one line and three lines, leaves the file alone, resolves against cwd', () => {
    const r = rig();
    const text = lines(20).join('\n') + '\n';
    r.put('src/a.ts', text);
    const one = { file_path: 'src/a.ts', old_string: 'line 12', new_string: 'changed' };
    expect(r.run('Edit', one)).toEqual({ file: 'src/a.ts', kind: 'edit', from: 12, to: 12, added: 1, removed: 1 });
    const three = { file_path: 'src/a.ts', old_string: 'line 12\nline 13\nline 14', new_string: 'x' };
    expect(r.run('Edit', three)).toMatchObject({ from: 12, to: 14, removed: 3, added: 1 });
    expect(fs.readFileSync(path.join(r.cwd, 'src/a.ts'), 'utf8')).toBe(text);
  });

  it('gives no range when the text or the file is missing', () => {
    const r = rig();
    r.put('src/a.ts', 'a\nb\n');
    const miss = r.run('Edit', { file_path: 'src/a.ts', old_string: 'zzz', new_string: 'y' })!;
    expect(miss.file).toBe('src/a.ts');
    expect(miss.from).toBeUndefined();
    expect(miss.to).toBeUndefined();
    const gone = r.run('Edit', { file_path: 'src/none.ts', old_string: 'a', new_string: 'y' })!;
    expect(gone.from).toBeUndefined();
  });

  it('finds an LF old_string in a CRLF file', () => {
    const r = rig();
    r.put('src/a.ts', 'one\r\ntwo\r\nthree\r\nfour\r\n');
    expect(r.run('Edit', { file_path: 'src/a.ts', old_string: 'two\nthree', new_string: 'x' })).toMatchObject({ from: 2, to: 3 });
  });

  it('replace_all spans first to last match; two matches without it give no range', () => {
    const r = rig();
    const l = lines(12).map((s, i) => (i === 2 || i === 8 ? 'dup' : s));
    r.put('src/a.ts', l.join('\n'));
    const all = r.run('Edit', { file_path: 'src/a.ts', old_string: 'dup', new_string: 'x', replace_all: true });
    expect(all).toMatchObject({ from: 3, to: 9 });
    const one = r.run('Edit', { file_path: 'src/a.ts', old_string: 'dup', new_string: 'x' })!;
    expect(one.from).toBeUndefined();
  });

  it('replace_all multiplies added and removed by the match count', () => {
    const r = rig();
    r.put('src/a.ts', 'dup\nx\ndup\ny\ndup\n');
    const all = { file_path: 'src/a.ts', old_string: 'dup', new_string: 'a\nb', replace_all: true };
    expect(r.run('Edit', all)).toEqual({ file: 'src/a.ts', kind: 'edit', from: 1, to: 5, added: 6, removed: 3 });
    expect(r.run('MultiEdit', { file_path: 'src/a.ts', edits: [{ old_string: 'dup', new_string: 'q', replace_all: true }] })).toMatchObject({ from: 1, to: 5, added: 3, removed: 3 });
  });

  it('an empty old_string on a missing file is a create; on an existing file it is not', () => {
    const r = rig();
    expect(r.run('Edit', { file_path: 'src/new.ts', old_string: '', new_string: 'a\nb\n' })).toEqual({ file: 'src/new.ts', kind: 'create', from: 1, to: 2, added: 2, removed: 0 });
    r.put('src/old.ts', 'z\n');
    expect(r.run('Edit', { file_path: 'src/old.ts', old_string: '', new_string: 'a\n' })!.kind).toBe('edit');
  });

  it('gives no range over maxBytes or for a binary file', () => {
    const r = rig();
    r.put('src/big.ts', 'x'.repeat(100) + '\nneedle\n');
    expect(r.run('Edit', { file_path: 'src/big.ts', old_string: 'needle', new_string: 'y' }, 50)!.from).toBeUndefined();
    r.put('src/bin.dat', Buffer.concat([Buffer.from('a\nneedle\n'), Buffer.from([0]), Buffer.from('tail')]));
    expect(r.run('Edit', { file_path: 'src/bin.dat', old_string: 'needle', new_string: 'y' })!.from).toBeUndefined();
  });
});

describe('editOf: Write', () => {
  it('creates, overwrites, and gives no range for an empty Write', () => {
    const r = rig();
    expect(r.run('Write', { file_path: 'src/new.ts', content: 'a\nb\nc\n' })).toEqual({ file: 'src/new.ts', kind: 'create', from: 1, to: 3, added: 3, removed: 0 });
    r.put('src/old.ts', lines(5).join('\n'));
    expect(r.run('Write', { file_path: 'src/old.ts', content: 'a\nb\n' })).toEqual({ file: 'src/old.ts', kind: 'edit', from: 1, to: 2, added: 2, removed: 5 });
    const empty = r.run('Write', { file_path: 'src/new2.ts', content: '' })!;
    expect(empty.from).toBeUndefined();
    expect(empty.to).toBeUndefined();
  });

  it('gives no removed for a file over maxBytes', () => {
    const r = rig();
    r.put('src/big.ts', 'x\n'.repeat(100));
    const e = r.run('Write', { file_path: 'src/big.ts', content: 'a\n' }, 50)!;
    expect(e.kind).toBe('edit');
    expect(e.removed).toBeUndefined();
  });
});

describe('editOf: MultiEdit, NotebookEdit, others', () => {
  it('MultiEdit gives min..max; a miss gives no range', () => {
    const r = rig();
    r.put('src/a.ts', lines(20).join('\n'));
    const edits = [{ old_string: 'line 15', new_string: 'x' }, { old_string: 'line 4', new_string: 'y' }];
    expect(r.run('MultiEdit', { file_path: 'src/a.ts', edits })).toMatchObject({ file: 'src/a.ts', kind: 'edit', from: 4, to: 15 });
    const miss = r.run('MultiEdit', { file_path: 'src/a.ts', edits: [...edits, { old_string: 'nope', new_string: 'z' }] })!;
    expect(miss.from).toBeUndefined();
  });

  it('NotebookEdit gives no range and does not read the notebook', () => {
    const r = rig();
    r.put('src/n.ipynb', '{}');
    const read = vi.spyOn(fs, 'readSync');
    expect(r.run('NotebookEdit', { notebook_path: 'src/n.ipynb', new_source: 'x' })).toEqual({ file: 'src/n.ipynb', kind: 'edit', added: 1 });
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    const e = r.run('NotebookEdit', { notebook_path: 'src/n.ipynb', new_source: 'x' })!;
    expect(e.file).toBe('src/n.ipynb');
    expect(e.from).toBeUndefined();
  });

  it('other tools and bad inputs give undefined', () => {
    const r = rig();
    expect(r.run('Read', { file_path: 'src/a.ts' })).toBeUndefined();
    expect(r.run('Bash', { command: 'ls' })).toBeUndefined();
    expect(r.run('Edit', 'nope')).toBeUndefined();
    expect(r.run('Edit', null)).toBeUndefined();
    expect(r.run('Edit', { old_string: 'a' })).toBeUndefined();
  });
});

describe('editOf: paths', () => {
  it('refuses paths outside the project or inside the home', () => {
    const r = rig();
    const outside = tmp();
    const bad = (file_path: string) => expect(r.run('Edit', { file_path, old_string: 'a', new_string: 'b' })).toBeUndefined();
    bad('../x');
    bad(path.join(outside, 'x'));
    bad('\\\\server\\share\\x');
    bad(path.join(r.home, 'x'));
  });

  it('refuses a link that leads outside the project', (ctx) => {
    const r = rig();
    const outside = tmp();
    fs.writeFileSync(path.join(outside, 'f.txt'), 'a\n');
    try {
      fs.symlinkSync(path.join(outside, 'f.txt'), path.join(r.cwd, 'src/x'));
    } catch (e) {
      if ((e as { code?: string }).code === 'EPERM') return ctx.skip();
      throw e;
    }
    expect(r.run('Edit', { file_path: 'src/x', old_string: 'a', new_string: 'b' })).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')('a FIFO returns at once with no range', async () => {
    const r = rig();
    const { execFileSync } = await import('node:child_process');
    execFileSync('mkfifo', [path.join(r.cwd, 'src/pipe')]);
    const e = r.run('Edit', { file_path: 'src/pipe', old_string: 'a', new_string: 'b' });
    expect(e?.from).toBeUndefined();
  });
});

describe('editCap', () => {
  it('clamps the setting', () => {
    const store = openStore(':memory:');
    expect(editCap(store)).toBe(2_097_152);
    store.putSetting('edits.maxBytes', 1);
    expect(editCap(store)).toBe(65_536);
    store.putSetting('edits.maxBytes', 10 ** 9);
    expect(editCap(store)).toBe(16_777_216);
    store.putSetting('edits.maxBytes', 'x');
    expect(editCap(store)).toBe(2_097_152);
  });
});
