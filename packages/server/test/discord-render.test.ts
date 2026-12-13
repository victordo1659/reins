// What the Discord bot says (W39 spec D7 to D9, D14). Pure: no Discord, no server.
import { describe, expect, it } from 'vitest';
import {
  answered, answerOf, appLine, appOnly, card, failedLine, goalLine, labelOf, Live, parseCustomId, statusLine, steerLine, wakeLine,
} from '../src/mods/discord/render.js';
import type { ChannelChat } from '../src/mods/types.js';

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
    live.tool('Read a.txt\nand more');
    live.text('Done.');
    live.say('Said.');
    live.note('A note.');
    live.text('');
    expect(live.take()).toEqual(['Looking.\n- Read a.txt and more\nDone.\nSaid.\nNote: A note.']);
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

describe('statusLine', () => {
  const chat: ChannelChat = { id: CHAT, cwd: 'E:\\p', title: 'Fix the bug', status: 'idle', updatedAt: 0, provider: 'anthropic', model: 'm1', goal: '', spentUsd: 0, spentUnknown: false };

  it('says the words for each status', () => {
    expect(statusLine(chat, false)).toBe('Fix the bug | anthropic:m1 | Reasoning: default | Goal: none | Idle | Spent: $0.00 | Auto-approve: off (all chats)');
    for (const [status, word] of [['running', 'Working'], ['waiting', 'Waiting for an answer'], ['closed', 'Closed']] as const) {
      expect(statusLine({ ...chat, status }, true)).toContain(`| ${word} | Spent: $0.00 | Auto-approve: on (all chats)`);
    }
  });

  it('shows the effort, the goal cut to 60 and unknown spend', () => {
    const line = statusLine({ ...chat, effort: 'hi', effortLabel: 'High', goal: `ship\n${'g'.repeat(100)}`, spentUsd: 1.234, spentUnknown: true }, false);
    expect(line).toContain('Reasoning: High');
    expect(line).toContain(`Goal: ship ${'g'.repeat(55)} |`);
    expect(line).toContain('Spent: $1.23+');
    expect(statusLine({ ...chat, effort: 'hi' }, false)).toContain('Reasoning: hi');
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

  it('fills a field with its initial value, and sends a gate change to the app', () => {
    expect(buttons(q('budget')).map((b) => b.label)).toEqual(['Allow 2', 'Stop']);
    expect(answerOf('budget', 0)).toBe('allow 2');
    expect(buttons(q('resume')).map((b) => b.label)).toEqual(['Resume', 'Stop']);
    expect(answerOf('resume', 0)).toBe('resume');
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
