// W46 T3: the `files` route mod. The folder is the chat's own; every path goes through confine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOME_WORDS } from '../src/loop/paths.js';
import files from '../src/mods/files/index.js';
import type { RouteFactory, RouteHost, RouteReply } from '../src/mods/types.js';
import { GREEN_PNG } from './media-fixtures.js';

const made: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-files-'))); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const KEY = 'sk-test-0123456789abcdef';
/** A folder, a home (inside the folder when `homeInside`), and the route handler the mod registers. */
function setup(homeInside = false) {
  const cwd = tmp();
  const home = homeInside ? path.join(cwd, '.reins-home') : tmp();
  fs.mkdirSync(home, { recursive: true });
  let factory: RouteFactory | undefined;
  files({ registerRoute: (n: string, f: RouteFactory) => { expect(n).toBe('files'); factory = f; return () => {}; } } as never);
  const host: RouteHost = {
    dir: home,
    chat: (id) => (id === 'c1' ? { cwd, title: 't' } : undefined),
    findText: () => [],
    redact: (s) => s.split(KEY).join('[hidden]'),
    has: (s) => s.includes(KEY),
  };
  const h = factory!(host);
  last = h;
  const get = async (sub: string, q: Record<string, string>): Promise<RouteReply> => h({ method: 'GET', sub, query: new URLSearchParams(q), body: {} });
  const list = (dir: string, extra: Record<string, string> = {}) => get('list', { session: 'c1', dir, ...extra });
  const read = (p: string) => get('read', { session: 'c1', path: p });
  return { cwd, home, list, read };
}
const w = (...p: string[]) => path.join(...p);
const put = (p: string, s: string | Buffer = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const names = (r: RouteReply) => (r.body as { entries: Array<{ name: string }> }).entries.map((e) => e.name);

describe('list', () => {
  it('puts folders first, then A to Z with numbers in order', async () => {
    const s = setup();
    put(w(s.cwd, 'b.txt')); put(w(s.cwd, 'a10.txt')); put(w(s.cwd, 'a2.txt')); put(w(s.cwd, 'zdir', 'f.txt'));
    const r = await s.list('');
    expect(r.status).toBe(200);
    expect(names(r)).toEqual(['zdir', 'a2.txt', 'a10.txt', 'b.txt']);
    expect((r.body as any).entries[0]).toMatchObject({ name: 'zdir', type: 'dir' });
  });
  it('gives 500 of 600 files and more: 100', async () => {
    const s = setup();
    for (let i = 0; i < 600; i++) put(w(s.cwd, `f${String(i).padStart(3, '0')}.txt`), '');
    const r = await s.list('');
    expect((r.body as any).entries).toHaveLength(500);
    expect((r.body as any).more).toBe(100);
  });
  it('dir=src lists src only', async () => {
    const s = setup();
    put(w(s.cwd, 'top.txt')); put(w(s.cwd, 'src', 'in.ts'));
    expect(names(await s.list('src'))).toEqual(['in.ts']);
  });
  it('an unknown chat is 404 "No such chat."', async () => {
    const s = setup();
    const r = await (factoryOf())({ method: 'GET', sub: 'list', query: new URLSearchParams({ session: 'nope', dir: '' }), body: {} });
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'No such chat.' });
    void s;
  });
  it('ignores cwd= in the query', async () => {
    const s = setup(); const other = tmp();
    put(w(s.cwd, 'mine.txt')); put(w(other, 'theirs.txt'));
    expect(names(await s.list('', { cwd: other }))).toEqual(['mine.txt']);
  });
  it('marks secret names', async () => {
    const s = setup();
    for (const n of ['.env', '.env.local', 'id_rsa', 'server.key', '.env.example', 'id_rsa.pub', 'plain.txt']) put(w(s.cwd, n));
    const e = ((await s.list('')).body as any).entries as Array<{ name: string; secret?: true }>;
    expect(e.filter((x) => x.secret).map((x) => x.name).sort()).toEqual(['.env', '.env.local', 'id_rsa', 'server.key']);
  });
  it('shows a junction to an outside folder as link and refuses to list through it', async () => {
    const s = setup(); const out = tmp(); put(w(out, 'o.txt'));
    fs.symlinkSync(out, w(s.cwd, 'jn'), 'junction');
    const root = (await s.list('')).body as any;
    expect(root.entries.find((x: any) => x.name === 'jn').type).toBe('link');
    const r = await s.list('jn');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "This is outside the chat's folder." });
  });
  it('leaves the closed files of the Reins home out of the list', async () => {
    const s = setup(true);
    put(w(s.home, 'a.txt')); put(w(s.home, 'secrets.json'), KEY); put(w(s.home, 'logins', 'x.json'), KEY);
    expect(names(await s.list('.reins-home'))).toEqual(['a.txt']);
  });
  it('refuses a path outside, UNC and drive-relative', async () => {
    const s = setup();
    for (const d of ['..', '\\\\host\\share\\x', 'C:foo', path.dirname(s.cwd)]) expect((await s.list(d)).status).toBe(400);
  });
});

describe('read', () => {
  it('reads text, and hides a saved key', async () => {
    const s = setup();
    put(w(s.cwd, 'a.txt'), 'hello'); put(w(s.cwd, 'k.txt'), `token ${KEY}`);
    expect((await s.read('a.txt')).body).toEqual({ text: 'hello' });
    expect(((await s.read('k.txt')).body as any).text).toBe('token [hidden]');
  });
  it('3 MB gives over, a NUL gives binary, a missing file gives gone', async () => {
    const s = setup();
    put(w(s.cwd, 'big.txt'), Buffer.alloc(3 * 1024 * 1024, 97)); put(w(s.cwd, 'b.bin'), Buffer.from([65, 0, 66]));
    expect(((await s.read('big.txt')).body as any).over).toBe(true);
    expect((await s.read('b.bin')).body).toEqual({ binary: true });
    expect((await s.read('nope.txt')).body).toEqual({ gone: true });
  });
  it('refuses outside paths, UNC and drive-relative with no file opened', async () => {
    const s = setup(); const out = tmp(); put(w(out, 'outside.txt'), 'no');
    for (const p of ['../' + path.basename(out) + '/outside.txt', w(out, 'outside.txt'), '\\\\host\\share\\x', 'C:foo']) {
      const r = await s.read(p);
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).not.toContain('"text"');
    }
  });
  it('refuses a read through a junction, and a file symlink to an outside file', async (ctx) => {
    const s = setup(); const out = tmp(); put(w(out, 'o.txt'), 'no');
    fs.symlinkSync(out, w(s.cwd, 'jn'), 'junction');
    expect((await s.read('jn/o.txt')).status).toBe(400);
    try { fs.symlinkSync(w(out, 'o.txt'), w(s.cwd, 'fl.txt'), 'file'); } catch { ctx.skip(); } // the OS refused to make a file link
    expect((await s.read('fl.txt')).status).toBe(400);
  });
  it('reads a link that stays inside the folder', async (ctx) => {
    const s = setup(); put(w(s.cwd, 'real.txt'), 'in');
    try { fs.symlinkSync(w(s.cwd, 'real.txt'), w(s.cwd, 'ln.txt'), 'file'); } catch { ctx.skip(); }
    expect((await s.read('ln.txt')).body).toEqual({ text: 'in' });
  });
  it('the home: a file in it, and a hard link to it, give HOME_WORDS', async () => {
    const s = setup(true);
    put(w(s.home, 'secrets.json'), KEY);
    const r = await s.read('.reins-home/secrets.json');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: HOME_WORDS });
    const out = tmp(); const sepHome = setup(false);
    put(w(sepHome.home, 'secrets.json'), KEY);
    fs.linkSync(w(sepHome.home, 'secrets.json'), w(sepHome.cwd, 'notes.dat'));
    const h = await sepHome.read('notes.dat');
    expect(h.status).toBe(400);
    expect(h.body).toEqual({ error: HOME_WORDS });
    void out;
  });
  it('secret names give 400, with or without case; example and .pub read', async () => {
    const s = setup();
    for (const n of ['.env', '.env.local', 'id_rsa', 'server.key', '.git-credentials', '.pypirc', '.npmrc']) put(w(s.cwd, n), 'k');
    for (const n of ['.env', '.env.local', 'id_rsa', 'server.key', '.git-credentials', '.pypirc', '.npmrc']) {
      const r = await s.read(n);
      expect(r.status, n).toBe(400);
      expect(r.body).toEqual({ error: 'Reins does not open files that may hold keys.' });
    }
    if (process.platform === 'win32') expect((await s.read('.ENV')).status).toBe(400);
    put(w(s.cwd, '.env.example'), 'A=1'); put(w(s.cwd, 'id_rsa.pub'), 'pub');
    expect((await s.read('.env.example')).body).toEqual({ text: 'A=1' });
    expect((await s.read('id_rsa.pub')).body).toEqual({ text: 'pub' });
  });
  it('a link notes.txt to .env gives 400', async (ctx) => {
    const s = setup(); put(w(s.cwd, '.env'), 'SECRET=1');
    try { fs.symlinkSync(w(s.cwd, '.env'), w(s.cwd, 'notes.txt'), 'file'); } catch { ctx.skip(); }
    const r = await s.read('notes.txt');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'Reins does not open files that may hold keys.' });
  });
  it('ignores cwd= in the query', async () => {
    const s = setup(); const other = tmp();
    put(w(s.cwd, 'a.txt'), 'mine'); put(w(other, 'a.txt'), 'theirs');
    const f = factoryOf();
    const r = await f({ method: 'GET', sub: 'read', query: new URLSearchParams({ session: 'c1', path: 'a.txt', cwd: other }), body: {} });
    expect(r.body).toEqual({ text: 'mine' });
  });
});

describe('media', () => {
  const media = (p: string) => factoryOf()({ method: 'GET', sub: 'media', query: new URLSearchParams({ session: 'c1', path: p }), body: {} });
  it('stores a picture of the folder, by relative, absolute and file: path', async () => {
    const s = setup();
    put(w(s.cwd, 'a', 'look.png'), GREEN_PNG());
    const abs = w(s.cwd, 'a', 'look.png');
    for (const p of ['a/look.png', abs, `file:///${abs.replace(/\\/g, '/').replace(/^\//, '')}`]) {
      const r = await media(p);
      expect(r.body, p).toMatchObject({ kind: 'image', mime: 'image/png', name: 'look.png' });
      expect(fs.readFileSync(w(s.home, 'media', (r.body as { sha: string }).sha)).equals(GREEN_PNG())).toBe(true);
    }
  });
  it('refuses a path outside, a closed folder of the home, a missing file, and text or keys under a picture name; nothing is stored', async () => {
    const s = setup(true); const out = tmp();
    put(w(out, 'o.png'), GREEN_PNG()); put(w(s.home, 'browser', 'h.png'), GREEN_PNG()); put(w(s.cwd, 'fake.png'), `KEY=${KEY}`); put(w(s.cwd, '.env'), 'A=1');
    for (const p of [w(out, 'o.png'), '../x.png', '.reins-home/browser/h.png', 'gone.png', 'fake.png', '.env', '']) expect((await media(p)).status, p).toBe(400);
    expect(fs.existsSync(w(s.home, 'media'))).toBe(false);
  });
});

/** The handler of the last `setup()`. */
let last: ((r: any) => Promise<RouteReply> | RouteReply) | undefined;
function factoryOf() { return last!; }
