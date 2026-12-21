import fs from 'node:fs';
import path from 'node:path';

export interface Last { port: number; token: string }

/** The address of the last start (`<dir>/serve.last`), so the next start can be the same. A missing or broken file is none. */
export function readLast(dir: string): Last | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'serve.last'), 'utf8')) as Partial<Last>;
    const ok = Number.isInteger(v.port) && v.port! > 0 && v.port! <= 65535 && typeof v.token === 'string' && /^[0-9a-f]{64}$/.test(v.token);
    return ok ? { port: v.port!, token: v.token! } : undefined;
  } catch {
    return undefined;
  }
}

/** Written whole under a temp name and renamed in, mode 0o600 like serve.lock (the token is in it). */
export function saveLast(dir: string, last: Last): void {
  const file = path.join(dir, 'serve.last');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(last), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
