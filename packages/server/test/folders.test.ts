import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listFolders } from '../src/folders.js';
import { PROBE, cleanup, request, tmpDir } from './http-helpers.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';

afterEach(cleanup);

describe('listFolders', () => {
  const root = () => {
    const r = tmpDir();
    for (const n of ['coding', 'code-old', 'other', '.hidden']) fs.mkdirSync(path.join(r, n));
    fs.writeFileSync(path.join(r, 'cod.txt'), 'x');
    return r;
  };

  it('a half typed name gives the folders that start with it, and never a file', async () => {
    const r = root();
    expect(await listFolders(path.join(r, 'cod'))).toEqual([path.join(r, 'code-old'), path.join(r, 'coding')]);
  });

  it('a path that ends with a slash gives every folder inside, without hidden ones', async () => {
    const r = root();
    expect(await listFolders(r + path.sep)).toEqual(['code-old', 'coding', 'other'].map((n) => path.join(r, n)));
  });

  it('a path that is not a folder says so', async () => {
    const r = root();
    await expect(listFolders(path.join(r, 'cod.txt') + path.sep)).rejects.toThrow('That is not a folder.');
    await expect(listFolders(path.join(r, 'nope', 'x'))).rejects.toThrow('That is not a folder.');
    await expect(listFolders('relative')).rejects.toThrow('That is not a folder.');
  });

  it('a big folder is awaited: the event loop keeps turning during it', async () => {
    const r = tmpDir();
    for (let i = 0; i < 3000; i++) fs.mkdirSync(path.join(r, `d${i}`));
    let worst = 0, last = Date.now();
    const tick = setInterval(() => { const n = Date.now(); worst = Math.max(worst, n - last); last = n; }, 5);
    const got = await listFolders(r + path.sep);
    clearInterval(tick);
    expect(got.length).toBeGreaterThan(0);
    expect(worst).toBeLessThan(100);
  });

  it('GET /api/folders answers with the list, and 400 with the words', async () => {
    const r = root();
    const srv = await startServer({ store: openStore(':memory:'), dir: tmpDir(), probe: async () => PROBE, makeEngine: () => { throw new Error('unused'); } });
    const ok = await request(srv, 'GET', `/api/folders?path=${encodeURIComponent(path.join(r, 'oth'))}`);
    expect(ok.json).toEqual({ folders: [path.join(r, 'other')] });
    const bad = await request(srv, 'GET', `/api/folders?path=${encodeURIComponent('relative')}`);
    expect(bad.status).toBe(400);
    expect(bad.json).toEqual({ error: 'That is not a folder.' });
    expect((await request(srv, 'GET', '/api/folders?path=x', { auth: false })).status).toBe(401);
  });
});