import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

/** `boot` is when the machine started (ms). A lock from another boot is stale even if its pid is alive again (a reused pid after a reboot). None = an older lock: judged by pid alone. */
export interface LockInfo { pid: number; port: number; token: string; boot?: number }

/** ponytail: the start time as `now - uptime`; it drifts by seconds, so 10 minutes apart counts as another boot. A real reboot is hours apart. */
export const bootTime = (): number => Date.now() - os.uptime() * 1000;
const BOOT_SLACK_MS = 10 * 60 * 1000;

function live(held: LockInfo, alive: (pid: number) => boolean): boolean {
  if (typeof held.boot === 'number' && Math.abs(held.boot - bootTime()) > BOOT_SLACK_MS) return false;
  return alive(held.pid);
}

/** True when `file` holds a lock whose owner is gone: the last server did not shut down cleanly. Read it BEFORE `takeLock`, which replaces the stale lock. */
export function staleLock(file: string, alive: (pid: number) => boolean = pidAlive): boolean {
  try {
    return !live(JSON.parse(fs.readFileSync(file, 'utf8')) as LockInfo, alive);
  } catch {
    return false; // no file, or one we cannot read
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

/**
 * The one running `reins serve` (plan 15d 3b.3): the file holds its pid, port and token. A dead pid's lock is replaced.
 * The file is written whole under a temp name and then hard-linked into place, so a second instance never reads a
 * half-written lock and `linkSync` fails with EEXIST for exactly one of two racing instances.
 * ponytail: two instances taking over the SAME stale lock in the same microseconds can still both win, and a dead
 * server's pid reused by another process keeps the lock until it is deleted by hand. An OS file lock closes both.
 */
export function takeLock(file: string, info: LockInfo, alive: (pid: number) => boolean = pidAlive): { ok: true } | { ok: false; running: LockInfo } {
  const tmp = `${file}.${info.pid}.${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, JSON.stringify(info), { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.linkSync(tmp, file);
        return { ok: true };
      } catch (e: any) {
        if (e?.code !== 'EEXIST') throw e;
      }
      let raw: string;
      try {
        raw = fs.readFileSync(file, 'utf8');
      } catch {
        continue; // released between the link and the read
      }
      let held: LockInfo | undefined;
      try {
        held = JSON.parse(raw);
      } catch {
        held = undefined; // never a half-written lock (see above), so a corrupt file is stale
      }
      if (held && live(held, alive)) return { ok: false, running: held };
      try {
        if (fs.readFileSync(file, 'utf8') === raw) fs.rmSync(file, { force: true }); // only the lock we judged stale
      } catch {
        // released meanwhile: the next attempt takes it
      }
    }
    throw new Error(`cannot take ${file}`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** The live instance holding `file`, if any. Read-only, so a second `reins serve` can refuse before it binds its port. */
export function runningLock(file: string, alive: (pid: number) => boolean = pidAlive): LockInfo | undefined {
  try {
    const held = JSON.parse(fs.readFileSync(file, 'utf8')) as LockInfo;
    return live(held, alive) ? held : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the server that wrote this lock answers. Its pid alone does not say so: it may be another program's by now. */
export async function answers(held: LockInfo, ms = 3000): Promise<boolean> {
  try {
    return (await fetch(`http://127.0.0.1:${held.port}/api/state`, { headers: { authorization: `Bearer ${held.token}` }, signal: AbortSignal.timeout(ms) })).ok;
  } catch {
    return false;
  }
}

/**
 * A corrected clock moves `bootTime`, so a running server's lock looks like one from another boot, and a second server would
 * start on the same data. A lock that only its boot time makes stale is asked: when its server answers, the time is put right.
 */
export async function healLock(file: string, alive: (pid: number) => boolean = pidAlive): Promise<void> {
  let raw: string;
  let held: LockInfo;
  try {
    raw = fs.readFileSync(file, 'utf8');
    held = JSON.parse(raw) as LockInfo;
  } catch {
    return; // no lock, or a corrupt one, which takeLock replaces
  }
  if (typeof held?.pid !== 'number' || live(held, alive) || !alive(held.pid) || !(await answers(held))) return;
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ ...held, boot: bootTime() }), { mode: 0o600 });
    if (fs.readFileSync(file, 'utf8') === raw) fs.renameSync(tmp, file); // still the lock we asked about
  } catch {
    // released meanwhile
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function releaseLock(file: string, pid: number): void {
  try {
    if ((JSON.parse(fs.readFileSync(file, 'utf8')) as LockInfo).pid === pid) fs.rmSync(file, { force: true });
  } catch {
    // no lock, or not ours to remove
  }
}
