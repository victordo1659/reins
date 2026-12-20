// W49 T1: /api/state and the palette do not read the same files again and again (they blocked the event loop for seconds).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setKey } from '../src/secrets.js';
import { bootLoop, cleanup } from './http-helpers.js';

afterEach(() => { vi.restoreAllMocks(); return cleanup(); });

const reads = (spy: { mock: { calls: unknown[][] } }, file: string) => spy.mock.calls.filter((c) => String(c[0]) === file).length;

describe('/api/state', () => {
  it('with 100 chats, reads the secrets file at most once', async () => {
    const w = await bootLoop();
    for (let i = 0; i < 100; i++) await w.session();
    const file = path.join(w.dir, 'secrets.json');
    // The model-list fetch the route starts reads the file in its own send path (send.ts, the redactor); the route's own reads are what is counted.
    const orig = fs.readFileSync;
    let own = 0;
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: never, ...a: never[]) => {
      if (String(p) === file && !/send\.ts|Redactor/.test(new Error().stack ?? '')) own++;
      return (orig as (...x: unknown[]) => unknown)(p, ...a);
    }) as never);
    const r = await w.api('GET', '/api/state');
    expect(r.status).toBe(200);
    expect(own).toBeLessThanOrEqual(1);
  });

  it('a key saved between two calls shows on the second (the secrets are read again on each request)', async () => {
    const w = await bootLoop();
    const states = async () => ((await w.api('GET', '/api/state')).json as { sessions: Array<{ provider: { status: string } }> });
    await w.session();
    await states();
    setKey(w.dir, 'fake', 'sk-test-another-0123456789');
    const spy = vi.spyOn(fs, 'readFileSync');
    await states();
    expect(reads(spy, path.join(w.dir, 'secrets.json'))).toBeGreaterThan(0);
  });
});

describe('palette', () => {
  const skills = (home: string, n: number) => {
    const old = new Date(Date.now() - 60_000);
    for (let i = 0; i < n; i++) {
      const d = path.join(home, 'skills', `s${i}`);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: s${i}\ndescription: skill ${i}\n---\nbody\n`);
      fs.utimesSync(d, old, old);
    }
    fs.utimesSync(path.join(home, 'skills'), old, old);
  };

  it('two calls on 168 skill folders list the skills folder once', async () => {
    const w = await bootLoop();
    skills(w.dir, 168);
    const root = path.join(w.dir, 'skills');
    const url = `/api/palette?cwd=${encodeURIComponent(w.cwd)}`;
    await w.api('GET', url); // warms the cache
    const spy = vi.spyOn(fs, 'readdirSync');
    await w.api('GET', url);
    await w.api('GET', url);
    expect(reads(spy, root)).toBe(0);
  });

  it('a skill added between two calls is seen (a root is looked at again after a second)', async () => {
    const w = await bootLoop();
    skills(w.dir, 3);
    const url = `/api/palette?cwd=${encodeURIComponent(w.cwd)}`;
    const names = async () => JSON.stringify((await w.api('GET', url)).json);
    expect(await names()).not.toContain('"s7"');
    const d = path.join(w.dir, 'skills', 's7');
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: s7\ndescription: new one\n---\nbody\n');
    await new Promise((r) => setTimeout(r, 1100));   // W49 F1: a skills root is not looked at more than once a second
    expect(await names()).toContain('"s7"');
  });
});
