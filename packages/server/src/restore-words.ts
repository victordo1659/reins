// The words of a restore preview, one source for the app and the terminal. Pure: no I/O.
import type { PointFile, RestorePreview } from './safety-types.js';

const two = (n: number) => String(n).padStart(2, '0');
/** A clock time as `14:01`, local. */
const clock = (ms: number): string => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** What Restore does to one file. The list runs from the target to now, so `added` is a file the job made. */
export function fileWords(f: PointFile, p: Pick<RestorePreview, 'at' | 'kept' | 'noCopy'>): string {
  const t = clock(p.at);
  if (p.noCopy?.includes(f.path)) return f.was === 'removed' ? 'cannot come back (it was too large to copy)' : 'stays as it is now (too large to copy, or it could not be read)';
  if (f.was !== 'added' && p.kept.includes(f.path)) return 'stays as it is now (Reins has no copy of what is there)';
  if (p.kept.includes(f.path)) return `stays (it was there before ${t}; git ignored it then)`;
  if (f.was === 'added') return `is removed (made after ${t})`;
  if (f.was === 'removed') return 'comes back (deleted since then)';
  return f.add === null ? 'goes back' : `goes back (+${f.add} -${f.del})`;
}
