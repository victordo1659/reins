import path from 'node:path';

const MAX_GLOB = 400;

/** `\` reads as `/`, a leading `./` is dropped. */
const norm = (g: string) => g.replace(/\\/g, '/').replace(/^\.\//, '');

/** Why a glob is refused, or undefined when it is fine. */
export function globWords(g: string): string | undefined {
  if (!g) return 'A files entry is empty.';
  if (g.length > MAX_GLOB) return `A files entry is over ${MAX_GLOB} characters.`;
  const n = norm(g);
  const segs = n.split('/');
  if (/[\0:]/.test(g) || path.isAbsolute(g) || path.win32.isAbsolute(g) || n.startsWith('/') || segs.some((s) => /^[. ]+$/.test(s))) {
    return `"${g}" must be a path inside the repo.`;
  }
  if (/[[\]{}()!,]/.test(g)) return `"${g}" uses a character that is not allowed: [ ] { } ( ) ! ,`;
  if (segs.some((s) => s.includes('**') && s !== '**')) return `"${g}" uses ** inside a name. Use ** as a whole folder part.`;
  return undefined;
}

const wild = /[*?]/;

function segOverlap(x: string, y: string): boolean {
  if (!wild.test(x) && !wild.test(y)) return x === y;
  const lead = (s: string) => (wild.test(s) ? s.slice(0, s.search(wild)) : s);
  const tail = (s: string) => (wild.test(s) ? s.slice(s.search(/[*?][^*?]*$/) + 1) : s);
  const [lx, ly, tx, ty] = [lead(x), lead(y), tail(x), tail(y)];
  return (lx.startsWith(ly) || ly.startsWith(lx)) && (tx.endsWith(ty) || ty.endsWith(tx));
}

/** Could one file match both globs? */
export function globsOverlap(a: string, b: string): boolean {
  const p = norm(a).toLowerCase().split('/');
  const q = norm(b).toLowerCase().split('/');
  // ponytail: conservative, it can say yes when no real file matches both (`*a*` with `*b*`), never no when one does. A false yes only makes a task wait. Case-blind on every OS for the same reason. A folder name is not a glob of its contents: `src/app` overlaps only itself, so write `src/app/**`. No memo: exponential in `**` count, fine for hand-written lists; memo on (i, j) if specs are ever generated.
  const f = (i: number, j: number): boolean => {
    const ea = i >= p.length;
    const eb = j >= q.length;
    if (ea && eb) return true;
    if (!ea && p[i] === '**') return f(i + 1, j) || (!eb && f(i, j + 1));
    if (!eb && q[j] === '**') return f(i, j + 1) || (!ea && f(i + 1, j));
    if (ea || eb) return false;
    return segOverlap(p[i], q[j]) && f(i + 1, j + 1);
  };
  return f(0, 0);
}

export const filesOverlap = (a: string[], b: string[]): boolean => a.some((x) => b.some((y) => globsOverlap(x, y)));
