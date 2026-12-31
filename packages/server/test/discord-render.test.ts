// What the Discord bot says (W39 spec D7 to D9, D14). Pure: no Discord, no server.
import { describe, expect, it } from 'vitest';
import { tables,
  answered, answerOf, appLine, appOnly, card, failedLine, goalLine, labelOf, Live, parseCustomId, modelLine, steerLine, wakeLine,
} from '../src/mods/discord/render.js';

const CHAT = 'aaaaaaaaaaaa';
const Q = 'bbbbbbbbbbbb';
const REST = 'The rest is in the Reins app.';
const q = (kind: string, over: Record<string, unknown> = {}) => ({ id: Q, kind, prompt: 'the prompt', ...over });
const carded = (question: Record<string, unknown>) => {
  const out = card(question, CHAT);
  if (typeof out === 'string') throw new Error(`app only: ${out}`);
  return out;
};
const buttons = (question: Record<string, unknown>) => carded(question).components.flatMap((r) => r.components);

describe('Live', () => {
  it('puts text, tool, say and note lines into one message', () => {
    const live = new Live();
    expect(live.take()).toEqual([]);
    live.text('Looking.');
    live.tool('Read');
    live.text('Done.');
    live.say('Said.');
    live.note('A note.');
    live.text('');
    expect(live.take()).toEqual(['Looking.\n-# 🔧 Worked: 1 read\nDone.\nSaid.\n-# Note: A note.']);
  });

  it('counts the tool calls between two texts in one line (W67)', () => {
    const live = new Live();
    for (const t of ['PowerShell', 'Read', 'Grep', 'Read', 'Glob', 'reins_load']) live.tool(t);
    expect(live.take()).toEqual(['-# 🔧 Worked: 2 reads, 2 searches, 1 command, 1 other step']);
    live.text('Found it.');
    live.tool('Edit');
    live.tool('Write');
    expect(live.take()).toEqual(['-# 🔧 Worked: 2 reads, 2 searches, 1 command, 1 other step\nFound it.\n-# 🔧 Worked: 2 edits']);
  });

  it('turns a table into a list and keeps a code block whole across parts', () => {
    expect(tables('Hi\n| A | B |\n|---|:--|\n| 1 | 2 |\n| 3 | 4 |\nBye')).toBe('Hi\n**A · B**\n- 1 · 2\n- 3 · 4\nBye');
    expect(tables('```\n| A | B |\n|---|---|\n```')).toBe('```\n| A | B |\n|---|---|\n```');
    const live = new Live();
    live.text(['```ts', ...Array.from({ length: 40 }, (_, i) => `const x${i} = ${'1'.repeat(80)};`), '```'].join('\n'));
    const parts = live.take();
    expect(parts.length).toBe(2);
    expect(parts[0]!.endsWith('\n```')).toBe(true);
    expect(parts[1]!.startsWith('```ts\n')).toBe(true);
    expect(parts.every((p) => p.length <= 2000)).toBe(true);
  });

  it('cuts at a line end, never over 1,900, and keeps earlier parts as they were', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `${i} ${'x'.repeat(95)}`);
    const live = new Live();
    live.text(lines.slice(0, 30).join('\n'));
    const first = live.take();
    live.text(lines.slice(30).join('\n'));
    const parts = live.take();
    expect(parts.length).toBe(3);
    expect(parts[0]).toBe(first[0]);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1900);
    expect(parts.join('\n')).toBe(lines.join('\n'));
  });

  it('cuts one long line without splitting a surrogate pair', () => {
    const live = new Live();
    live.text(`a${'😀'.repeat(2000)}`);
    const parts = live.take();
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(1900);
      expect(p).not.toMatch(/\p{Cs}/u);
    }
    expect(parts.join('')).toBe(`a${'😀'.repeat(2000)}`);
  });

  /** What Discord shows inside the code block of one part; the part must be one whole block. */
  const inside = (part: string, lang: string) => {
    expect(part.length).toBeLessThanOrEqual(2000);
    expect(part.startsWith(`\`\`\`${lang}\n`)).toBe(true);
    expect(part.endsWith('\n```')).toBe(true);
    const body = part.slice(lang.length + 4, -4);
    expect(body.trim()).not.toBe('');
    expect(body).not.toContain('```');
    return body;
  };

  it('cuts one long line inside a code block, each part a whole block with text', () => {
    const live = new Live();
    const long = `{"a":"${'x'.repeat(2500)}😀${'y'.repeat(2500)}"}`;
    live.text(`\`\`\`json\n${long}\n\`\`\``);
    const parts = live.take();
    expect(parts).toHaveLength(3);
    expect(parts.map((p) => inside(p, 'json')).join('')).toBe(long);
    live.text('After.');
    expect(live.take().slice(0, 2)).toEqual(parts.slice(0, 2));
  });

  it('never posts an empty code block: the opening line goes with its text, the closing line with the part before', () => {
    const live = new Live();
    live.text(`Here:\n\`\`\`json\n${'x'.repeat(2500)}\n\`\`\``);
    const parts = live.take();
    expect(parts[0]).toBe('Here:');
    expect(parts.slice(1).map((p) => inside(p, 'json')).join('')).toBe('x'.repeat(2500));

    const full = new Live();
    full.text(`\`\`\`\n${'x'.repeat(1896)}\n\`\`\`\nAfter.`);   // the closing line starts at 1,901
    expect(full.take()).toEqual([`\`\`\`\n${'x'.repeat(1896)}\n\`\`\``, 'After.']);
  });

  it('a block that opens with a very long line, or a one-line block, does not repeat itself in every part', () => {
    const live = new Live();
    live.text(`\`\`\`${'x'.repeat(2500)}\nend\n\`\`\``);
    expect(live.take().join('').match(/x/g)).toHaveLength(2500);
    const one = new Live();
    one.text(`\`\`\`npm test\`\`\`\n${Array(30).fill('z'.repeat(99)).join('\n')}`);
    expect(one.take().join('\n').match(/```/g)).toHaveLength(2);
  });

  it('stops at 10 parts and says where the rest is', () => {
    const live = new Live();
    live.text('y'.repeat(1900 * 30));
    const parts = live.take();
    expect(parts).toHaveLength(10);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1900);
    expect(parts[9]!.endsWith(`\n${REST}`)).toBe(true);
    const short = new Live();
    short.text('y'.repeat(1900 * 9 + 100));
    expect(short.take().join('')).not.toContain(REST);
  });
});

describe('modelLine', () => {
  it('strips the provider prefix and omits an unset effort', () => {
    expect(modelLine({ provider: 'anthropic', model: 'anthropic:m1' })).toBe('Model: m1');
    expect(modelLine({ provider: 'local', model: 'm1:latest' })).toBe('Model: m1:latest');
  });

  it('uses the effort label when available and the effort ID otherwise', () => {
    expect(modelLine({ provider: 'local', model: 'm1', effort: 'hi', effortLabel: 'High' })).toBe('Model: m1 · Reasoning: High');
    expect(modelLine({ provider: 'local', model: 'm1', effort: 'hi' })).toBe('Model: m1 · Reasoning: hi');
  });
});

describe('card', () => {
  it('asks for a tool with Allow and Deny, the detail as a code block', () => {
    const c = carded(q('tool', { plain: 'Run npm test', detail: '{"command":"echo ```"}' }));
    expect(c.content).toBe('Approval needed: Run npm test\n```\n{\n  "command": "echo \'\'\'"\n}\n```');
    expect(c.components).toHaveLength(1);
    expect(c.components[0]!.type).toBe(1);
    expect(buttons(q('tool'))).toEqual([
      { type: 2, style: 1, label: 'Allow', custom_id: `q:${CHAT}:${Q}:0` },
      { type: 2, style: 2, label: 'Deny', custom_id: `q:${CHAT}:${Q}:1` },
    ]);
    expect(answerOf('tool', 0)).toBe('y');
    expect(answerOf('tool', 1)).toBe('n');
    expect(answerOf('tool', 2)).toBeUndefined();
    expect(carded(q('tool')).content).toBe('Approval needed: the prompt');
  });

  it('cuts the detail to 600 and the whole card under 1,900', () => {
    const c = carded(q('trust', { prompt: 'p'.repeat(3000), detail: 'd'.repeat(3000) }));
    expect(c.content.startsWith('Reins asks: ppp')).toBe(true);
    expect(c.content).toContain(`\`\`\`\n${'d'.repeat(600)}\n\`\`\``);
    expect(c.content.length).toBeLessThanOrEqual(1900);
  });

  it('shows hidden characters in the words and in the detail', () => {
    const c = carded(q('tool', { plain: 'Run echo a\u202eb', detail: JSON.stringify({ command: 'echo a\u202eb\u200bc\u001b' }) }));
    expect(c.content).toBe('Approval needed: Run echo a<U+202E\\>b\n```\n{\n  "command": "echo a<U+202E>b<U+200B>c\\u001b"\n}\n```');
    const t = carded(q('trust', { prompt: 'Trust\u200b this?', detail: 'npm test\nnpm\u202e run' }));
    expect(t.content).toBe('Reins asks: Trust<U+200B> this?\n```\nnpm test\nnpm<U+202E> run\n```');
  });

  it('fills a field with its initial value, and sends a gate change to the app', () => {
    expect(buttons(q('budget')).map((b) => b.label)).toEqual(['Allow 2', 'Skip and go on', 'Stop']);
    expect(answerOf('budget', 0)).toBe('allow 2');
    expect(answerOf('budget', 1)).toBe('skip');
    expect(buttons(q('resume')).map((b) => b.label)).toEqual(['Resume', 'Skip this step', 'Stop']);
    expect(answerOf('resume', 0)).toBe('resume');
    expect(answerOf('resume', 1)).toBe('skip');
    expect(buttons(q('gate')).map((b) => b.label)).toEqual(['Approve', 'Request changes in the app', 'Stop']);
    expect(answerOf('gate', 0)).toBe('approve');
    expect(answerOf('gate', 1)).toBeNull();
  });

  it('gives only a line for the app-only questions', () => {
    const money = 'Reins is waiting for an answer in the app: a spending limit.';
    const bound = 'Reins is waiting for an answer in the app: a bound approval.';
    expect(card(q('usd'), CHAT)).toBe(money);
    expect(card(q('gate', { human: true }), CHAT)).toBe(bound);
    expect(appOnly(q('usd'))).toBe(money);
    expect(appOnly(q('gate', { human: true }))).toBe(bound);
    expect(appOnly(q('gate'))).toBeUndefined();
    expect(appOnly(q('resume', { human: true }))).toBeUndefined();
  });

  it('never makes a custom_id over 100, and reads its own back', () => {
    for (const kind of ['budget', 'gate', 'judge', 'resume', 'switch', 'tool', 'trust']) {
      for (const b of buttons(q(kind))) expect(b.custom_id.length).toBeLessThanOrEqual(100);
    }
    expect(carded(q('tool', { id: 'z'.repeat(200) })).components).toEqual([]);
    expect(parseCustomId(`q:${CHAT}:${Q}:1`)).toEqual({ chat: CHAT, question: Q, index: 1 });
    for (const bad of ['', 'q:a:b', `x:${CHAT}:${Q}:1`, `q:${CHAT}:${Q}:-1`, `q:${CHAT}:${Q}:1:2`, `q:../x:${Q}:1`, 7]) expect(parseCustomId(bad)).toBeUndefined();
  });
});

describe('lines', () => {
  it('says who answered with the label', () => {
    expect(answered('discord', 'Allow')).toBe('Answered in Discord: Allow');
    expect(answered('app', 'Allow')).toBe('Answered in the app: Allow');
    expect(answered('auto', 'Allow')).toBe('Answered automatically: Allow');
    expect(answered('closed', 'the turn ended')).toBe('Closed: the turn ended');
    expect(labelOf('tool', 'n not now')).toBe('Deny');
    expect(labelOf('tool', 'y')).toBe('Allow');
    expect(labelOf('budget', 'allow 5')).toBe('Allow');
    expect(labelOf('usd', 'allow $3')).toBe('Allow');
    expect(labelOf('gate', 'changes use tabs')).toBe('Request changes');
    expect(labelOf('tool', `nope ${'z'.repeat(80)}`)).toBe(`nope ${'z'.repeat(45)}`);
  });

  it('cuts each row line', () => {
    expect(appLine('hi')).toBe('App: hi');
    expect(appLine('h'.repeat(5000))).toHaveLength(1900);
    expect(steerLine('s'.repeat(5000))).toHaveLength(1900);
    expect(steerLine('faster')).toBe('App (steer): faster');
    expect(wakeLine(`job done\nlong output`)).toBe('Reins woke this chat: job done');
    expect(wakeLine('w'.repeat(500))).toBe(`Reins woke this chat: ${'w'.repeat(200)}`);
    expect(goalLine('ship it')).toBe('Goal set: ship it');
    expect(goalLine('g'.repeat(500))).toBe(`Goal set: ${'g'.repeat(200)}`);
    expect(goalLine('')).toBe('Goal cleared.');
    expect(failedLine('e'.repeat(500))).toBe(`The turn failed: ${'e'.repeat(300)}`);
  });
});

it('renders thinking as escaped small text and clips the block to 600 characters', () => {
  const live = new Live();
  live.thinking('first *thought*\r\n\r\nsecond');
  expect(live.take()).toEqual(['-# 💭 first \\*thought\\*\n-# 💭 second']);

  const long = new Live();
  long.thinking('x'.repeat(900));
  expect(long.take()).toEqual([`-# 💭 ${'x'.repeat(593)}…`]);
});
