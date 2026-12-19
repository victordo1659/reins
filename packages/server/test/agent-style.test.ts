// W1 T1: agent-style is a data-only mod kind. The bundled one names agents `<slug>-<n>` and gives each a colour and a pointer.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activeStyle, lookOf, slugOf, styleProblems, type AgentStyleData } from '../src/agents.js';
import { BUNDLED_MODS, startMods } from '../src/engines.js';
import type { Mods } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

let h: ReturnType<typeof tempHome>;
const started: Mods[] = [];
beforeEach(() => { h = tempHome(); });
afterEach(() => {
  for (const m of started.splice(0).reverse()) m.dispose();
  h.cleanup();
});
const start = async () => {
  const m = await startMods({ dir: h.home, env: {} });
  started.push(m);
  return m;
};
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>;
/** The ids of the skills mods that hold a look. */
const looks = (m: { registry: { ids(k: string): string[]; get<T>(k: string, id: string): T | undefined } }) => m.registry.ids('skills').filter((id) => (m.registry.get<{ manifest?: { style?: unknown } }>('skills', id)?.manifest)?.style !== undefined);
const bundled = read(path.join(BUNDLED_MODS, 'agent-style-default', 'mod.json')).style as AgentStyleData;
const mine = (extra: Record<string, unknown> = {}) => ({ reins: 1, id: 'my-look', kind: 'skills', version: '1.0.0', label: 'Mine', style: { name: 'bot-{n}', palette: ['#112233', '#445566'], cursor: { shape: 'M0 0L5 5Z', label: '{name}' } }, ...extra });

describe('the look part of a skills mod', () => {
  it('the bundled mod loads and gives the look', async () => {
    const mods = await start();
    expect(mods.mods.filter((m) => m.kind === 'skills' && (m.manifest as { style?: unknown }).style !== undefined).map((m) => [m.id, m.kind, m.source, m.problems])).toEqual([['agent-style-default', 'skills', 'bundled', []]]);
    const style = activeStyle(mods.registry)!;
    expect(style).toEqual(bundled);
    expect(lookOf(style, 'sonnet-5-5', 1, 1)).toEqual({ name: 'sonnet-5-5-1', colour: bundled.palette[0], cursor: { shape: bundled.cursor.shape, label: 'sonnet-5-5-1' } });
    expect(lookOf(style, 'sonnet-5-5', 9, 9).colour).toBe(bundled.palette[0]);
    expect(lookOf(style, 'm1', 2, 2).colour).toBe(bundled.palette[1]);
  });

  it('slugs over every provider manifest: lowercase words, no leading digit, at most 40, and one slug for Sonnet 5.5', () => {
    const dirs = [BUNDLED_MODS, path.join(BUNDLED_MODS, '..', '..', 'catalog')];
    const made = new Map<string, string>();
    let count = 0;
    for (const dir of dirs) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, e.name, 'mod.json');
        if (!e.isDirectory() || !fs.existsSync(file)) continue;
        const m = read(file);
        if (m.kind !== 'provider') continue;
        for (const x of (m.models ?? []) as Array<{ id: string; label?: string }>) { // a wire has no models
          const slug = slugOf(x.id, x.label);
          count++;
          expect(slug, `${m.id}/${x.id}`).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
          expect(slug, `${m.id}/${x.id}`).not.toMatch(/^[0-9]/);
          expect(slug.length, `${m.id}/${x.id}`).toBeLessThanOrEqual(40);
          if (x.id === 'claude-sonnet-5-5') made.set(m.id, slug);
        }
      }
    }
    expect(count).toBeGreaterThan(20);
    expect(made.get('claude-sub')).toBe('sonnet-5-5');
    expect(made.get('anthropic')).toBe('sonnet-5-5');
  });

  it('slugs of ids the provider does not list', () => {
    expect(slugOf('accounts/fireworks/models/glm-5p3')).toBe('glm-5p3');
    expect(slugOf('gpt-oss:20b')).toBe('gpt-oss-20b');
    expect(slugOf('!!!')).toBe('agent');
    expect(slugOf('x', '***')).toBe('x');
    expect(slugOf('m1', 'Sonnet 5.5')).toBe('sonnet-5-5');
    expect(slugOf('a'.repeat(60)).length).toBe(40);
  });

  it('a user data mod wins over the bundled look', async () => {
    h.writeMod('my-look', mine());
    const mods = await start();
    expect(mods.mods.find((m) => m.id === 'my-look')?.problems).toEqual([]);
    expect(activeStyle(mods.registry)?.name).toBe('bot-{n}');
    expect(lookOf(activeStyle(mods.registry)!, 'x', 3, 2)).toEqual({ name: 'bot-3', colour: '#445566', cursor: { shape: 'M0 0L5 5Z', label: 'bot-3' } });
  });

  it('a user data mod with the bundled id replaces it', async () => {
    h.writeMod('agent-style-default', mine({ id: 'agent-style-default' }));
    const mods = await start();
    expect(mods.mods.find((m) => m.id === 'agent-style-default' && m.source === 'user')).toMatchObject({ replaces: 'bundled', problems: [] });
    expect(looks(mods)).toEqual(['agent-style-default']);
    expect(activeStyle(mods.registry)?.name).toBe('bot-{n}');
  });

  it('a code skills mod and a manifest with no part are refused with words', async () => {
    h.writeMod('coded', mine({ id: 'coded', main: 'index.js' }), { 'index.js': 'export default function activate() {}\n' });
    h.writeMod('bare', mine({ id: 'bare', style: undefined }));
    const mods = await start();
    expect(mods.mods.find((m) => m.id === 'coded')?.problems.join('\n')).toContain('data only');
    expect(mods.mods.find((m) => m.id === 'bare')?.problems.join('\n')).toContain('at least one');
    expect(looks(mods)).toEqual(['agent-style-default']);
  });

  it('a disposed load takes the entry out', async () => {
    const mods = await start();
    expect(looks(mods)).toEqual(['agent-style-default']);
    mods.dispose();
    expect(looks(mods)).toEqual([]);
  });

  it('styleProblems names each fault on its own line', () => {
    expect(styleProblems(bundled)).toEqual([]);
    const bad = (s: Record<string, unknown>) => styleProblems({ ...bundled, ...s });
    expect(styleProblems(undefined)).toHaveLength(1);
    expect(bad({ palette: ['red'] })).toHaveLength(1);
    expect(bad({ palette: [] })).toHaveLength(1);
    expect(bad({ palette: Array.from({ length: 33 }, () => '#aabbcc') })).toHaveLength(1);
    expect(bad({ name: '{index}' })).toHaveLength(1);
    expect(bad({ cursor: { shape: bundled.cursor.shape, label: '{slug}' } })).toHaveLength(1);
    expect(bad({ cursor: { shape: 'M0 0<', label: '{name}' } })).toHaveLength(1);
    expect(bad({ name: 'a‮b{n}' })).toHaveLength(1);
  });
});
