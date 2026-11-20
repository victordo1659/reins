import type { CheckResult, PointFile } from './safety-types.js';

const TITLE_MAX = 80;
const TASK_MAX = 300;
const FILES_MAX = 30;

const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

const fileLine = (f: PointFile, red: (s: string) => string): string => {
  const path = red(f.path);
  if (f.was === 'added') return `${path} new`;
  if (f.was === 'removed') return `${path} deleted`;
  return f.add === null || f.del === null ? `${path} changed` : `${path} +${f.add} -${f.del}`;
};

const checkLine = (c: CheckResult, red: (s: string) => string): string => {
  if (c.skipped) return `Check: ${red(c.skipped)}`;
  const cmd = red(c.command);
  return c.passed ? `Check: ${cmd} passed in ${Math.round(c.ms / 1000)} s` : `Check: ${cmd} failed (exit ${c.exitCode})`;
};

/** 5.3; `red` runs before every cut. */
export function jobNote(o: { task: string; files: PointFile[]; check?: CheckResult; red: (s: string) => string }): { title: string; text: string; paths: string[] } {
  const task = o.red(o.task).trim();
  const first = task.split(/\r?\n/)[0] ?? '';
  const files = o.files.slice(0, FILES_MAX);
  const lines = [
    `Task: ${cut(task.replace(/\s+/g, ' '), TASK_MAX)}`,
    ...(files.length ? [`Changed: ${files.map((f) => fileLine(f, o.red)).join(', ')}`] : []),
    ...(o.check ? [checkLine(o.check, o.red)] : []),
  ];
  return { title: `Job finished: ${cut(first, TITLE_MAX)}`, text: lines.join('\n'), paths: files.map((f) => o.red(f.path)) };
}
