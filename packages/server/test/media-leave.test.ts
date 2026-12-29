// W66: a page that leaves while a stored file is being read. The lost error of that read ended the whole server.
// The read here ends only when its signal aborts, as a real one does on a busy disk; with real files the crash came once in many reloads.
import { afterAll, expect, it, vi } from 'vitest';
import http from 'node:http';
import { bootLoop, cleanup } from './http-helpers.js';

let reading = 0;
vi.mock('../src/media.js', async (real) => ({
  ...await real<typeof import('../src/media.js')>(),
  read: (_home: string, _sha: string, signal: AbortSignal) => new Promise((_, no) => {
    reading++;
    signal.addEventListener('abort', () => no(signal.reason as Error), { once: true });
  }),
}));

afterAll(cleanup);

it('a client that leaves in the middle of a read loses no error', { timeout: 60_000 }, async () => {
  const lost: unknown[] = [];
  const note = (e: unknown) => { lost.push(e); };
  process.on('unhandledRejection', note);
  try {
    const { srv } = await bootLoop();
    const headers = { authorization: `Bearer ${srv.token}` };
    const put = await fetch(new URL('/api/media', srv.url), { method: 'POST', headers: { ...headers, 'x-name': 'a.bin' }, body: Buffer.alloc(1000, 1) });
    const { sha } = await put.json() as { sha: string };
    const r = http.get(new URL(`/api/media/${sha}`, srv.url), { headers, agent: false });
    r.on('error', () => {});
    await expect.poll(() => reading).toBe(1);
    r.destroy();
    await new Promise((ok) => setTimeout(ok, 300));
    expect(lost.map(String)).toEqual([]);
  } finally { process.off('unhandledRejection', note); }
});
