import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chooseShell } from '../../loop/shell.js';
import { spawnHeld, stopHeld } from '../../proc.js';

export type HelperReply = Record<string, unknown>;
export interface Helper {
  call(op: string, args?: Record<string, unknown>, signal?: AbortSignal): Promise<HelperReply>;
  stop(): void;
}

const SCRIPT = fileURLToPath(new URL('./helper.ps1', import.meta.url));
const CALL_GUARD_MS = 60_000; // a hung helper (a frozen app) must not hang the chat; it is ended and the next call starts a new one
class Died extends Error {}

/**
 * The one helper process of a server: Windows PowerShell running helper.ps1 under the holder (a hard kill of the server ends it too), started on the
 * first call. A call that finds it dead starts a new one once; a helper that dies again answers with its stderr tail.
 */
export function createHelper(o: { env: () => NodeJS.ProcessEnv; cwd?: string; script?: string }): Helper {
  let live: { send: (line: string) => void; end: () => void } | undefined;
  const pending = new Map<number, { ok: (r: HelperReply) => void; fail: (e: Error) => void }>();
  let nextId = 1;

  function start() {
    const sh = chooseShell(process.platform, fs.existsSync, process.env.SystemRoot ?? 'C:\\Windows');
    if (process.platform !== 'win32' || !sh) throw new Error('The computer tool works on Windows for now.');
    const script = o.script ?? SCRIPT;
    const h = spawnHeld(
      { file: sh.file, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script] },
      { cwd: o.cwd ?? path.dirname(script), env: o.env() },
    );
    let err = '';
    let buf = '';
    let gone = false;
    const me: { send: (line: string) => unknown; end: () => void } = { send: (line: string) => h.child.stdin.write(line + '\n'), end: () => h.child.stdin.end() };
    h.child.stdin.on('error', () => {});
    h.child.stderr.setEncoding('utf8');
    h.child.stderr.on('data', (d: string) => (err = (err + d).slice(-2000)));
    h.child.stdout.setEncoding('utf8');
    h.child.stdout.on('data', (d: string) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        let r: HelperReply;
        try {
          r = JSON.parse(line) as HelperReply;
        } catch {
          continue; // not ours
        }
        const p = pending.get(r.id as number);
        if (!p) continue;
        pending.delete(r.id as number);
        if (typeof r.error === 'string') p.fail(new Error(r.error));
        else p.ok(r);
      }
    });
    const cancel = { fn: () => {} };
    h.child.on('close', (code) => {
      cancel.fn();
      if (live === me) live = undefined;
      if (gone) return;
      gone = true;
      const why = new Died(`The computer helper stopped (exit ${code}).${err.trim() ? ' ' + err.trim() : ''}`);
      for (const p of [...pending.values()]) p.fail(why);
      pending.clear();
    });
    h.child.on('error', () => {});
    me.end = () => {
      h.child.stdin.end();
      cancel.fn = stopHeld(h, o.env);
    };
    return me;
  }

  function once(op: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<HelperReply> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('Interrupted.'));
      let me;
      try {
        me = live ??= start();
      } catch (e) {
        return reject(e);
      }
      const id = nextId++;
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        pending.delete(id);
      };
      const onAbort = () => {
        done();
        reject(new Error('Interrupted.'));
      };
      pending.set(id, {
        ok: (r) => (done(), resolve(r)),
        fail: (e) => (done(), reject(e)),
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => {
        done();
        if (live === me) {
          live = undefined;
          me.end();
        }
        reject(new Error(`The computer helper did not answer in ${CALL_GUARD_MS / 1000} s and was stopped.`));
      }, CALL_GUARD_MS);
      me.send(JSON.stringify({ id, op, args }));
    });
  }

  return {
    async call(op, args = {}, signal) {
      try {
        return await once(op, args, signal);
      } catch (e) {
        if (!(e instanceof Died)) throw e;
        return once(op, args, signal); // restart once
      }
    },
    stop() {
      const me = live;
      live = undefined;
      me?.end();
    },
  };
}
