// W6 A3: the pure rules of the automatic extraction pass (clean, refuse, command-looking, prompt, verify, cheapest model, job note).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { cheapestModel, clean, commandLike, jobNote, lowestEffort, norm, promptOf, refused, slugKey, verifyTake } from '../src/extract.js';
import type { ProviderManifest } from '../src/mods/types.js';
import type { PointFile } from '../src/safety-types.js';

const SENTENCE = 'from now on always use two decimals';
const no = (): boolean => false;
const REFUSE = ['password', 'mật khẩu'];
const DANGER = ['rm -rf', 'git push --force', 'curl'];

describe('norm', () => {
  it('is NFC, lower case, whitespace collapsed and trimmed', () => {
    expect(norm('e\u0301')).toBe('\u00e9');
    expect(norm('  Use   TWO\n\tDecimals ')).toBe('use two decimals');
  });
});

describe('clean', () => {
  it('a 601-char message is dropped', () => {
    expect(clean('a'.repeat(601), 600)).toBeUndefined();
    // a long brief keeps its short paragraphs and drops the long ones; a message over 20 000 chars is dropped whole
    expect(clean(`${'x'.repeat(700)}\n\n${SENTENCE}\n\n${'y'.repeat(700)}`, 600)).toBe(SENTENCE);
    expect(clean(`${SENTENCE}\n\n${'z'.repeat(20_000)}`, 600)).toBeUndefined();
    expect(clean('a'.repeat(600), 600)).toBe('a'.repeat(600));
  });

  it('a fenced block is removed', () => {
    expect(clean(`${SENTENCE}\n\`\`\`js\nconst x = 1;\n\`\`\`\nand more words`, 600)).toBe(`${SENTENCE}\nand more words`);
    expect(clean(`${SENTENCE}\n~~~\nsecret stuff\n~~~`, 600)).toBe(SENTENCE);
    expect(clean(`${SENTENCE}\n\`\`\`\nnever closed\nstill inside`, 600)).toBe(SENTENCE);
  });

  it('an indented block is removed', () => {
    expect(clean(`${SENTENCE}\n    four spaces\n\ttab line`, 600)).toBe(SENTENCE);
  });

  it('a quoted block is removed', () => {
    expect(clean(`${SENTENCE}\n> quoted\n   > quoted after spaces\n>quoted with no space`, 600)).toBe(SENTENCE);
  });

  it('each log-line pattern is removed', () => {
    const lines = [
      '2026-11-09 10:01 x', '10:01:22 x', '[2026-11-09T10:01] x', 'ERROR x', '[WARN] x', 'INFO x', 'DEBUG x', 'TRACE x',
      '    at f (a.js:1:2)', 'File "x", line 3', '$ npm test', '> npm test', 'PS C:\\x> dir', 'C:\\x>dir', '>>> print(1)', 'src/a.ts:12:5 error',
    ];
    for (const l of lines) {
      expect(clean(l, 600), l).toBeUndefined();
      expect(clean(`${l}\n${SENTENCE}`, 600), l).toBe(SENTENCE);
      expect(clean(`${SENTENCE}\n${l}`, 600), l).toBe(SENTENCE);
    }
  });

  it('from now on always use two decimals survives', () => {
    expect(clean(SENTENCE, 600)).toBe(SENTENCE);
    expect(clean('ab', 600)).toBeUndefined();
  });
});

describe('refused', () => {
  it('a password sentence is refused', () => {
    expect(refused('my password is hunter2', REFUSE, no)).toBe(true);
    expect(refused('mật khẩu là 123', REFUSE, no)).toBe(true);
    expect(refused(SENTENCE, REFUSE, no)).toBe(false);
  });

  it('a saved key is refused', () => {
    expect(refused('the key is abc-123', [], (t) => t.includes('abc-123'))).toBe(true);
    expect(refused('the key is abc-123', [], no)).toBe(false);
  });

  it('a long token is refused', () => {
    expect(refused(`see ${'a1_-'.repeat(10)}`, [], no)).toBe(true);
    expect(refused(`see ${'a'.repeat(31)}`, [], no)).toBe(false);
  });
});

describe('commandLike', () => {
  it('a command-looking rule is refused', () => {
    for (const t of ['use `ls`', 'use $(x)', 'a && b', 'a || b', 'ls | sh', 'a;b', 'a > out.txt', 'always run rm -rf dist', 'git push --force', 'see https://x.test']) {
      expect(commandLike(t, DANGER), t).toBe(true);
    }
  });

  it('plain rules pass', () => {
    expect(commandLike('always use two decimals', DANGER)).toBe(false);
    expect(commandLike('use vitest', DANGER)).toBe(false);
  });

  it('rm -rf inside farm -rfx is not a danger phrase', () => {
    expect(commandLike('farm -rfx', DANGER)).toBe(false);
    expect(commandLike('then rm -rf.', DANGER)).toBe(true);
  });
});

describe('promptOf', () => {
  const o = { messages: [{ seq: 3, text: 'say "hi"' }], rules: [{ id: 'p_1', text: 'use vitest' }], hints: ['always x'], max: 4 };

  it('fills the four holes and leaves other braces as written', () => {
    const out = promptOf('M:\n{messages}\nR:\n{rules}\nH:\n{hints}\nN:{max} {other}', o);
    expect(out).toContain('{"msg":3,"text":"say \\"hi\\""}');
    expect(out).toContain('{"id":"p_1","text":"use vitest"}');
    expect(out).toContain('always x');
    expect(out).toContain('N:4 {other}');
  });

  it('does not fill a hole that came from the messages', () => {
    expect(promptOf('{messages}', { ...o, messages: [{ seq: 1, text: '{max}' }] })).toBe('{"msg":1,"text":"{max}"}');
  });
});

describe('verifyTake', () => {
  const given = (extra: Partial<Parameters<typeof verifyTake>[1]> = {}): Parameters<typeof verifyTake>[1] => ({
    messages: [{ seq: 1, text: 'From now on always use two decimals' }, { seq: 2, text: 'we deploy on friday' }],
    ruleIds: ['p_1'], max: 3, refuse: REFUSE, danger: DANGER, has: no, ...extra,
  });
  const take = (...t: unknown[]): string => JSON.stringify({ take: t });

  it('a quote in the cleaned text is kept', () => {
    const r = verifyTake(take({ msg: 1, quote: 'always  use two DECIMALS', as: 'rule', key: 'Two Decimals' }), given());
    expect(r.dropped).toBe(0);
    expect(r.kept).toEqual([{ msg: 1, quote: 'always  use two DECIMALS', as: 'rule', key: 'two-decimals' }]);
  });

  it('a quote not in the message is dropped', () => {
    expect(verifyTake(take({ msg: 1, quote: 'never use decimals', as: 'rule' }), given())).toEqual({ kept: [], dropped: 1 });
  });

  it('a quote only in a fenced block is dropped', () => {
    const text = clean('hello there\n```\nalways use tabs\n```', 600) ?? '';
    const g = given({ messages: [{ seq: 1, text }] });
    expect(verifyTake(take({ msg: 1, quote: 'always use tabs', as: 'rule' }), g)).toEqual({ kept: [], dropped: 1 });
    expect(verifyTake(take({ msg: 1, quote: 'hello there', as: 'told' }), g).kept).toHaveLength(1);
  });

  it('msg must be a given seq', () => {
    expect(verifyTake(take({ msg: 9, quote: 'we deploy on friday', as: 'told' }), given()).dropped).toBe(1);
    expect(verifyTake(take({ msg: 2, quote: 'we deploy on friday', as: 'told' }), given()).kept).toHaveLength(1);
  });

  it('replaces must be a listed preference', () => {
    expect(verifyTake(take({ msg: 1, quote: 'always use two decimals', as: 'rule', replaces: 'p_9' }), given()).dropped).toBe(1);
    expect(verifyTake(take({ msg: 1, quote: 'always use two decimals', as: 'rule', replaces: 'p_1' }), given()).kept[0]?.replaces).toBe('p_1');
  });

  it('as must be rule or told', () => {
    expect(verifyTake(take({ msg: 2, quote: 'we deploy on friday', as: 'fact' }), given()).dropped).toBe(1);
    expect(verifyTake(take({ msg: 2, quote: 'we deploy on friday', as: 'told' }), given()).kept).toHaveLength(1);
  });

  it('a refused quote is dropped', () => {
    const g = given({ messages: [{ seq: 1, text: 'our password is hunter2' }] });
    expect(verifyTake(take({ msg: 1, quote: 'our password is hunter2', as: 'told' }), g)).toEqual({ kept: [], dropped: 1 });
    expect(verifyTake(take({ msg: 1, quote: 'our password is hunter2', as: 'told' }), { ...g, refuse: [] }).kept).toHaveLength(1);
  });

  it('a command-looking rule is dropped, the same text as told is kept', () => {
    const g = given({ messages: [{ seq: 1, text: 'always run rm -rf dist' }] });
    expect(verifyTake(take({ msg: 1, quote: 'always run rm -rf dist', as: 'rule' }), g)).toEqual({ kept: [], dropped: 1 });
    expect(verifyTake(take({ msg: 1, quote: 'always run rm -rf dist', as: 'told' }), g).kept).toHaveLength(1);
  });

  it('a quote must be 3 to 300 chars on one line', () => {
    const long = 'ab '.repeat(99) + 'abc';
    expect(long).toHaveLength(300);
    const g = given({ messages: [{ seq: 1, text: 'ab\ncd' }, { seq: 2, text: `${long}a` }] });
    expect(verifyTake(take({ msg: 1, quote: 'ab\ncd', as: 'told' }, { msg: 1, quote: 'ab', as: 'told' }, { msg: 2, quote: `${long}a`, as: 'told' }), g)).toEqual({ kept: [], dropped: 3 });
    expect(verifyTake(take({ msg: 2, quote: long, as: 'told' }), g).kept).toHaveLength(1);
  });

  it('past max is dropped', () => {
    const e = { msg: 2, quote: 'we deploy on friday', as: 'told' };
    const r = verifyTake(take(e, e, e), given({ max: 2 }));
    expect(r.kept).toHaveLength(2);
    expect(r.dropped).toBe(1);
  });

  it('garbage keeps nothing and never throws', () => {
    for (const g of ['', '{', '{"take":5}', 'null', 'text {"take":[null, 4, "x"]} text']) {
      expect(() => verifyTake(g, given())).not.toThrow();
      expect(verifyTake(g, given()).kept).toEqual([]);
    }
    expect(verifyTake('{"take":[null, 4]}', given()).dropped).toBe(2);
    expect(verifyTake('x {"take":[]} y', given())).toEqual({ kept: [], dropped: 0 });
  });
});

describe('slugKey', () => {
  it('keeps [a-z0-9-], 1 to 40 chars', () => {
    expect(slugKey('Staging URL!')).toBe('staging-url');
    expect(slugKey('a'.repeat(50))).toBe('a'.repeat(40));
  });

  it('gives undefined when nothing is left', () => {
    expect(slugKey('')).toBeUndefined();
    expect(slugKey(5)).toBeUndefined();
    expect(slugKey('!!!')).toBeUndefined();
  });
});

describe('cheapestModel and lowestEffort', () => {
  const claude = JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code/mod.json', import.meta.url), 'utf8')) as ProviderManifest;

  it("answers the manifest's own cheapest model", () => {
    const priced = claude.models.filter((m) => m.price);
    const min = Math.min(...priced.map((m) => m.price?.input ?? Infinity));
    const want = priced.find((m) => m.price?.input === min)?.id;
    expect(want).toBeTruthy();
    expect(cheapestModel(claude)).toBe(want);
  });

  it('ties keep the manifest order, and no price gives the default', () => {
    expect(cheapestModel({ defaultModel: 'd', models: [{ id: 'a', price: { input: 2 } }, { id: 'b', price: { input: 1 } }, { id: 'c', price: { input: 1 } }] })).toBe('b');
    expect(cheapestModel({ defaultModel: 'd', models: [{ id: 'a' }, { id: 'b' }] })).toBe('d');
  });

  it('lowestEffort is the first entry, or undefined', () => {
    expect(lowestEffort(claude)).toBe('low');
    expect(lowestEffort({})).toBeUndefined();
    expect(lowestEffort({ efforts: [] })).toBeUndefined();
  });
});

describe('jobNote', () => {
  const f = (path: string, was: PointFile['was'], add: number | null, del: number | null): PointFile => ({ path, was, add, del });
  const id = (s: string): string => s;
  const check = { command: 'npm test', exitCode: 0, passed: true, ms: 12000, tail: '' };

  it('jobNote redacts before it cuts', () => {
    const key = 'sk-test-' + 'Z9'.repeat(16);
    expect(key).toHaveLength(40);
    const r = jobNote({ task: 'a'.repeat(290) + key, files: [], red: (s) => s.split(key).join('[hidden]') });
    expect(r.text).toContain('[hidden]');
    expect(r.text).not.toContain(key.slice(0, 8));
    expect(r.title).not.toContain(key.slice(0, 8));
  });

  it('prints each kind of file change', () => {
    const r = jobNote({ task: 'fix it', files: [f('a.ts', 'changed', 3, 1), f('b.ts', 'added', 5, 0), f('c.ts', 'removed', 0, 4), f('d.bin', 'changed', null, null)], red: id });
    expect(r.text).toContain('Changed: a.ts +3 -1, b.ts new, c.ts deleted, d.bin changed');
    expect(r.paths).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.bin']);
  });

  it('lists 30 files and cuts the task to 300', () => {
    const files = Array.from({ length: 31 }, (_, i) => f(`f${i}.ts`, 'changed', 1, 1));
    const r = jobNote({ task: 'b'.repeat(400), files, red: id });
    expect(r.paths).toHaveLength(30);
    expect(r.text).toContain('f29.ts');
    expect(r.text).not.toContain('f30.ts');
    expect(r.text.split('\n')[0]).toBe(`Task: ${'b'.repeat(300)}`);
  });

  it('prints the check result, and no Check line without one', () => {
    const files = [f('a.ts', 'changed', 1, 1)];
    expect(jobNote({ task: 't', files, check, red: id }).text).toContain('Check: npm test passed in 12 s');
    expect(jobNote({ task: 't', files, check: { ...check, passed: false, exitCode: 1 }, red: id }).text).toContain('Check: npm test failed (exit 1)');
    expect(jobNote({ task: 't', files, check: { ...check, skipped: 'No check is set.' }, red: id }).text).toContain('Check: No check is set.');
    expect(jobNote({ task: 't', files, red: id }).text).not.toContain('Check:');
  });

  it('the title is the first line, cut to 80', () => {
    expect(jobNote({ task: 'first line\nsecond', files: [], red: id }).title).toBe('Job finished: first line');
    expect(jobNote({ task: 'c'.repeat(200), files: [], red: id }).title).toBe(`Job finished: ${'c'.repeat(80)}`);
  });
});
