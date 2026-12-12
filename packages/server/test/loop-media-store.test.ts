// W25 task A: a media block and a tool result with media in the conversation file, in the token count, and in the plain-text forms.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Media } from '@reins/core';
import { chooseCut, CHARS_PER_TOKEN, tokensOf, transcript } from '../src/loop/compact.js';
import { flattenRounds, pairUp, resultBlock } from '../src/loop/pairs.js';
import { openConversation } from '../src/loop/store.js';
import type { Msg } from '../src/loop/types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const home = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-media-store-'));
  dirs.push(d);
  return d;
};

const png: Media = { kind: 'image', mime: 'image/png', name: 'shot.png', size: 240_000, sha: 'a'.repeat(64), tokens: 1600 };
const pdf: Media = { kind: 'file', mime: 'application/pdf', name: 'spec.pdf', size: 9000, sha: 'b'.repeat(64), tokens: 4000 };

const roundTrip = (msgs: Msg[]) => {
  const h = home();
  const id = randomUUID();
  const c = openConversation(h, id);
  for (const m of msgs) c.appendMsg(m, 'openai-chat');
  return { h, id, loaded: openConversation(h, id).load('openai-chat'), file: path.join(h, 'conversations', `${id}.jsonl`) };
};

describe('the conversation file keeps media refs', () => {
  const call = { type: 'tool_call', id: 'c1', name: 'Read', args: {} } as const;
  const msgs: Msg[] = [
    { role: 'user', blocks: [{ type: 'text', text: 'look' }, { type: 'media', media: png }] },
    { role: 'assistant', blocks: [call] },
    { role: 'user', blocks: [resultBlock('c1', 'Read it', false, [pdf])] },
  ];

  it('a media block and a tool result with media survive the file', () => {
    const { loaded } = roundTrip(msgs);
    expect(loaded.skipped).toBe(0);
    expect(loaded.msgs).toEqual(msgs);
  });

  it('no `data` is written, even when the block in memory carries it', () => {
    const withData: Msg[] = [
      { role: 'user', blocks: [{ type: 'media', media: { ...png, data: 'QUJD' } }] },
      { role: 'assistant', blocks: [call] },
      { role: 'user', blocks: [resultBlock('c1', 'x', false, [{ ...pdf, data: 'QUJD' }])] },
    ];
    const { file, loaded } = roundTrip(withData);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('QUJD');
    expect(loaded.msgs[0]!.blocks[0]).toEqual({ type: 'media', media: png });
  });

  const damaged = (blocks: unknown[]) => {
    const h = home();
    const id = randomUUID();
    openConversation(h, id).appendMsg({ role: 'user', blocks: [{ type: 'text', text: 'ok' }] }, 'openai-chat');
    const file = path.join(h, 'conversations', `${id}.jsonl`);
    fs.appendFileSync(file, `${JSON.stringify({ t: 'msg', role: 'user', blocks })}\n`);
    return openConversation(h, id).load('openai-chat');
  };

  it.each([
    ['a sha that breaks the rule', { ...png, sha: '../../etc/passwd' }],
    ['an upper case sha', { ...png, sha: 'A'.repeat(64) }],
    ['a mime that disagrees with its kind', { ...png, kind: 'audio' }],
    ['a mime Reins never makes', { ...png, mime: 'video/x-msvideo', kind: 'file' }],
    ['a size that is not a number', { ...png, size: '9' }],
    ['a negative token count', { ...png, tokens: -1 }],
  ])('a media block with %s is a damaged line', (_why, bad) => {
    const loaded = damaged([{ type: 'media', media: bad }]);
    expect(loaded.skipped).toBe(1);
    expect(loaded.msgs).toHaveLength(1);
  });

  it('a tool result whose media is bad is a damaged line', () => {
    expect(damaged([{ type: 'tool_result', id: 'c1', content: 'x', media: [{ ...png, sha: 'zz' }] }]).skipped).toBe(1);
  });
});

describe('compaction sees media', () => {
  it('blockChars adds tokens * CHARS_PER_TOKEN, in a user media block and in a tool result', () => {
    const user: Msg = { role: 'user', blocks: [{ type: 'media', media: png }] };
    expect(tokensOf([user])).toBe(1600);
    const result: Msg = { role: 'user', blocks: [resultBlock('c1', 'abcd', false, [pdf, png])] };
    expect(tokensOf([result])).toBe(1 + 4000 + 1600);
    expect(CHARS_PER_TOKEN).toBe(4);
  });

  it('chooseCut counts a big image, so the tail is shorter', () => {
    const text = (t: string): Msg => ({ role: 'user', blocks: [{ type: 'text', text: t }] });
    const reply: Msg = { role: 'assistant', blocks: [{ type: 'text', text: 'ok' }] };
    const img: Msg = { role: 'user', blocks: [{ type: 'media', media: { ...png, tokens: 30_000 } }, { type: 'text', text: 'see' }] };
    const history = [text('one'), reply, img, reply, text('two')];
    // The image alone is over the 25,000 token tail, so the tail starts at the user message before the reply that follows it.
    expect(chooseCut(history, 1_000_000)).toBe(2);
  });
});

describe('plain-text forms', () => {
  const tail: Msg[] = [
    { role: 'user', blocks: [{ type: 'text', text: 'look' }, { type: 'media', media: png }] },
    { role: 'assistant', blocks: [{ type: 'tool_call', id: 'c1', name: 'Read', args: {} }] },
    { role: 'user', blocks: [resultBlock('c1', 'Read it', false, [pdf])] },
  ];

  it('flattenRounds writes a media block as [image shot.png]', () => {
    expect(flattenRounds(tail)[0]!.blocks).toEqual([{ type: 'text', text: 'look' }, { type: 'text', text: '[image shot.png]' }]);
  });

  it('flattenRounds keeps the name of the media of a result', () => {
    expect(flattenRounds(tail)[2]!.blocks).toEqual([{ type: 'text', text: '[tool result Read it [file spec.pdf]]' }]);
  });

  it('the summary transcript names the media', () => {
    expect(transcript(tail)).toContain('[image shot.png]');
  });

  it('pairUp keeps the media of a result and a media block beside it', () => {
    const rest: Msg[] = [
      tail[1]!,
      { role: 'user', blocks: [resultBlock('c1', 'x', false, [pdf]), { type: 'media', media: png }] },
    ];
    expect(pairUp(rest).msgs[1]!.blocks).toEqual([resultBlock('c1', 'x', false, [pdf]), { type: 'media', media: png }]);
  });

  it('resultBlock with no media is the block it was', () => {
    expect(resultBlock('c1', 'x')).toEqual({ type: 'tool_result', id: 'c1', content: 'x' });
    expect(resultBlock('c1', 'x', true, [])).toEqual({ type: 'tool_result', id: 'c1', content: 'x', isError: true });
  });
});
