// Export a chat as Markdown: chatMarkdown on hand-made rows, and GET /api/sessions/:id/export through HTTP.
import { describe, expect, it } from 'vitest';
import type { LogRow } from '../src/store.js';
import { chatMarkdown } from '../src/chat-export.js';
import { bootLoop } from './http-helpers.js';

let seq = 0;
const row = (type: string, data: unknown, ts = 1_700_000_000_000 + seq * 1000): LogRow => ({ sessionId: 's1', seq: ++seq, ts, type, data });
const md = (rows: LogRow[], o: { title?: string; model?: string } = {}) => chatMarkdown({ title: o.title ?? 'Fix the cart', cwd: 'D:/work/shop', ...(o.model ? { aiName: o.model } : {}), rows });

describe('chatMarkdown', () => {
  it('1: an empty chat is the heading, the folder and the model, and nothing else', () => {
    const out = md([], { model: 'sonnet' });
    expect(out.startsWith('# Fix the cart\n')).toBe(true);
    expect(out).toContain('D:/work/shop');
    expect(out).toContain('sonnet');
    expect(out).not.toContain('undefined');
  });

  it('2: the model line is left out when no model is set', () => {
    expect(md([])).not.toMatch(/model/i);
  });

  it('3: a user message and a reply come out in order, with the reply cost', () => {
    const out = md([
      row('message', { role: 'user', text: 'make the cart' }),
      row('turn_ended', { text: 'Done: cart.js is written.', cost: 0.0123 }),
    ]);
    const a = out.indexOf('make the cart'), b = out.indexOf('Done: cart.js is written.');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(out).toContain('0.0123');
  });

  it('4: a job card lists its files and the check result', () => {
    const out = md([
      row('message', { role: 'user', text: 'go' }),
      row('point', {
        id: 'r_aaaaaaaa', at: 1, ms: 1, ended: 2,
        files: [{ path: 'cart.js', was: 'added' }, { path: 'old.js', was: 'removed' }],
        check: { command: 'npm test', exitCode: 1, passed: false, ms: 2500, tail: 'boom' },
      }),
    ]);
    expect(out).toContain('cart.js');
    expect(out).toContain('old.js');
    expect(out).toContain('added');
    expect(out).toContain('removed');
    expect(out).toContain('npm test');
    expect(out).toMatch(/fail/i);
  });

  it('5: a passing check reads as passed', () => {
    const out = md([row('point', { id: 'r_bbbbbbbb', at: 1, ms: 1, ended: 2, files: [], check: { command: 'npm test', exitCode: 0, passed: true, ms: 10, tail: '' } })]);
    expect(out).toContain('npm test');
    expect(out).toMatch(/pass/i);
  });

  it('6: a note row (a model switch) prints its own words', () => {
    const words = 'Model set to Opus from the next reply. The whole conversation goes to it as input.';
    expect(md([row('note', { text: words })])).toContain(words);
  });

  it('7: an empty reply and unknown row types print nothing, and odd data does not throw', () => {
    const out = md([
      row('turn_ended', { text: '', cost: 0.5 }),
      row('status', { status: 'idle' }),
      row('whatever_pack_row', { x: 1 }),
      row('message', null),
      row('point', null),
      row('note', 42),
    ]);
    expect(out.startsWith('# Fix the cart')).toBe(true);
    expect(out).not.toContain('whatever_pack_row');
    expect(out).not.toContain('null');
  });
});

describe('chatMarkdown: text sent while the agent works, a stopped reply, the total', () => {
  const count = (s: string, w: string) => s.split(w).length - 1;
  const card = (text: string, more: object = {}) => row('card_queued', { card: text, kind: 'steer', ...more });
  const said = (text: string, more: object = {}) => row('engine', { type: 'text', text, ...more });

  it('a text taken during the reply is there once, before the reply', () => {
    const out = md([row('message', { role: 'user', text: 'go' }), card('use the blue theme'), row('engine', { type: 'card_delivered', card: 'use the blue theme', channel: 'mid-turn' }), row('turn_ended', { text: 'Done.', cost: 1 })]);
    expect(count(out, 'use the blue theme')).toBe(1);
    expect(out.indexOf('use the blue theme')).toBeLessThan(out.indexOf('Done.'));
    expect(out).toContain('## You, while the agent worked');
  });

  it('a text that became the next message is there once, and one never sent is there too', () => {
    const out = md([
      card('first card'), card('second card'), row('turn_ended', { text: 'Done.', cost: 1 }), row('message', { role: 'user', text: 'first card\n\nsecond card', fromCards: true }),
      card('left over'), row('cards_unsent', { cards: ['left over'] }),
    ]);
    for (const w of ['first card', 'second card', 'left over']) expect(count(out, w), w).toBe(1);
  });

  it('a Stop, a playbook\'s own card and the words of Reins are not yours', () => {
    const out = md([card('halt', { kind: 'stop' }), card('auto words', { source: 'auto' }), card('wake words', { by: 'reins' })]);
    expect(out).not.toMatch(/halt|auto words|wake words/);
  });

  it('a reply cut by Stop or by a failure keeps what it had said, without the words of a helper', () => {
    const out = md([
      row('message', { role: 'user', text: 'go' }), said('I looked first.'), said('helper talk', { step: 'h1' }), said('Now I write.'),
      row('turn_ended', { text: '', by: 'review', cost: 1 }), row('turn_ended', { text: '', stopped: true, cost: 0.25 }),
      row('message', { role: 'user', text: 'again' }), said('Half a word'), row('turn_failed', { error: 'server restarted' }),
      row('message', { role: 'user', text: 'more' }), said('Let me see.'), row('turn_ended', { text: 'All done.', cost: 1 }),
    ]);
    expect(out).toMatch(/## Reply, stopped · [^\n]* · \$0\.25\n\nI looked first\.\n\nNow I write\.\n/);
    expect(out).toMatch(/## Reply, not finished · [^\n]*\n\nHalf a word\n/);
    expect(out).not.toContain('helper talk');
    expect(out).toContain('All done.');
  });

  it('the total is the sum the app shows: background helpers and Read aloud too, and "at least" when a part is not known', () => {
    const rows = [row('turn_ended', { text: 'yo', cost: 1 }), row('bg_ended', { bg: 'b1', cost: 2 }), row('media_spent', { cost: 0.5 })];
    expect(md(rows)).toContain('· total $3.5\n');
    expect(md([...rows, row('turn_ended', { text: 'no figure' })])).toContain('· total at least $3.5\n');
  });
});

describe('GET /api/sessions/:id/export', () => {
  const get = async (title?: string) => {
    const w = await bootLoop();
    const id = await w.session(title === undefined ? {} : { title });
    return w.api('GET', `/api/sessions/${id}/export`);
  };
  const filename = (h: { 'content-disposition'?: string | string[] }) => /filename="([^"]*)"/.exec(String(h['content-disposition']))?.[1];

  it('8: answers 200 Markdown as an attachment, the body starting with "# "', async () => {
    const r = await get('Fix the cart!');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(r.headers['content-disposition']).toBe('attachment; filename="fix-the-cart.md"');
    expect(r.text.startsWith('# ')).toBe(true);
  });

  it('9: the slug is lower-case letters and digits joined by single dashes', async () => {
    expect(filename((await get('  --Hello,   World__2 ---')).headers)).toBe('hello-world-2.md');
  });

  it('10: the slug is at most 60 characters, and `chat` when empty', async () => {
    const long = filename((await get('abcdefghij '.repeat(20))).headers)!;
    expect(long.endsWith('.md')).toBe(true);
    expect(long.length - 3).toBeLessThanOrEqual(60);
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.md$/);
    expect(filename((await get('???')).headers)).toBe('chat.md');
    expect(filename((await get()).headers)).toBe('chat.md');
  });

  it('11: an unknown session is 404', async () => {
    const w = await bootLoop();
    expect((await w.api('GET', '/api/sessions/nope/export')).status).toBe(404);
  });
});
