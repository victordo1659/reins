// W33 V2: which phrase pack is served; a pack with a hidden character is left out.
import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { Registry } from '@reins/core';
import { servedKinds } from '../src/mods/kinds-view.js';

import fs from 'node:fs';

const BUNDLED = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/mods/vibe-default/mod.json', import.meta.url)), 'utf8')) as { phrases: Record<string, string[]> };

describe('the served phrase pack (W33 V2)', () => {
  const mod = (id: string, source: 'bundled' | 'user', phrases: unknown) => ({ id, kind: 'skills', source, enabled: true, manifest: { phrases } }) as never;
  const serve = (mods: unknown[], pack = '') => {
    const registry = new Registry();
    for (const m of mods as Array<{ id: string }>) registry.register('skills', m.id, m);
    return servedKinds({ registry, mods: mods as never } as never, pack);
  };
  const good = { running: ['Cranking'] };

  it('serves the bundled pack alone; an enabled user pack wins; vibe.pack names one', () => {
    const bundled = mod('vibe-default', 'bundled', BUNDLED.phrases);
    expect(serve([bundled]).vibe?.id).toBe('vibe-default');
    expect(serve([bundled, mod('mine', 'user', good)]).vibe).toMatchObject({ id: 'mine', phrases: good });
    expect(serve([bundled, mod('mine', 'user', good), mod('other', 'user', good)], 'other').vibe?.id).toBe('other');
  });
  it('leaves out a pack with a hidden character, says so, and serves the next', () => {
    const out = serve([mod('vibe-default', 'bundled', BUNDLED.phrases), mod('bad', 'user', { running: ['Cran​king'] })]);
    expect(out.vibe?.id).toBe('vibe-default');
    expect(out.problems.join(' ')).toContain('vibe bad');
    expect(JSON.stringify(out)).not.toContain('​');
  });
});
