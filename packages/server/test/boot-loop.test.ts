// The loop test harness: the fake Messages server's queue, `on` and `delayMs`, `LoopTurn`, `bootLoop`, and the env setup file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keyStatus } from '../src/secrets.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { startFakeProvider } from './fake-provider.js';

afterEach(cleanup);

const post = (url: string, text: string) =>
  fetch(`${url}/v1/messages`, { method: 'POST', body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: text }] }) }).then((r) => r.text());

describe('the fake Messages server', () => {
  it('answers queued replies in order', async () => {
    const fake = await startFakeProvider();
    fake.push({ text: 'FIRST' }, { text: 'SECOND' });
    expect(await post(fake.url, 'a')).toContain('FIRST');
    expect(await post(fake.url, 'a')).toContain('SECOND');
    await fake.close();
  });

  it('with `on`, answers the first reply whose tag is in the last user text, or has none', async () => {
    const fake = await startFakeProvider();
    fake.push({ text: 'FOR-BETA', on: 'beta' }, { text: 'FOR-ALPHA', on: 'alpha' }, { text: 'ANY' });
    expect(await post(fake.url, 'say alpha')).toContain('FOR-ALPHA');
    expect(await post(fake.url, 'say beta')).toContain('FOR-BETA');
    expect(await post(fake.url, 'say gamma')).toContain('ANY');
    await fake.close();
  });

  it('with `delayMs`, the chunks arrive apart', async () => {
    const fake = await startFakeProvider();
    fake.push({ text: 'SLOW', delayMs: 60 });
    const res = await fetch(`${fake.url}/v1/messages`, { method: 'POST', body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'x' }] }) });
    const at: number[] = [];
    for await (const _ of res.body as unknown as AsyncIterable<Uint8Array>) at.push(Date.now());
    expect(at.length).toBeGreaterThan(2);
    expect(at.at(-1)! - at[0]!).toBeGreaterThanOrEqual(120);
    await fake.close();
  });
});

describe('bootLoop', () => {
  it('answers a message through the real loop', async () => {
    const w = await bootLoop([{ text: 'HELLO THERE' }]);
    const id = await w.session();
    expect((await w.say(id, 'hi')).status).toBe(200);
    await w.settled(id, 1);
    expect(JSON.stringify(w.store.readLog(id))).toContain('HELLO THERE');
    expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toHaveLength(1);
  });

  it('a turn with two tools is three model calls', async () => {
    const read = { name: 'Read', input: { file_path: 'reins-no-such-file.txt' } };
    const w = await bootLoop([{ tools: [read, read], text: 'DONE' }]);
    const id = await w.session();
    await w.say(id, 'go');
    await w.settled(id, 1);
    expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toHaveLength(3);
    expect(JSON.stringify(w.store.readLog(id))).toContain('DONE');
  });

  it('with `on`, two sessions on one server each get their own replies', async () => {
    const w = await bootLoop([{ text: 'BETA-ANSWER', on: 'beta' }, { text: 'ALPHA-ANSWER', on: 'alpha' }]);
    const a = await w.session();
    const b = await w.session();
    await w.say(a, 'alpha please');
    await w.settled(a, 1);
    await w.say(b, 'beta please');
    await w.settled(b, 1);
    const log = (id: string) => JSON.stringify(w.store.readLog(id));
    expect(log(a)).toContain('ALPHA-ANSWER');
    expect(log(a)).not.toContain('BETA-ANSWER');
    expect(log(b)).toContain('BETA-ANSWER');
  });
});

describe('the env setup file', () => {
  it('leaves no real Claude login readable', () => {
    const dir = process.env.CLAUDE_CONFIG_DIR!;
    expect(dir.startsWith(fs.realpathSync.native(os.tmpdir())) || dir.startsWith(os.tmpdir())).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(path.basename(dir)).not.toBe('.claude');
    expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    const claudeSub = JSON.parse(fs.readFileSync(new URL('../src/mods/claude-sub/mod.json', import.meta.url), 'utf8'));
    expect(keyStatus(claudeSub, new Map(), process.env).state).toBe('missing');
  });
});
