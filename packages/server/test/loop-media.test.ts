import type { Media } from '@reins/core';
import { describe, expect, it } from 'vitest';
import { forWire } from '../src/loop/media.js';
import type { Msg } from '../src/loop/types.js';

const ref = (kind: Media['kind'], mime: string, name: string, sha: string, size = 240 * 1024): Media => ({ kind, mime, name, size, sha, tokens: 1600 });
const PNG = ref('image', 'image/png', 'shot.png', 'a'.repeat(64));
const TXT = ref('file', 'text/plain', 'notes.txt', 'b'.repeat(64), 40);
const OGG = ref('audio', 'audio/ogg', 'memo.m4a', 'c'.repeat(64), 2.1 * 1024 * 1024);
const ZIP = ref('file', 'application/zip', 'data.zip', 'd'.repeat(64), 3 * 1024 * 1024);
const BYTES: Record<string, Buffer> = {
  [PNG.sha]: Buffer.from('png-bytes'),
  [TXT.sha]: Buffer.from('hello sk-secret-1234'),
  [OGG.sha]: Buffer.from('sound'),
  [ZIP.sha]: Buffer.from('zip'),
};
const reads: string[] = [];
const io = () => ({
  read: async (sha: string) => (reads.push(sha), BYTES[sha]!),
  red: (t: string) => t.replace(/sk-secret-\d+/g, '[hidden]'),
  redAll: (t: string) => t.replace(/sk-secret-\d+/g, '[hidden]'),
});
const user = (...media: Media[]): Msg => ({ role: 'user', blocks: [{ type: 'text', text: 'look' }, ...media.map((m) => ({ type: 'media' as const, media: m }))] });
const both = ['image/png'];

describe('forWire', () => {
  it('a taken image carries its base64 and the history is not changed', async () => {
    const msgs = [user(PNG)];
    const before = JSON.stringify(msgs);
    const { msgs: out, sent } = await forWire(msgs, { user: both }, io());
    expect(out[0]!.blocks[1]).toEqual({ type: 'media', media: { ...PNG, data: BYTES[PNG.sha]!.toString('base64') } });
    expect([...sent]).toEqual([PNG.sha]);
    expect(JSON.stringify(msgs)).toBe(before);
  });
  it('a request with no media comes back as it was', async () => {
    const msgs: Msg[] = [{ role: 'user', blocks: [{ type: 'text', text: 'hi' }] }];
    expect((await forWire(msgs, { user: both }, io())).msgs).toBe(msgs);
  });
  it('base64 is made once per sha across calls', async () => {
    const shared = io();
    const cache = new Map<string, string>();
    reads.length = 0;
    await forWire([user(PNG)], { user: both }, { ...shared, cache });
    await forWire([user(PNG)], { user: both }, { ...shared, cache });
    expect(reads).toEqual([PNG.sha]);
  });
  it('a text file the model cannot take becomes its redacted text', async () => {
    const { msgs } = await forWire([user(TXT)], {}, io());
    expect(msgs[0]!.blocks[1]).toEqual({ type: 'text', text: 'File notes.txt:\nhello [hidden]' });
  });
  it('an image, a sound and a file the model cannot take become plain notes', async () => {
    const { msgs, sent } = await forWire([user(PNG, OGG, ZIP)], {}, io());
    const t = msgs[0]!.blocks.map((b) => (b.type === 'text' ? b.text : ''));
    expect(t[1]).toBe('[The user attached an image, shot.png (image/png, 240 KB). This model cannot see images here. Ask the user what it shows if you need it.]');
    expect(t[2]).toBe(`[The user attached a sound, memo.m4a (audio/ogg, 2.1 MB), media id ${OGG.sha}. You cannot hear it. Ask the user what it says, or transcribe it by its media id if you have a tool for that.]`);
    expect(t[3]).toContain('The user attached a file, data.zip (application/zip, 3.0 MB). This model cannot read it here. It is not in the project folder.');
    expect(sent.size).toBe(0);
  });
  it('a tool image in a result the model takes stays in the result', async () => {
    const msgs: Msg[] = [{ role: 'user', blocks: [{ type: 'tool_result', id: 't1', content: 'done', media: [PNG] }] }];
    const b = (await forWire(msgs, { result: both }, io())).msgs[0]!.blocks;
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ type: 'tool_result', content: 'done', media: [{ sha: PNG.sha, data: expect.any(String) }] });
  });
  it('with no result list but a user list, a tool image follows the results as a user media block', async () => {
    const msgs: Msg[] = [{ role: 'user', blocks: [
      { type: 'tool_result', id: 't1', content: 'done', media: [PNG] },
      { type: 'tool_result', id: 't2', content: 'plain' },
      { type: 'text', text: 'card' },
    ] }];
    const b = (await forWire(msgs, { user: both }, io())).msgs[0]!.blocks;
    expect(b.map((x) => x.type)).toEqual(['tool_result', 'tool_result', 'text', 'media', 'text']);
    expect(b[0]).not.toHaveProperty('media');
    expect(b[2]).toEqual({ type: 'text', text: '[image from the tool call t1]' });
    expect(b[3]).toMatchObject({ type: 'media', media: { sha: PNG.sha, data: expect.any(String) } });
    expect(b[4]).toEqual({ type: 'text', text: 'card' });
    expect(msgs[0]!.blocks[0]).toMatchObject({ media: [PNG] });
  });
  it('a tool image the model takes nowhere is a note in the result text', async () => {
    const msgs: Msg[] = [{ role: 'user', blocks: [{ type: 'tool_result', id: 't1', content: 'shot', media: [PNG] }] }];
    const b = (await forWire(msgs, {}, io())).msgs[0]!.blocks[0]!;
    expect(b).toMatchObject({ type: 'tool_result' });
    const c = (b as { content: string; media?: unknown }).content;
    expect(c).toBe('shot\n\n[The tool returned an image, shot.png (image/png, 240 KB). This model cannot see images in tool results here.]');
    expect(b).not.toHaveProperty('media');
  });
  it('a media in the noted set is a note even when the model takes it', async () => {
    const { msgs, sent } = await forWire([user(PNG)], { user: both }, { ...io(), noted: new Set([PNG.sha]) });
    expect(msgs[0]!.blocks[1]!.type).toBe('text');
    expect(sent.size).toBe(0);
  });
  it('a file that is gone from the store is a note, not a crash', async () => {
    const { msgs } = await forWire([user(PNG)], { user: both }, { ...io(), read: async () => { throw new Error('ENOENT'); } });
    expect(msgs[0]!.blocks[1]).toMatchObject({ type: 'text', text: expect.stringContaining('shot.png') });
  });
});
