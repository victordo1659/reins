import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { APP_ID, LATEST, latestOf, newer } from '../desktop/update.mjs';

const pkg = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'));
const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
const rel = 'https://gitlab.com/dat999zx/reins/-/releases/v0.3.0';

describe('newer', () => {
  it('compares numbers, not strings', () => {
    expect(newer('0.9.0', 'v0.10.0')).toBe(true);
    expect(newer('0.2.0', 'v0.2.0')).toBe(false);
  });
  it('ignores anything that is not x.y.z', () => {
    expect(newer('0.2.0', 'v0.3.0-rc.1')).toBe(false);
    expect(newer('x', 'v1.0.0')).toBe(false);
  });
});

describe('latestOf', () => {
  it('reads the version and the page', () => {
    expect(latestOf({ tag_name: 'v0.3.0', _links: { self: rel } })).toEqual({ version: '0.3.0', url: rel });
  });
  it('gives nothing for bad input', () => {
    expect(latestOf('nope')).toBeUndefined();
    expect(latestOf(null)).toBeUndefined();
    expect(latestOf({})).toBeUndefined();
  });
  it('gives nothing for a link outside the project releases', () => {
    expect(latestOf({ tag_name: 'v0.3.0', _links: { self: 'file:///C:/x' } })).toBeUndefined();
    expect(latestOf({ tag_name: 'v0.3.0', _links: { self: 'https://evil.example/' } })).toBeUndefined();
  });
});

describe('desktop package', () => {
  it('uses the app id of the build', () => expect(APP_ID).toBe(pkg.build.appId));
  it('asks the release permalink', () => {
    expect(LATEST).toBe('https://gitlab.com/api/v4/projects/dat999zx%2Freins/releases/permalink/latest');
  });
  it('packs every local module main.mjs imports', () => {
    const imports = [...main.matchAll(/from '\.\/([^']+\.mjs)'/g)].map((m) => m[1]);
    expect(imports).toContain('update.mjs');
    for (const f of imports) expect(pkg.build.files).toContain(f);
  });
  it('names the installer with its version', () => {
    expect(pkg.build.nsis.artifactName).toBe('Reins-Setup-${version}.${ext}');
  });
});
