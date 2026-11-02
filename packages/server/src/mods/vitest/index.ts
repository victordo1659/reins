// The bundled vitest runner: reads a failed run so the lane can run each failed file alone. When it cannot tell for sure, it says [] and the whole check is retried.
import type { ModApi, Runner } from '../types.js';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
// The project shows as |name| on a terminal and as a bare word when piped (seen on vitest 3.2.7 through runCommand).
const FAIL = /^\s*FAIL\s+(?:\|(?<pipe>[^|]+)\|\s+|(?<word>[\w-]+)\s+(?=\S))?(?<file>\S+)(?:\s+>\s+(?<test>.*?))?\s*$/;
const FAILED = /^\s*FAILED\s+(\S+)\s*$/;

const linesOf = (output: string) => output.replace(ANSI, '').split(/\r?\n/);

function failed(output: string): string[] {
  const lines = linesOf(output);
  if (lines.some((l) => /^\s*CRASHED\b/.test(l) || l.includes('are not run') || /^\s*Errors\s+\d+ error/.test(l))) return [];
  const pairs = new Set<string>();
  const files: string[] = [];
  const named: string[] = [];
  for (const l of lines) {
    const f = FAIL.exec(l);
    if (f) { const file = f.groups!.file!; pairs.add(`${f.groups!.pipe ?? f.groups!.word ?? ''}|${file}`); if (!files.includes(file)) files.push(file); continue; }
    const g = FAILED.exec(l);
    if (g) { if (!named.includes(g[1]!)) named.push(g[1]!); continue; }
    if (/^\s*FAIL/.test(l)) return [];
  }
  if (named.length) {
    const n = /(\d+) failed, (\d+) crashed/.exec(lines.join('\n'));
    return n && Number(n[2]) === 0 && Number(n[1]) === named.length ? named : [];
  }
  let sum = 0;
  for (const m of lines.join('\n').matchAll(/Test Files\s+(\d+) failed/g)) sum += Number(m[1]);
  return pairs.size && sum === pairs.size ? files : [];
}

const runner: Runner = {
  failed,
  one: (file) => `node node_modules/vitest/vitest.mjs run --no-passWithNoTests ${file}`,
  jobs: (files) => files.map((file) => (/\.browser\./.test(file) ? { file, group: 'heavy' } : { file })),
  tests(output, file) {
    const names: string[] = [];
    for (const l of linesOf(output)) {
      const f = FAIL.exec(l);
      if (f && f.groups!.file === file && f.groups!.test) names.push(f.groups!.test);
    }
    return names;
  },
  suggests: { heavy: 1 },
};

export default function activate(api: Pick<ModApi, 'registerRunner'>): void {
  api.registerRunner(runner);
}
