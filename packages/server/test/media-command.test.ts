import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { spawnHeld } from '../src/proc.js';
import { callCommand } from '../src/mods/media/command.js';
import type { MediaRow } from '../src/mods/media/rows.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-media-test-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const script = (name: string, js: string) => { const p = path.join(dir, name); fs.writeFileSync(p, js); return p; };
const row = (js: string, o: Partial<MediaRow> = {}): MediaRow => ({
  id: 'c', label: 'C', does: 'speech', order: 1, format: 'command', description: 'x', program: process.execPath, output: 'file', ext: 'mp3',
  args: [script(`s${Math.random().toString(36).slice(2)}.js`, js)], ...o,
});
const env = (signal?: AbortSignal) => ({ spawn: spawnHeld, ...(signal ? { signal } : {}) });

describe('callCommand', () => {
  it('reads the file the program wrote to {out}', async () => {
    const r = row("require('fs').writeFileSync(process.argv[2], Buffer.from([1,2,3]))", { args: [script('w.js', "require('fs').writeFileSync(process.argv[2], Buffer.from([1,2,3]))"), '{out}'] });
    expect([...(await callCommand(r, { holes: {} }, env()))]).toEqual([1, 2, 3]);
  });
  it('{out} is a file in the work folder with the row ext', async () => {
    const r = row('', { ext: 'wav', output: 'stdout', args: [script('o.js', 'process.stdout.write(process.argv[2])'), '{out}'] });
    const out = (await callCommand(r, { holes: {} }, env())).toString();
    expect(path.basename(out)).toBe('out.wav');
    expect(path.dirname(out).startsWith(os.tmpdir())).toBe(true);
  });
  it('reads UTF-8 Vietnamese from stdout', async () => {
    const r = row('', { does: 'transcribe', output: 'stdout', args: [script('v.js', "process.stdout.write(Buffer.from('Xin chào, hôm nay trời đẹp quá.', 'utf8'))")] });
    expect((await callCommand(r, { holes: {} }, env())).toString('utf8')).toBe('Xin chào, hôm nay trời đẹp quá.');
  });
  it('writes {textFile} as UTF-8 and holes fill inside one arg', async () => {
    const r = row('', { output: 'stdout', args: [script('t.js', "process.stdout.write(JSON.stringify([process.argv.length, process.argv[2], require('fs').readFileSync(process.argv[3], 'utf8')]))"), '--rate={percent}', '{textFile}'] });
    const [n, rate, text] = JSON.parse((await callCommand(r, { holes: { percent: '-10%' }, text: 'chào bạn' }, env())).toString());
    expect(n).toBe(4); // node, script, two args: nothing split
    expect(rate).toBe('--rate=-10%');
    expect(text).toBe('chào bạn');
  });
  it('a hole with spaces and quotes stays one argument', async () => {
    const r = row('', { output: 'stdout', args: [script('a.js', 'process.stdout.write(JSON.stringify(process.argv.slice(2)))'), 'x {voice} y'] });
    expect(JSON.parse((await callCommand(r, { holes: { voice: 'a b" --evil' } }, env())).toString())).toEqual(['x a b" --evil y']);
  });
  it('uses the srt args when timings are asked', async () => {
    const r = row('', { output: 'stdout', args: [script('n.js', "process.stdout.write('plain')")], srt: [script('r.js', "process.stdout.write('1\\n00:00 --> 00:01\\nhi')")] });
    expect((await callCommand(r, { holes: {}, srt: true }, env())).toString()).toContain('-->');
    expect((await callCommand(r, { holes: {} }, env())).toString()).toBe('plain');
  });
  it('a non-zero exit fails with the last stderr line', async () => {
    const r = row("console.error('first'); console.error('boom: no module'); process.exit(1)");
    await expect(callCommand(r, { holes: {} }, env())).rejects.toThrow(/failed \(1\): boom: no module/);
  });
  it('a program that writes nothing fails', async () => {
    await expect(callCommand(row('', { args: [script('e.js', '')] }), { holes: {} }, env())).rejects.toThrow(/made nothing/);
  });
  it('output over the cap fails the row: from stdout (the program is stopped) and from the {out} file', async () => {
    const loud = row('', { output: 'stdout', args: [script('big.js', "setInterval(() => process.stdout.write(Buffer.alloc(1000)), 1)")] });
    await expect(callCommand(loud, { holes: {} }, { ...env(), max: 5000 })).rejects.toThrow(/more than 100 MB/);
    const file = row('', { args: [script('bigf.js', "require('fs').writeFileSync(process.argv[2], Buffer.alloc(6000))"), '{out}'] });
    await expect(callCommand(file, { holes: {} }, { ...env(), max: 5000 })).rejects.toThrow(/more than 100 MB/);
    expect((await callCommand(file, { holes: {} }, { ...env(), max: 6000 })).length).toBe(6000);
  }, 10_000);
  it('removes the work folder after a good call and after a failure', async () => {
    const pwd = script('p.js', 'process.stdout.write(process.cwd())');
    const dirOf = (await callCommand(row('', { output: 'stdout', args: [pwd] }), { holes: {} }, env())).toString();
    expect(fs.existsSync(dirOf)).toBe(false);
    const bad = script('b.js', "console.error(process.cwd()); process.exit(2)");
    const msg = await callCommand(row('', { args: [bad] }), { holes: {} }, env()).then(() => '', (e: Error) => e.message);
    expect(fs.existsSync(msg.split(': ').pop()!)).toBe(false);
  });
  it('Stop kills a program that sleeps', async () => {
    const ac = new AbortController();
    const r = row('', { args: [script('z.js', 'setInterval(() => {}, 1000)')] });
    const p = callCommand(r, { holes: {} }, env(ac.signal));
    setTimeout(() => ac.abort(), 300);
    await expect(p).rejects.toThrow('Stopped.');
  }, 5000);
  it('an already stopped call never starts', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(callCommand(row("require('fs').writeFileSync('x','y')"), { holes: {} }, env(ac.signal))).rejects.toThrow('Stopped.');
  });
});
