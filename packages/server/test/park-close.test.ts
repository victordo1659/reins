// W48 T4: a server close ends a park's waits, so nothing reads the chats (and the closed store) after it.
import { describe, it, expect, afterEach } from 'vitest';
import { createPark, type ParkHost } from '../src/mods/park/park.js';
import type { LogRow } from '../src/store.js';
import { tmpDir, cleanup } from './http-helpers.js';

afterEach(cleanup);

const ok = { ok: true };
/** A chat whose shell call never ends: a manual park waits on it. */
const rows: LogRow[] = [
  { sessionId: 's', seq: 1, ts: 1, type: 'status', data: { status: 'running' } },
  { sessionId: 's', seq: 2, ts: 2, type: 'engine', data: { type: 'tool_call', id: 'c1', tool: 'Bash', input: { command: 'sleep 99' } } },
] as LogRow[];

function hostOf(): ParkHost & { closed: boolean } {
  const h = {
    closed: false, dir: tmpDir(), now: () => 1000, pollMs: 5,
    sessions: () => { if (h.closed) throw new Error('statement has been finalized'); return [{ id: 's', title: 't', cwd: '/', status: 'running', asks: [] }]; },
    rows: () => { if (h.closed) throw new Error('statement has been finalized'); return rows; },
    row: () => {}, stopCard: () => {}, stopBackground: () => {}, scheduled: () => false, parallelOf: () => undefined, parallelChats: () => [],
    scheduler: { stop: () => {}, start: () => {} }, message: () => ok, resumeRun: () => ok, resumeParallel: () => ok,
    autoOff: () => {}, autoBack: () => {}, missed: () => [], redact: (s: string) => s, changed: () => {}, settled: () => {},
  };
  return h;
}

describe('park close', () => {
  it('close() ends a manual park that waits on a call in flight, and no read follows', async () => {
    const host = hostOf();
    const park = createPark(host);
    const { done } = park.park({ auto: false });
    await new Promise((r) => setTimeout(r, 30));
    park.close();
    host.closed = true;   // the store is gone: a read now throws, which would be an unhandled rejection
    await expect(Promise.race([done.then(() => 'done'), new Promise((r) => setTimeout(() => r('still waiting'), 500))])).resolves.toBe('done');
  });
});
