import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { systemPrompt } from '../src/loop/system.js';
import { WIRES, loopTmp, rig, type Rig } from './loop-harness.js';

const BLOCK = '## Memory\nUses tabs for indentation.';
const parts = { cwd: 'D:/work', platform: 'win32' as const, tools: ['Read'], nonce: 'n0nce' };

describe('the API engine prompt holds the memory block (spec 7)', () => {
  it('the block comes after the AGENTS.md part', () => {
    const p = systemPrompt({ ...parts, instructions: [{ name: 'AGENTS.md', text: 'Use spaces.' }], memory: BLOCK }).system;
    expect(p).toContain(BLOCK);
    expect(p.indexOf(BLOCK)).toBeGreaterThan(p.indexOf('[AGENTS.md ends]'));
  });

  it('the block is there without AGENTS.md too, and none is added when unset', () => {
    expect(systemPrompt({ ...parts, memory: BLOCK }).system.endsWith(BLOCK)).toBe(true);
    expect(systemPrompt({ ...parts, instructions: [{ name: 'AGENTS.md', text: 'Use spaces.' }] }).system).not.toContain('## Memory');
  });
});

describe.each(WIRES)('an open with memory, on %s', (wireId) => {
  const rigs: Rig[] = [];
  afterEach(async () => {
    for (const r of rigs.splice(0)) await r.cleanup();
  });

  it('every turn sends the block taken at open, after AGENTS.md; an open without memory sends none', async () => {
    const cwd = loopTmp('loop-memory');
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'Use spaces.\n');
    const r = await rig(wireId);
    rigs.push(r);
    r.push({ text: 'one' }, { text: 'two' }, { text: 'three' });
    const s = await r.open({ cwd, memory: BLOCK });
    await s.turn('a');
    await s.turn('b');
    for (const req of r.fake.requests) {
      const text = JSON.stringify(req.body);
      expect(text).toContain('Uses tabs for indentation.');
      expect(text.indexOf('Uses tabs for indentation.')).toBeGreaterThan(text.indexOf('[AGENTS.md ends]'));
    }
    await (await r.open({ cwd })).turn('c');
    expect(JSON.stringify(r.fake.requests.at(-1)!.body)).not.toContain('Uses tabs for indentation.');
  });
});
