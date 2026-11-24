// The server the browser tests boot (browser-loop.ts), checked without a browser: the real loop on the fake Messages server, the shipped Claude
// provider with and without a key, and replies tagged with `on`.
import { afterEach, describe, expect, it } from 'vitest';
import { browserLoop } from './browser-loop.js';
import { until } from './helpers.js';
import { cleanup, request } from './http-helpers.js';

afterEach(cleanup);

const NO_LOGIN = 'Not logged in to Claude. Log in: Settings > Providers, or reins login.';

async function send(w: Awaited<ReturnType<typeof browserLoop>>, text: string) {
  const made = await request(w.srv, 'POST', '/api/sessions', { body: { cwd: w.cwd } });
  const id = made.json.id as string;
  await request(w.srv, 'POST', `/api/sessions/${id}/message`, { body: { text } });
  await until(() => w.store.readLog(id).some((r) => r.type === 'turn_ended' || r.type === 'turn_failed'));
  return w.store.readLog(id);
}

describe('browserLoop', () => {
  it('the test provider answers through the real loop, each reply to the phase it is tagged for', async () => {
    const w = await browserLoop([{ on: 'second', text: 'TWO' }, { on: 'first', text: 'ONE' }]);
    try {
      const rows = await send(w, 'first');
      expect(rows.filter((r) => r.type === 'engine').map((r) => r.data)).toContainEqual(expect.objectContaining({ type: 'text', text: 'ONE' }));
      expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toHaveLength(1);
    } finally { await w.close(); }
  });

  it('the shipped Claude provider with a key is sent to the fake, on its own models', async () => {
    const w = await browserLoop([{ text: 'ONE' }], { claudeSub: 'key' });
    try {
      const rows = await send(w, 'hello');
      expect(rows.some((r) => r.type === 'turn_failed')).toBe(false);
      const sent = w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'));
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body.model).toBe('claude-sonnet-5-5');
    } finally { await w.close(); }
  });

  it('the shipped Claude provider with no key and no login says to log in, and sends nothing', async () => {
    const w = await browserLoop([{ text: 'must not be asked' }], { claudeSub: 'none' });
    try {
      const rows = await send(w, 'hello');
      expect(rows.find((r) => r.type === 'turn_failed')?.data).toEqual({ error: NO_LOGIN, login: 'claude-sub' });
      expect(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))).toEqual([]);
    } finally { await w.close(); }
  });
});
