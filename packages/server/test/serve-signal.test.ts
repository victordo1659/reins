// W48 final review B2 and non-blocking 9: the signals that park `reins serve`, and what it says while it parks.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { signalStop } from '../src/cli/serve.js';

const settled = async (p: Promise<void>) => Promise.race([p.then(() => 'stopped'), new Promise((r) => setTimeout(() => r('waiting'), 50))]);

describe('signalStop', () => {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    it(`${sig} stops the server (it parks first)`, async () => {
      const proc = new EventEmitter();
      const said: string[] = [];
      const stop = signalStop(proc, (s) => said.push(s));
      expect(await settled(stop)).toBe('waiting');
      proc.emit(sig);
      expect(await settled(stop)).toBe('stopped');
      expect(said).toEqual(['Parking. Press Ctrl-C again to stop now.']);
    });
  }

  it('takes each signal once, so a second Ctrl-C is the default (stop now)', () => {
    const proc = new EventEmitter();
    void signalStop(proc, () => {});
    proc.emit('SIGINT');
    expect(proc.listenerCount('SIGINT')).toBe(0);
  });
});
