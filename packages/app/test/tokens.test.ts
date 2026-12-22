// tokens.css is the design tokens' one home: the two themes, their contrast, and no colour, size or spacing typed outside them.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const bare = (text: string) => text.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
const read = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const css = bare(['tokens.css', 'app.css'].map(read).join('\n'));

type Rule = { sel: string; body: string };
// Every rule: media, container and supports bodies entered, and each keyframe step is a rule of its own.
function rules(text: string, frames = ''): Rule[] {
  const out: Rule[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    let depth = 1, j = open + 1;
    while (depth > 0 && j < text.length) { depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0; j++; }
    const sel = text.slice(i, open).trim(), body = text.slice(open + 1, j - 1);
    if (/^@(media|container|supports)\b/.test(sel)) out.push(...rules(body, frames));
    else if (sel.startsWith('@keyframes')) out.push(...rules(body, `${sel} `));
    else if (!sel.startsWith('@')) out.push({ sel: frames + sel, body });
    i = j;
  }
  return out;
}
const all = rules(css);
const TOKEN_SELECTORS = [':root', ":root, [data-theme='dark']", "[data-theme='light']"];
const isToken = (file: string, r: Rule) => file === 'tokens.css' && TOKEN_SELECTORS.includes(r.sel);
const tokenRules = rules(bare(read('tokens.css'))).filter((r) => isToken('tokens.css', r));
const vars = (pick: (sel: string) => boolean) => {
  const m = new Map<string, string>();
  for (const r of tokenRules.filter((x) => pick(x.sel))) for (const d of r.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) m.set(d[1]!, d[2]!.trim());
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
    for (const k of ['--t1', '--t2', '--t3', '--side', '--main', '--run', '--need', '--bad', '--brand', '--ink', '--on-ink', '--soft', '--hard', '--gate', '--loop', '--verify', '--mem', '--hand', '--mine', '--accent', '--focus']) expect(dark.has(k), k).toBe(true);
    for (const k of ['--fs-ui', '--s4', '--r-ctl']) expect(vars(() => true).has(k), k).toBe(true);
    const every = Object.values(sheets()).map(bare).join('\n');
    for (const old of ['mute', 'faint', 'panel', 'sans', 'ok', 'steer', 'cond', 't1p']) expect(every, old).not.toMatch(new RegExp(`var\\(--${old}\\b`));
    expect(every).not.toMatch(/--(mute|faint|panel|sans|ok|steer|cond|t1p):/);
  });
  it('--ink is button ink, never text: no rule colours text with it', () => {
    expect(css).not.toMatch(/[^-]color:\s*var\(--ink\)/);
  });
  it('the accent has an allowed set: the logo, the rein bar, the context meter, a learned line, the horse, the canvas start, the chosen tab and place', () => {
    const allowed = [/(^| )\.logo\b/, /(^| )\.meter i$/, /(^| )\.learnline$/, /^\.horse$/, /^\.cv-start$/, /^\.emptyhorse \.rein$/, /^\.ptabs button\[aria-selected='true'\]$/, /^\.side \.places \.item\[aria-pressed='true'\] \.ico$/];
    const users = Object.entries(sheets()).flatMap(([file, text]) => rules(bare(text)).filter((r) => !isToken(file, r) && /var\(--(accent|brand)\s*[),]/.test(r.body)).map((r) => r.sel));
    expect(users.length).toBeGreaterThan(0);
    expect(users.filter((sel) => !allowed.some((a) => a.test(sel)))).toEqual([]);
  });
});

describe('contrast', () => {
  const text = ['--t1', '--t2', '--t3', '--run', '--need', '--bad', '--mine'];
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
    it(`${name}: --t1 and --t2 reach 4.5 on --bg (the rail's labels)`, () => {
      for (const k of ['--t1', '--t2']) expect(ratio(t.get(k)!, t.get('--bg')!), k).toBeGreaterThanOrEqual(4.5);
    });
    it(`${name}: --t1 and --t2 reach 4.5 on --bg (the tab strip), --t1 on --pop (the toast's button)`, () => {
      for (const k of ['--t1', '--t2']) expect(ratio(t.get(k)!, t.get('--bg')!), `${k} on --bg`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.get('--t1')!, t.get('--pop')!), '--t1 on --pop').toBeGreaterThanOrEqual(4.5);
    });
    it(`${name}: the focus ring is 3:1 on every surface`, () => {
      for (const on of ['--main', '--side', '--raised', '--pop', '--bg']) expect(ratio(t.get('--focus')!, t.get(on)!), on).toBeGreaterThanOrEqual(3);
    });
    it(`${name}: a kind colour is 3:1 on main`, () => {
      for (const k of ['--soft', '--hard', '--gate', '--loop', '--verify', '--mem', '--hand', '--mine']) expect(ratio(t.get(k)!, t.get('--main')!), k).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('W53 sizes', () => {
  const sheet = bare(read('tokens.css')), at = sheet.indexOf('@media (min-width: 1500px)'), end = sheet.indexOf(":root, [data-theme='dark']");
  const tokens = (text: string) => new Map([...rules(text).filter((r) => r.sel === ':root').map((r) => r.body).join(';').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1]!, d[2]!.trim()] as const));
  const root = tokens(sheet.slice(0, at)), big = tokens(sheet.slice(at, end));
  it('are the bigger ones', () => {
    const want: Record<string, string> = {
      '--fs-meta': '13px', '--lh-meta': '18px', '--fs-sm': '14px', '--lh-sm': '20px', '--fs-ui': '15px', '--lh-ui': '22px', '--fs-read': '16px', '--lh-read': '26px',
      '--fs-title': '22px', '--lh-title': '30px', '--fs-page': '38px', '--lh-page': '46px', '--row': '36px', '--ctl': '36px', '--ctl-sm': '32px',
      '--r-key': '6px', '--r-ctl': '10px', '--r-card': '16px', '--r-panel': '20px', '--w-col': '880px', '--w-wide': '1200px', '--w-list': '240px',
      '--w-side': '272px', '--w-bar': '56px',
    };
    for (const [k, v] of Object.entries(want)) expect(root.get(k), k).toBe(v);
  });
  it('a big window gets bigger text, rows, corners and pages', () => {
    expect(big.size).toBeGreaterThan(20);
    for (const [k, v] of big) expect(parseFloat(v), k).toBeGreaterThan(parseFloat(root.get(k)!));
    expect(parseFloat(big.get('--fs-ui')!)).toBeGreaterThanOrEqual(18);
  });
  // The blocks of the canvas are a fixed 252 x 80, so the canvas keeps the sizes they were drawn for.
  it('the canvas keeps the five old type sizes', () => {
    const body = rules(bare(read('playbook.css'))).filter((r) => r.sel === '.canvaswrap').map((r) => r.body).join(';');
    for (const d of ['--fs-meta: 12px', '--lh-meta: 16px', '--fs-sm: 13px', '--lh-sm: 20px', '--fs-ui: 14px', '--lh-ui: 20px', '--fs-read: 15px', '--lh-read: 24px', '--fs-title: 20px', '--lh-title: 28px']) expect(body, d).toContain(`${d};`);
    expect(body).toContain('font-size: var(--fs-ui)');   // what inherits from body is re-read here
    expect(body).toContain('line-height: var(--lh-ui)');
  });
  // The sidebar sits on --bg, where light --t3 is under 4.5: its small text is --t2.
  it('no sidebar rule in app.css colours text with --t3', () => {
    const side = /(^|[\s,>+~(])\.(rail|sidehead|search|group|plus|item|ago|dim|side|places|brand|strip|newchat|pathbox|parallelstart)(?![\w-])/;
    const mine = rules(bare(read('app.css'))).filter((r) => side.test(r.sel));
    expect(mine.length).toBeGreaterThan(10);
    expect(mine.filter((r) => /(^|[;{\s])color:\s*var\(--t3\)/.test(r.body)).map((r) => r.sel)).toEqual([]);
    expect(mine.find((r) => r.sel === '.search kbd')?.body).toMatch(/color:\s*var\(--t2\)/);   // the key hint would take kbd's --t3
  });
});

// Every stylesheet of the app, not only app.css: a new component brings its own .css (plan D22). Raw text, so the marker can be read.
const src = new URL('../src/', import.meta.url);
const files = (ext: string) => readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith(ext)).map((x) => x.replace(/\\/g, '/'));
const sheets = (extra: Record<string, string> = {}): Record<string, string> => ({ ...Object.fromEntries(files('.css').map((f) => [f, read(f)])), ...extra });
const leaks = (list: Record<string, string>) =>
  Object.entries(list).flatMap(([file, text]) => rules(bare(text)).filter((r) => !isToken(file, r) && /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(r.body)).map((r) => `${file}: ${r.sel}`));

// A typo such as var(--fs-typo) is not a raw value, so the checks above let it through: every var() a sheet reads is defined in some sheet or set in a component.
it('every var() a sheet reads is defined', () => {
  const css = Object.values(sheets()).join('\n');
  const tsx = files('.tsx').map(read).join('\n');
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g), ...tsx.matchAll(/'(--[\w-]+)'/g)].map((m) => m[1]));
  const used = [...new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!))];
  expect(used.filter((v) => !defined.has(v))).toEqual([]);
});

describe('no colour outside the tokens', () => {
  it('has no hex or rgb() in a rule that is not a token block, in any stylesheet', () => {
    expect(Object.keys(sheets())).toContain('app.css');
    expect(leaks(sheets())).toEqual([]);
  });
  it('sees a colour typed in a stylesheet that is not app.css', () => {
    expect(leaks(sheets({ 'planted.css': '.x { fill: #123456 }' }))).toEqual(['planted.css: .x']);
    expect(leaks(sheets({ 'planted.css': ':root { --x: #123456 }' }))).toEqual(['planted.css: :root']);
  });
  it('has no hard-coded dark shade left behind', () => {
    for (const hex of ['#16171a', '#0e0f11', '#3a2f14', '#3a1a1a', '#2a2c31', '#2a2c32', '#50545f']) expect(css, hex).not.toContain(hex);
  });
});

// A file that starts with this is not swept yet: its values are not checked, but it must still have something to sweep.
const PENDING = '/* tokens: pending */';
// [file, selector, value, reason]. At most 3 entries after the sweep.
const ALLOW: [string, string, string, string][] = [];

const COLOUR = /#[0-9a-fA-F]{3,8}\b|(?<![-\w])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![-\w])(white|black|red|green|blue|gray|grey|silver|orange|yellow|purple|pink|brown)(?![-\w])/;
const SPACE = /^((padding|margin|inset)(-[a-z-]+)?|gap|row-gap|column-gap|top|right|bottom|left)$/;
const offGrid = (value: string) => [...value.matchAll(/(\d*\.?\d+)px/g)].map((m) => Number(m[1])).some((n) => ![0, 1, 2, 4, 6, 8, 10].includes(n) && n % 4 !== 0);
// Any bare word in a colour property is a named colour (navy, teal, rebeccapurple...) unless it is a CSS keyword of that property. var() and url() are cut out first;
// a color-mix() is cut out when it holds only its own keywords, so a named colour inside one still shows.
const COLOUR_PROP = /^(color|background(-color)?|border(-(top|right|bottom|left))?(-color)?|outline(-color)?|fill|stroke|box-shadow|text-decoration(-color)?|caret-color|accent-color)$/;
const KEYWORD = new Set(('transparent currentcolor inherit initial unset revert none auto invert ' +
  'solid dashed dotted double groove ridge inset outset hidden thin medium thick ' +
  'repeat no-repeat repeat-x repeat-y space round center top left right bottom cover contain fixed local scroll border-box padding-box content-box ' +
  'circle ellipse closest-side farthest-side closest-corner farthest-corner at underline overline line-through wavy from-font blink to in srgb srgb-linear oklab oklch lab lch hsl hwb xyz shorter longer').split(' '));
const named = (prop: string, value: string) => {
  if (!COLOUR_PROP.test(prop)) return false;
  let v = value.toLowerCase();
  for (let prev = ''; prev !== v;) { prev = v; v = v.replace(/(var|url)\([^()]*\)/g, ' '); }
  for (let prev = ''; prev !== v;) { prev = v; v = v.replace(/color-mix\([^()]*\)/g, (m) => ((m.match(/(?<![\w.#-])[a-z][a-z-]*/g) ?? []).slice(1).every((w) => KEYWORD.has(w)) ? ' ' : m)); }
  return (v.match(/(?<![\w.#-])[a-z][a-z-]*(?![\w-]|\()/g) ?? []).some((w) => !KEYWORD.has(w));
};
const wrong = (prop: string, value: string) =>
  named(prop, value) ||
  (prop === 'font-size' && !/^(var\(--fs-[\w-]+\)|inherit)$/.test(value)) ||
  (prop === 'font' && !/^inherit$|(^|\s)var\(--fs-[\w-]+\)(\s*\/\s*(var\(--lh-[\w-]+\)|\d*\.?\d+(px)?))?\s/.test(value)) ||
  COLOUR.test(value) ||
  (SPACE.test(prop) && offGrid(value));
const offenders = (file: string, text: string) =>
  rules(bare(text)).filter((r) => !isToken(file, r)).flatMap((r) => r.body.split(';').flatMap((d) => {
    const at = d.indexOf(':');
    if (at < 0) return [];
    const prop = d.slice(0, at).trim().toLowerCase(), value = d.slice(at + 1).replace('!important', '').trim();
    if (!wrong(prop, value) || ALLOW.some(([f, s, v]) => f === file && s === r.sel && v === value)) return [];
    return [`${file}: ${r.sel} { ${prop}: ${value} }`];
  }));
const swept = (list: Record<string, string>) => Object.entries(list).filter(([file, text]) => file !== 'tokens.css' && !text.startsWith(PENDING));

describe('values only from the tokens', () => {
  it('every swept stylesheet takes its sizes, colours and spacing from the tokens', () => {
    expect(swept(sheets()).flatMap(([file, text]) => offenders(file, text))).toEqual([]);
    expect(ALLOW.length).toBeLessThanOrEqual(3);
  });
  it('no stylesheet keeps a marker it no longer needs', () => {
    expect(Object.entries(sheets()).filter(([file, text]) => text.startsWith(PENDING) && offenders(file, text).length === 0).map(([file]) => file)).toEqual([]);
  });
  it.each([
    '.x { font-size: 13px }',
    '.x { font-size: 1.08em }',
    '.x { font: 600 12px/1 var(--font) }',
    '.x { color: white }',
    '.x { fill: oklch(70% .1 50) }',
    '.x { padding: 7px }',
    '.x { color: navy }',
    '.x { border: 1px solid teal }',
    '.x { background: color-mix(in srgb, navy 20%, transparent) }',
    '.x { outline-color: rebeccapurple }',
    '@keyframes k { to { color: black } }',
    "[data-theme='light'] .x { color: #fff }",
  ])('catches %s', (planted) => {
    expect(offenders('planted.css', planted)).toHaveLength(1);
  });
  it.each([
    '.x { white-space: nowrap }',
    '.x { font: 500 var(--fs-ui)/var(--lh-ui) var(--font) }',
    '.x { padding: 0 10px; gap: 6px }',
    '.x { color: var(--t1) }',
    '.x { border: 1px solid var(--line) }',
    '.x { border: none }',
    '.x { outline: 2px solid currentColor }',
    '.x { background: color-mix(in srgb, var(--bad) 20%, transparent) }',
  ])('allows %s', (planted) => {
    expect(offenders('planted.css', planted)).toEqual([]);
  });
  it('no component sets a font size inline', () => {
    expect(files('.tsx').filter((f) => /\bfontSize\b/.test(read(f)))).toEqual([]);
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
