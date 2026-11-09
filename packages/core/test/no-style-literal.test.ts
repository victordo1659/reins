import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keeps the look of an agent and the model ids in the manifests that own them. Three rules, lists built at test time from
// packages/server/src/mods/*/mod.json and packages/server/catalog/*/mod.json, so a new manifest is covered the day it is added:
//  1. In .ts/.tsx: a quoted colour literal (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(, rgba(, hsl(, oklch() outside an agent-style mod folder. .css theme colours are not hits.
//  2. A palette value (any case) or the cursor shape of any agent-style manifest anywhere outside its folder (css included); its mod id as a whole quoted literal.
//  3. A models[].id of any provider manifest as a whole quoted literal outside that provider's folder.
// Exception to rule 3, by design: 'haiku' at packages/server/src/mods/claude-code-cli/engine.ts (`'--model', 'haiku'`) is the CLI's own alias for its probe, not a
// manifest id, so rule 3 does not see it. Moving it into the manifest is deferred.
// Limits: named colours ('red') and strings put together at run time are not seen; .json and .mjs files and desktop/ are not scanned, so a palette in app/src/theme.json goes unseen; the cursor component file of W2 needs its own rule.

const root = fileURLToPath(new URL('../../..', import.meta.url));
const SERVER = 'packages/server';
interface Manifest { id: string; kind: string; style?: { palette?: string[]; cursor?: { shape?: string } }; models?: Array<{ id: string }> }

/** Every manifest under src/mods and catalog, with the folder (from the repo root, ends with `/`) it lives in. */
const manifests = (): Array<{ m: Manifest; dir: string }> => ['src/mods', 'catalog'].flatMap((sub) => {
  const base = join(root, SERVER, sub);
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(base, e.name, 'mod.json')))
    .map((e) => ({ m: JSON.parse(readFileSync(join(base, e.name, 'mod.json'), 'utf8')) as Manifest, dir: `${SERVER}/${sub}/${e.name}/` }));
});

interface Lists {
  styles: Array<{ dir: string; id: string; palette: string[]; shape: string }>;
  models: Array<{ dir: string; id: string }>;
}
const listsFrom = (all: Array<{ m: Manifest; dir: string }>): Lists => ({
  styles: all.filter(({ m }) => m.kind === 'agent-style').map(({ m, dir }) => ({ dir, id: m.id, palette: m.style?.palette ?? [], shape: m.style?.cursor?.shape ?? '' })),
  models: all.filter(({ m }) => m.kind === 'provider').flatMap(({ m, dir }) => (m.models ?? []).map((x) => ({ dir, id: x.id }))),
});
const LISTS = listsFrom(manifests());

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A quote, then (inside the same string) a hex colour that ends the word, or right after the quote a colour function. */
const COLOUR = /(['"`])(?:[^'"`]*#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z])|(?:rgba?|hsl|oklch)\()/i;

/** The code of a line: a comment that starts it (`//`, `*`, leading block comments) and a trailing ` // ...` are cut off. */
const codeOf = (line: string): string => {
  let c = line.trim();
  while (c.startsWith('/*') && c.includes('*/')) c = c.slice(c.indexOf('*/') + 2).trim();
  if (c.startsWith('//') || c.startsWith('*') || c.startsWith('/*')) return '';
  return c.replace(/\s\/\/\s.*$/, '');
};

/** Every hit of one file's text; `rel` is its path from the repo root. */
function hitsIn(text: string, rel: string, lists: Lists = LISTS): Array<{ n: number; rule: number; text: string }> {
  const code = rel.endsWith('.ts') || rel.endsWith('.tsx');
  const outside = (dir: string) => !rel.startsWith(dir);
  const styleDirs = lists.styles.map((s) => s.dir);
  const inStyle = styleDirs.some((d) => rel.startsWith(d));
  return text.split('\n').flatMap((raw, i) => {
    const c = codeOf(raw);
    if (!c) return [];
    const lower = c.toLowerCase();
    const rules: number[] = [];
    if (code && !inStyle && COLOUR.test(c)) rules.push(1);
    if (lists.styles.some((s) => outside(s.dir) && (s.palette.some((p) => lower.includes(p.toLowerCase())) || (s.shape !== '' && c.includes(s.shape)) || new RegExp(`(['"\`])${esc(s.id)}\\1`).test(c)))) rules.push(2);
    // An id that several providers list (claude-code and anthropic both have Sonnet) may stand in the folder of any of them.
    if (lists.models.some((x) => new RegExp(`(['"\`])${esc(x.id)}\\1`).test(c) && lists.models.every((y) => y.id !== x.id || outside(y.dir)))) rules.push(3);
    return rules.map((rule) => ({ n: i + 1, rule, text: raw.trim() }));
  });
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|css)$/.test(e.name)) out.push(p);
  }
  return out;
}
const sources = () => readdirSync(join(root, 'packages')).flatMap((p) => existsSync(join(root, 'packages', p, 'src')) ? walk(join(root, 'packages', p, 'src')) : [])
  .map((f) => ({ rel: relative(root, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8').replace(/\r/g, '') }));

describe('no agent look or model id outside the manifest that owns it', () => {
  it('the lists come from the manifests', () => {
    expect(LISTS.models.map((x) => x.id)).toEqual(expect.arrayContaining(['claude-sonnet-5-5', 'gpt-6-sol']));
    expect(LISTS.styles.length).toBeGreaterThan(0);
    expect(LISTS.styles.flatMap((s) => s.palette).length).toBeGreaterThan(0);
    expect(LISTS.styles.every((s) => s.shape.length > 0)).toBe(true);
  });

  it('planted hits are found', () => {
    const app = 'packages/app/src/x.ts';
    expect(hitsIn("const AGENT = ['#5b8def', '#e0795a'];", app).map((h) => h.rule)).toEqual(expect.arrayContaining([1, 2]));
    expect(hitsIn("const AGENT = ['#5B8DEF'];", 'packages/app/src/x.css')).toHaveLength(1);
    expect(hitsIn("const m = 'gpt-6-sol';", app).map((h) => h.rule)).toEqual([3]);
    expect(hitsIn("const m = 'claude-opus-5-5';", app).map((h) => h.rule)).toEqual([3]);
    expect(hitsIn("const c = { color: 'rgb(1,2,3)' };", 'packages/app/src/x.tsx').map((h) => h.rule)).toEqual([1]);
    expect(hitsIn(`const s = "${LISTS.styles[0]!.shape}";`, 'packages/app/src/x.css').map((h) => h.rule)).toEqual([2]);
    expect(hitsIn(`load('${LISTS.styles[0]!.id}');`, app).map((h) => h.rule)).toEqual([2]);
  });

  it('the owner folders are quiet', () => {
    expect(hitsIn("const m = 'claude-opus-5-5';", 'packages/server/src/mods/claude-code/index.ts')).toEqual([]);
    expect(hitsIn("const c = '#5b8def';", `${LISTS.styles[0]!.dir}index.ts`)).toEqual([]);
    expect(hitsIn("const m = 'claude-opus-5-5';", 'packages/server/src/mods/anthropic-messages/index.ts').map((h) => h.rule)).toEqual([3]);
  });

  it('quiet lines stay quiet', () => {
    const quiet = ['// #5b8def in a comment', ' * a \'gpt-6-sol\' card', "const id = '#anchor';", "const a = ['--model', 'haiku'];", "const t = 'the gpt-6-sol model';", 'const n = 0x5b8def;', 'color: red;'];
    for (const q of quiet) expect(hitsIn(q, 'packages/app/src/x.ts'), q).toEqual([]);
    expect(hitsIn('.a { color: #fff; }', 'packages/app/src/x.css')).toEqual([]);
  });

  it('the real tree is clean', () => {
    const found = sources().flatMap(({ rel, text }) => hitsIn(text, rel).map((h) => `rule ${h.rule} in ${rel}:${h.n}: ${h.text}`));
    expect(found).toEqual([]);
  });
});
