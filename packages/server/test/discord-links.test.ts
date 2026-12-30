// W39 D2, D11: links.json and state.json of the Discord bridge. Files only, no server and no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { legacyConfig, Links, loadState, saveState } from '../src/mods/discord/links.js';

const DAMAGED = 'links.json is damaged. Fix or remove it, then restart.';
const UNWRITTEN = 'links.json could not be written. Check the Reins folder, then restart.';
const [C1, C2, T1, T2, T3] = ['100000000000000001', '100000000000000002', '200000000000000001', '200000000000000002', '200000000000000003'];

let home: string, folder: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-links-'));
  folder = path.join(home, 'discord');
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const put = (name: string, text: string) => {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), text);
};
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));

describe('links.json', () => {
  it('starts empty, writes nothing until saved, and round-trips', () => {
    const a = Links.load(folder);
    expect(a.channels()).toEqual([]);
    expect(a.threads()).toEqual([]);
    expect(fs.existsSync(folder)).toBe(false);
    a.link(C1, 'E:\\proj');
    expect(a.bind(T1, 'aaaaaaaaaaaa', C1)).toBe(true);
    a.setGone(T1);
    a.save();
    expect(read('links.json')).toEqual({
      v: 1,
      channels: { [C1]: { cwd: 'E:\\proj' } },
      threads: { [T1]: { chat: 'aaaaaaaaaaaa', channel: C1, gone: true } },
    });
    expect(fs.readdirSync(folder)).toEqual(['links.json']); // no temp file left
    const b = Links.load(folder);
    expect(b.cwdOf(C1)).toBe('E:\\proj');
    expect(b.bindingOf(T1)).toEqual({ chat: 'aaaaaaaaaaaa', channel: C1, gone: true });
    expect(b.threadOf('aaaaaaaaaaaa')).toBe(T1);
  });

  it.each(['300000000000000001', null])('ignores legacy status %s when loading and saving', (status) => {
    put('links.json', JSON.stringify({
      v: 1,
      channels: { [C1]: { cwd: 'E:/proj' } },
      threads: { [T1]: { chat: 'aaaaaaaaaaaa', channel: C1, status } },
    }));
    const links = Links.load(folder);
    const binding = { chat: 'aaaaaaaaaaaa', channel: C1 };
    expect(links.bindingOf(T1)).toEqual(binding);
    links.save();
    expect(read('links.json').threads[T1]).toEqual(binding);
  });

  it('keeps one chat in at most one thread', () => {
    const l = Links.load(folder);
    l.link(C1, 'E:\\proj');
    expect(l.bind(T1, 'aaaaaaaaaaaa', C1)).toBe(true);
    expect(l.bind(T2, 'aaaaaaaaaaaa', C1)).toBe(false);
    expect(l.bindingOf(T2)).toBeUndefined();
    expect(l.threadOf('aaaaaaaaaaaa')).toBe(T1);
  });

  it('does not give a bound thread another chat', () => {
    const l = Links.load(folder);
    l.link(C1, 'E:\\proj');
    l.bind(T1, 'aaaaaaaaaaaa', C1);
    expect(l.bind(T1, 'bbbbbbbbbbbb', C1)).toBe(false);
    expect(l.bind(T1, 'aaaaaaaaaaaa', C1)).toBe(true); // the same pair again changes nothing
    expect(l.bindingOf(T1)).toEqual({ chat: 'aaaaaaaaaaaa', channel: C1 });
  });

  it('unbind frees the chat; unlink drops the channel and its threads only', () => {
    const l = Links.load(folder);
    l.link(C1, 'E:\\one');
    l.link(C2, 'E:\\two');
    l.bind(T1, 'aaaaaaaaaaaa', C1);
    l.bind(T2, 'bbbbbbbbbbbb', C1);
    l.bind(T3, 'cccccccccccc', C2);
    l.unbind(T2);
    expect(l.bind(T2, 'bbbbbbbbbbbb', C1)).toBe(true);
    expect(l.unlink(C1)).toEqual([T1, T2]);
    expect(l.cwdOf(C1)).toBeUndefined();
    expect(l.threads().map(([t]) => t)).toEqual([T3]);
    expect(l.channels()).toEqual([[C2, { cwd: 'E:\\two' }]]);
  });

  it('linking again changes the folder and keeps the threads', () => {
    const l = Links.load(folder);
    l.link(C1, 'E:\\one');
    l.bind(T1, 'aaaaaaaaaaaa', C1);
    l.link(C1, 'E:\\two');
    expect(l.cwdOf(C1)).toBe('E:\\two');
    expect(l.bindingOf(T1)?.chat).toBe('aaaaaaaaaaaa');
  });

  it('a channel keeps the last message seen in it: only forward, over a save and a new folder, and gone with the link', () => {
    const l = Links.load(folder);
    l.setSeen(C1, '5'); // not linked: nothing to keep it on
    l.link(C1, 'E:\\one');
    expect(l.seenOf(C1)).toBeUndefined();
    l.setSeen(C1, '900');
    l.setSeen(C1, '1000');
    l.setSeen(C1, '999');
    l.link(C1, 'E:\\two');
    l.save();
    const b = Links.load(folder);
    expect(b.channels()).toEqual([[C1, { cwd: 'E:\\two', last: '1000' }]]);
    b.unlink(C1);
    b.link(C1, 'E:\\one');
    expect(b.seenOf(C1)).toBeUndefined();
  });

  it.each([
    ['a channel with a bad last id', JSON.stringify({ v: 1, channels: { [C1]: { cwd: 'E:/proj', last: 'x' } }, threads: {} })],
    ['not JSON', '{'],
    ['another version', JSON.stringify({ v: 2, channels: {}, threads: {} })],
    ['no threads', JSON.stringify({ v: 1, channels: {} })],
    ['a channel with no folder', JSON.stringify({ v: 1, channels: { [C1]: {} }, threads: {} })],
    ['a thread with no chat', JSON.stringify({ v: 1, channels: {}, threads: { [T1]: { channel: C1 } } })],
    ['one chat in two threads', JSON.stringify({ v: 1, channels: {}, threads: { [T1]: { chat: 'a', channel: C1 }, [T2]: { chat: 'a', channel: C1 } } })],
  ])('a damaged file (%s) throws and is left as it is', (_why, text) => {
    put('links.json', text);
    expect(() => Links.load(folder)).toThrow(DAMAGED);
    expect(fs.readFileSync(path.join(folder, 'links.json'), 'utf8')).toBe(text);
  });

  it('what could not take its place is read at the next start, unless it was cut short or the file is newer', () => {
    const file = path.join(folder, 'links.json');
    const text = (cwd: string) => JSON.stringify({ v: 1, channels: { [C1]: { cwd } }, threads: {} });
    put('links.json', text('old'));
    fs.utimesSync(file, 1000, 1000);
    put('links.json.new', text('new'));
    expect(Links.load(folder).cwdOf(C1)).toBe('new');
    put('links.json.new', text('new').slice(0, -5));
    expect(Links.load(folder).cwdOf(C1)).toBe('old');
    put('links.json.new', text('new'));
    fs.utimesSync(`${file}.new`, 500, 500);
    expect(Links.load(folder).cwdOf(C1)).toBe('old');
  });

  it('a failed write throws with the words', () => {
    const l = Links.load(folder);
    l.link(C1, 'E:\\proj');
    fs.writeFileSync(folder, 'a file where the folder should be');
    expect(() => l.save()).toThrow(UNWRITTEN);
  });
});

describe('state.json', () => {
  it('a missing file is a fresh v3; a save round-trips', () => {
    expect(loadState(folder)).toEqual({ v: 3, done: [] });
    saveState(folder, { v: 3, done: ['5', '7'], commands: 'abc' });
    expect(loadState(folder)).toEqual({ v: 3, done: ['5', '7'], commands: 'abc' });
    expect(fs.readdirSync(folder)).toEqual(['state.json']);
  });

  it('keeps the newest 500 ids, by number', () => {
    const done = Array.from({ length: 502 }, (_, i) => String(1000 - i)); // 1000 down to 499
    saveState(folder, { v: 3, done });
    const got = loadState(folder).done;
    expect(got).toHaveLength(500);
    expect([got[0], got.at(-1)]).toEqual(['501', '1000']);
  });

  it('a W36 v2 file becomes a fresh v3, and no W36 file is deleted', () => {
    put('state.json', JSON.stringify({ v: 2, thread: T1, cwd: 'E:\\proj', done: ['1'] }));
    put('config.json', '{}');
    fs.writeFileSync(path.join(home, 'channel-chats.json'), '{}');
    const s = loadState(folder);
    expect(s).toEqual({ v: 3, done: [] });
    Links.load(folder).save();
    saveState(folder, s);
    expect(read('state.json')).toEqual({ v: 3, done: [] });
    expect(fs.readdirSync(folder).sort()).toEqual(['config.json', 'links.json', 'state.json']);
    expect(fs.existsSync(path.join(home, 'channel-chats.json'))).toBe(true);
  });

  it.each([
    ['not JSON', '{'],
    ['no version', JSON.stringify({ done: [] })],
    ['done is not ids', JSON.stringify({ v: 3, done: ['x'] })],
    ['commands is not text', JSON.stringify({ v: 3, done: [], commands: 1 })],
  ])('a damaged file (%s) throws', (_why, text) => {
    put('state.json', text);
    expect(() => loadState(folder)).toThrow('discord/state.json is damaged. Fix or remove it, then restart.');
  });

  it('a failed write throws with the words', () => {
    fs.writeFileSync(folder, 'a file');
    expect(() => saveState(folder, { v: 3, done: [] })).toThrow('discord/state.json could not be written. Check the Reins folder, then restart.');
  });
});

describe('legacyConfig', () => {
  it('is true only when the W36 thread key was set', () => {
    expect(legacyConfig({ bot: 'b', thread: T1 })).toBe(true);
    expect(legacyConfig({ bot: 'b', cwd: 'E:\\proj' })).toBe(false);
    expect(legacyConfig(null)).toBe(false);
  });
});
