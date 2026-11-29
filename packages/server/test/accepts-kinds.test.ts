// W25 task K: `accepts` on a protocol, a provider and a model is checked; a bad one is a problem line, never a crash.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loadMods } from '../src/mods/loader.js';
import { tempHome } from './mods-harness.js';

let h: ReturnType<typeof tempHome>;
let bundledDir: string;
beforeEach(() => {
  h = tempHome();
  bundledDir = path.join(h.home, 'bundled');
  fs.mkdirSync(bundledDir);
});
afterEach(() => h.cleanup());

const protocol = (extra: object = {}) => ({ reins: 1, id: 'wire', kind: 'protocol', version: '1.0.0', label: 'wire', ...extra });
const provider = (extra: object = {}) => ({
  reins: 1, id: 'acme', kind: 'provider', version: '1.0.0', label: 'acme', protocol: 'wire',
  baseUrl: 'https://api.acme.test/v1', auth: { style: 'bearer', keyEnv: ['ACME_API_KEY'] },
  defaultModel: 'm1', models: [{ id: 'm1' }], ...extra,
});
const problems = async (manifest: unknown, wire: object = {}) => {
  fs.mkdirSync(path.join(bundledDir, 'wire'), { recursive: true });
  fs.writeFileSync(path.join(bundledDir, 'wire', 'mod.json'), JSON.stringify(protocol(wire)));
  h.writeMod('acme', manifest);
  const out = await loadMods({ bundledDir, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => false, env: {} });
  return out.mods.flatMap((m) => m.problems);
};
const PNG = { user: ['image/png'], result: ['image/png', 'application/pdf'] };

describe('accepts', () => {
  it('a good one passes on a protocol, a provider and a model', async () => {
    expect(await problems(provider({ accepts: PNG, models: [{ id: 'm1', accepts: { user: ['image/gif'] } }] }), { accepts: PNG })).toEqual([]);
    expect(await problems(provider({ accepts: {} }))).toEqual([]);
  });

  it('a number, a list that is not a list, an unknown key and a mime not in SNIFF are problem lines on the provider', async () => {
    for (const accepts of [5, null, ['image/png'], { user: 'image/png' }, { user: [5] }, { images: ['image/png'] }, { user: ['image/bmp'] }]) {
      const p = await problems(provider({ accepts }));
      expect(p).toHaveLength(1);
      expect(p[0]).toMatch(/^`acme`: `accepts/);
    }
  });

  it('a bad one on a model names the model', async () => {
    const p = await problems(provider({ models: [{ id: 'm1', accepts: { result: ['text/html'] } }] }));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/^`acme`: `models\.m1\.accepts/);
  });

  it('a bad one on a protocol is a problem line', async () => {
    const p = (await problems(provider(), { accepts: { user: ['image/bmp'] } })).filter((l) => l.startsWith('`wire`'));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/^`wire`: `accepts/);
  });

  it('the plain text and unknown-binary mimes are not takeable: only mimes of SNIFF', async () => {
    expect(await problems(provider({ accepts: { user: ['text/plain'] } }))).toHaveLength(1);
  });
});
