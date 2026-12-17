// app.css is the design tokens' one home: the two themes, their contrast, and no colour typed outside them.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = ['tokens.css', 'app.css'].map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')).join('\n').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

type Rule = { sel: string; body: string };
// Every rule, media and container rules entered, keyframes skipped.
function rules(text: string): Rule[] {
  const out: Rule[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    let depth = 1, j = open + 1;
    while (depth > 0 && j < text.length) { depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0; j++; }
    const sel = text.slice(i, open).trim(), body = text.slice(open + 1, j - 1);
    if (sel.startsWith('@media') || sel.startsWith('@container')) out.push(...rules(body));
    else if (!sel.startsWith('@')) out.push({ sel, body });
    i = j;
  }
  return out;
}
const all = rules(css);
const isToken = (r: Rule) => r.sel.includes(':root') || r.sel.includes('[data-theme=');
const vars = (pick: (sel: string) => boolean) => {
  const m = new Map<string, string>();
  for (const r of all.filter((x) => isToken(x) && pick(x.sel))) for (const d of r.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) m.set(d[1]!, d[2]!.trim());
  return m;
};
const dark = vars((s) => s.includes("[data-theme='dark']"));
const light = vars((s) => s.includes("[data-theme='light']"));
const themes = { dark, light } as const;

const lum = (hex: string) => {
  const c = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

describe('themes', () => {
  it('both themes exist and set color-scheme', () => {
    expect(dark.size).toBeGreaterThan(20);
    expect(dark.get('color-scheme')).toBeUndefined();
    for (const [name, rule] of [['dark', "[data-theme='dark']"], ['light', "[data-theme='light']"]] as const) {
      expect(all.find((r) => r.sel.includes(rule))?.body, name).toMatch(new RegExp(`color-scheme:\\s*${name}`));
    }
  });
  it('every token of dark exists in light', () => {
    for (const k of dark.keys()) expect(light.has(k), k).toBe(true);
  });
  it('dark is what no data-theme means', () => {
    expect(all.find((r) => r.sel.includes("[data-theme='dark']"))!.sel).toContain(':root');
  });
  it('the renamed tokens exist and the old names are gone', () => {
    for (const k of ['--t1', '--t2', '--t3', '--side', '--main', '--run', '--need', '--bad', '--brand', '--ink', '--on-ink', '--soft', '--hard', '--gate', '--loop', '--verify', '--mem', '--hand', '--mine']) expect(dark.has(k), k).toBe(true);
    for (const old of ['mute', 'faint', 'panel', 'sans', 'ok', 'steer', 'cond']) expect(css, old).not.toMatch(new RegExp(`var\\(--${old}\\b`));
    expect(css).not.toMatch(/--(mute|faint|panel|sans|ok|steer|cond):/);
  });
  it('--ink is button ink, never text: no rule colours text with it', () => {
    expect(css).not.toMatch(/[^-]color:\s*var\(--ink\)/);
    expect(dark.get('--ink')).not.toBe(dark.get('--t1')); // it is the mockup's, not a leftover alias
  });
  it('--brand is for the logo only', () => {
    expect(all.filter((r) => !isToken(r) && r.body.includes('var(--brand)')).map((r) => r.sel)).toEqual(['.logo']);
  });
});

describe('contrast', () => {
  const text = ['--t1', '--t1p', '--t2', '--t3', '--run', '--need', '--bad', '--mine'];
  for (const [name, t] of Object.entries(themes)) {
    for (const on of ['--main', '--side', '--raised', '--pop']) {
      it(`${name}: text tokens on ${on} reach 4.5`, () => {
        for (const k of text) {
          if (k === '--t3' && on === '--pop') continue; // the popover's small print is --t2 (plan P2)
          if (['--run', '--need', '--bad', '--mine'].includes(k) && on === '--pop') continue;
          expect(ratio(t.get(k)!, t.get(on)!), `${k} on ${on}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
    it(`${name}: a kind colour is 3:1 on main`, () => {
      for (const k of ['--soft', '--hard', '--gate', '--loop', '--verify', '--mem', '--hand', '--mine']) expect(ratio(t.get(k)!, t.get('--main')!), k).toBeGreaterThanOrEqual(3);
    });
  }
});

// Every stylesheet of the app, not only app.css: a new component brings its own .css (plan D22).
const sheets = (extra: Record<string, string> = {}): Record<string, string> => {
  const dir = new URL('../src/', import.meta.url);
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.css')).map((x) => x.replace(/\\/g, '/'))) out[f] = readFileSync(new URL(f, dir), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
  return { ...out, ...extra };
};
const leaks = (list: Record<string, string>) =>
  Object.entries(list).flatMap(([file, text]) => rules(text).filter((r) => !isToken(r) && /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(r.body)).map((r) => `${file}: ${r.sel}`));

describe('no colour outside the tokens', () => {
  it('has no hex or rgb() in a rule that is not a token block, in any stylesheet', () => {
    expect(Object.keys(sheets())).toContain('app.css');
    expect(leaks(sheets())).toEqual([]);
  });
  it('sees a colour typed in a stylesheet that is not app.css', () => {
    expect(leaks(sheets({ 'planted.css': '.x { fill: #123456 }' }))).toEqual(['planted.css: .x']);
    expect(leaks(sheets({ 'planted.css': ':root { --x: #123456 }' }))).toEqual([]);
  });
  it('has no hard-coded dark shade left behind', () => {
    for (const hex of ['#16171a', '#0e0f11', '#3a2f14', '#3a1a1a', '#2a2c31', '#2a2c32', '#50545f']) expect(css, hex).not.toContain(hex);
  });
});

describe('fonts and motion', () => {
  it('Geist and Geist Mono are served from ./fonts', () => {
    expect(css).toMatch(/@font-face\s*\{[^}]*font-family:\s*Geist;[^}]*url\(\.\/fonts\/Geist-Variable\.woff2\)/);
    expect(css).toMatch(/@font-face\s*\{[^}]*font-family:\s*"Geist Mono";[^}]*url\(\.\/fonts\/GeistMono-Variable\.woff2\)/);
    expect(dark.get('--font') ?? vars(() => true).get('--font')).toMatch(/^Geist,/);
    expect(css).not.toContain('data:');
  });
  it('one reduce rule turns all motion off, and it is the only one', () => {
    expect(css.match(/prefers-reduced-motion:\s*reduce/g)).toHaveLength(1);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{\s*animation: none !important;\s*transition: none !important;\s*\}\s*\}/);
  });
});
