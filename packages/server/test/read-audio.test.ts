// W35 K0b2: Read sends a sound file as media (the chat plays it); other binary is still refused.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Media, Policy } from '@reins/core';
import { confine } from '../src/loop/paths.js';
import { findTool, type ToolCtx } from '../src/loop/tools.js';

const WRITE_MODE: Policy = { mode: 'write', guards: [], allowShell: true };
let cwd = '';
beforeEach(() => { cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ra-'))); });
afterEach(() => { fs.rmSync(cwd, { recursive: true, force: true }); });

const putMedia: ToolCtx['putMedia'] = async (buf, name) => ({ kind: 'audio', mime: 'audio/mpeg', name, size: buf.length, sha: 'b'.repeat(64), tokens: 0 }) as Media;
async function read(file: string) {
  const ctx: ToolCtx = { cwd, home: path.join(cwd, 'home'), policy: () => WRITE_MODE, signal: new AbortController().signal, redact: (t) => t, redactAll: (t) => t, platform: process.platform, putMedia };
  const at = confine(file, { cwd, home: ctx.home, platform: ctx.platform });
  if (!at.ok) throw new Error(at.reason);
  return await findTool('Read')!.run!({ file_path: file }, ctx, { abs: at.abs, root: at.root });
}

describe('Read of a sound', () => {
  it('a small mp3 is one audio media', async () => {
    fs.writeFileSync(path.join(cwd, 'a.mp3'), Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 1)]));
    const out = await read('a.mp3');
    expect(out.isError).toBeUndefined();
    expect(out.media).toHaveLength(1);
    expect(out.media![0]!.kind).toBe('audio');
  });
  it('other binary is still refused', async () => {
    fs.writeFileSync(path.join(cwd, 'b.dat'), Buffer.from([1, 2, 0, 3]));
    const out = await read('b.dat');
    expect(out.isError).toBe(true);
    expect(out.media).toBeUndefined();
  });
});
