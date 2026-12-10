// W34 J1: the keep guard (spec D4): unreadable files in the folder are never overwritten or deleted by a tool on the first try.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Policy } from '@reins/core';
import { keepList } from '../src/keep.js';
import { writeTargets } from '../src/loop/shell-guard.js';
import { rig, toolResults } from './loop-harness.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
let tmp = '';
let cwd = '';
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-keep-')));
  cwd = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(cwd, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'executable'), 'binary');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// Node on Windows reads no ACL for R_OK, so the unreadable file is faked by the access call; a real chmod test runs on POSIX.
const unreadable = (...names: string[]) => {
  const real = fs.accessSync;
  vi.spyOn(fs, 'accessSync').mockImplementation(((p: fs.PathLike, mode?: number) => {
    if (names.includes(path.basename(String(p)))) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    return real(p, mode);
  }) as typeof fs.accessSync);
};

describe('keepList', () => {
  it('keeps an unreadable file (tracked or not, in a subfolder too) and skips readable ones, .git and node_modules', () => {
    fs.writeFileSync(path.join(cwd, 'readable.txt'), 'x');
    fs.writeFileSync(path.join(cwd, 'sub', 'tool'), 'x');
    fs.mkdirSync(path.join(cwd, 'node_modules'));
    fs.writeFileSync(path.join(cwd, 'node_modules', 'executable'), 'x');
    unreadable('executable', 'tool');
    expect(keepList(cwd).sort()).toEqual([path.join(cwd, 'executable'), path.join(cwd, 'sub', 'tool')].sort());
  });

  it('goes at most 3 levels down', () => {
    const deep = path.join(cwd, 'a', 'b', 'c', 'd');
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'a', 'b', 'ok'), 'x');
    fs.writeFileSync(path.join(deep, 'too-deep'), 'x');
    unreadable('ok', 'too-deep');
    expect(keepList(cwd)).toEqual([path.join(cwd, 'a', 'b', 'ok')]);
  });

  it('a file whose open for read is refused is kept, though accessSync passes (the Windows ACL deny) (P2)', () => {
    fs.writeFileSync(path.join(cwd, 'sub', 'ref'), 'x');
    const real = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      if (path.basename(String(p)) === 'ref') throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      return (real as (...a: unknown[]) => number)(p, ...rest);
    }) as typeof fs.openSync);
    expect(keepList(cwd)).toEqual([path.join(cwd, 'sub', 'ref')]);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a real mode-000 file is kept', () => {
    const f = path.join(cwd, 'locked');
    fs.writeFileSync(f, 'x');
    fs.chmodSync(f, 0);
    try {
      expect(keepList(cwd)).toEqual([f]);
    } finally {
      fs.chmodSync(f, 0o600);
    }
  });
});

describe('writeTargets', () => {
  const exe = () => path.join(cwd, 'executable');
  const hits = (cmd: string, read?: (f: string) => string | undefined) => writeTargets(cmd, cwd, read).includes(exe());

  it('hits the commands that write or delete a path', () => {
    for (const cmd of [
      'go build -o executable .',
      'go build -oexecutable .',
      'gcc x.c --output executable',
      'gcc x.c --output=executable',
      'cp a executable',
      'mv a executable',
      'cat x > executable',
      'cat x >> executable',
      'echo hi | tee executable',
      'rm executable',
      'rm -f executable',
      'Remove-Item executable',
      'Set-Content executable "x"',
      'Out-File executable',
      'Copy-Item a -Destination executable',
      'cd sub && go build -o ../executable',
    ]) expect(hits(cmd), cmd).toBe(true);
  });

  it('does not hit a read or a run', () => {
    for (const cmd of ['./executable --help', 'cat executable', 'ls -l executable', 'cp executable b', 'mv executable executable.orig', 'go build -o other .']) expect(hits(cmd), cmd).toBe(false);
  });

  it('reads one script level: ./x.sh, bash x.sh, powershell -File x.ps1', () => {
    const files: Record<string, string> = {
      [path.join(cwd, 'compile.sh')]: '#!/bin/sh\ngo build -o executable .\n',
      [path.join(cwd, 'b.ps1')]: 'Set-Content executable x',
      [path.join(cwd, 'deep.sh')]: './compile.sh',
    };
    const read = (f: string) => files[f];
    expect(hits('./compile.sh', read)).toBe(true);
    expect(hits('bash compile.sh', read)).toBe(true);
    expect(hits('powershell -File b.ps1', read)).toBe(true);
    expect(hits('./deep.sh', read)).toBe(false); // one level only
    expect(hits('./compile.sh')).toBe(false); // no reader, no scan
    expect(hits('./missing.sh', read)).toBe(false);
  });
});

describe('the engine', () => {
  const shell = process.platform === 'win32' ? 'PowerShell' : 'Bash';
  const first = async (settings: { shellWriteGuard?: boolean }, calls: Array<{ name: string; input: Record<string, unknown> }>, runs = false) => {
    const r = await rig('openai-chat', { strictPairs: true, host: { ...(runs ? { shellEnv: () => ({ ...process.env }) } : {}), settings: { maxCallsPerTurn: 0, ...settings } } });
    try {
      for (const [i, c] of calls.entries()) r.push({ toolCalls: [{ id: `c${i}`, name: c.name, args: JSON.stringify(c.input) }] });
      r.push({ text: 'ok' });
      const s = await r.open({ cwd, policy: () => WRITE_MODE, keep: () => [path.join(cwd, 'executable')] });
      await s.turn('go');
      // Each request carries the whole history: the newest result is the last.
      return calls.map((_, i) => toolResults(r.fake.requests[i + 1]!.body).at(-1)!.content as string);
    } finally {
      await r.cleanup();
    }
  };

  it('refuses the first ./compile.sh with the words and runs the second', async () => {
    fs.writeFileSync(path.join(cwd, 'compile.sh'), 'go build -o executable .\n');
    const call = { name: shell, input: { command: './compile.sh' } };
    const [a, b] = await first({}, [call, call]);
    expect(a).toContain('Not run: this would overwrite (or delete) ./executable.');
    expect(a).toContain('mv executable executable.orig');
    expect(a).toContain('do the same again');
    expect(b).not.toContain('Not run: this would');
  });

  it('refuses a direct build once and a rm too', async () => {
    const [a, b] = await first({}, [{ name: shell, input: { command: 'go build -o executable .' } }, { name: shell, input: { command: 'rm executable' } }]);
    expect(a).toContain('Not run: this would');
    expect(b).toContain('Not run: this would');
  });

  it('refuses a Write once, then runs it', async () => {
    const call = { name: 'Write', input: { file_path: 'executable', content: 'new' } };
    const [a, b] = await first({}, [call, call]);
    expect(a).toContain('Not run: this would overwrite (or delete) ./executable.');
    expect(b).not.toContain('Not run: this would');
  });

  it('refuses an Edit once too', async () => {
    const [a] = await first({}, [{ name: 'Edit', input: { file_path: 'executable', old_string: 'binary', new_string: 'x' } }]);
    expect(a).toContain('Not run: this would');
  });

  it('a build that the command text does not show still gets named: told at the start, and after the file changed (P2)', async () => {
    // build.js is no `./x.sh`, so the text scan cannot see what it writes
    fs.writeFileSync(path.join(cwd, 'build.js'), "require('fs').writeFileSync('executable', 'my own build')\n");
    const [a, b] = await first({}, [{ name: shell, input: { command: 'node build.js' } }, { name: shell, input: { command: 'node -v' } }], true);
    expect(a).toContain('./executable is a reference file you cannot read');
    expect(a).toContain('build to another name');
    expect(a).toContain('You replaced ./executable, the reference you cannot read; it is gone. Do not build over it again; build to another name.');
    expect(b).not.toContain('executable'); // said once: neither the start words nor the change again
    expect(fs.readFileSync(path.join(cwd, 'executable'), 'utf8')).toBe('my own build');
  });

  it('a shell command that leaves the reference alone gets only the start words, once', async () => {
    const [a, b] = await first({}, [{ name: shell, input: { command: 'node -v' } }, { name: shell, input: { command: 'node -v' } }], true);
    expect(a).toContain('is a reference file you cannot read');
    expect(a).not.toContain('You replaced');
    expect(b).not.toContain('reference file');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a real mode-000 file, found by keepList, is told about and named when a build replaces it (P2)', async () => {
    const f = path.join(cwd, 'executable');
    fs.chmodSync(f, 0);
    fs.writeFileSync(path.join(cwd, 'build.js'), "const fs = require('fs'); fs.rmSync('executable'); fs.writeFileSync('executable', 'mine')\n");
    const r = await rig('openai-chat', { strictPairs: true, host: { shellEnv: () => ({ ...process.env }), settings: { maxCallsPerTurn: 0 } } });
    try {
      r.push({ toolCalls: [{ id: 'c0', name: 'Bash', args: JSON.stringify({ command: 'node build.js' }) }] }, { text: 'ok' });
      const s = await r.open({ cwd, policy: () => WRITE_MODE, keep: () => keepList(cwd) });
      await s.turn('go');
      const out = toolResults(r.fake.requests[1]!.body).at(-1)!.content as string;
      expect(out).toContain('is a reference file you cannot read');
      expect(out).toContain('You replaced ./executable');
    } finally {
      await r.cleanup();
    }
  });

  it('a deleted reference is named too', async () => {
    fs.writeFileSync(path.join(cwd, 'rm.js'), "require('fs').unlinkSync('executable')\n");
    const [a] = await first({}, [{ name: shell, input: { command: 'node rm.js' } }], true);
    expect(a).toContain('You deleted ./executable, the reference you cannot read; it is gone.');
  });

  it('shellWriteGuard false runs the first', async () => {
    const [a] = await first({ shellWriteGuard: false }, [{ name: shell, input: { command: 'go build -o executable .' } }]);
    expect(a).not.toContain('Not run: this would');
  });

  it('a file that is not kept is untouched by the guard', async () => {
    const [a] = await first({}, [{ name: 'Write', input: { file_path: 'other.txt', content: 'x' } }]);
    expect(a).not.toContain('Not run: this would');
  });
});
