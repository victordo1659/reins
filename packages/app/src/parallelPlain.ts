/** The most all the tasks of a plain run may spend together, in dollars. */
export const PLAIN_CAP_USD = 5;

/** The raw request body of a plain run; the server's checkSpec fills in `slug` and `copy`. */
export interface PlainSpec {
  title: string; capUsd: number; approve?: 'fence'; install?: string; gate?: string;
  tasks: Array<{ name: string; prompt: string; files: [] }>;
}

export function specFromLines(text: string, o: { check?: string; install?: string; capUsd: number; fence: boolean }): PlainSpec {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return {
    title: `${lines.length} tasks at once`,
    // `files: []` turns on wave mode, the only mode that keeps a task's changes out until its check passes
    tasks: lines.map((line, i) => ({ name: `${i + 1}. ${line}`.slice(0, 60), prompt: line, files: [] as [] })),
    ...(o.fence ? { approve: 'fence' as const } : {}),
    ...(o.check !== undefined ? { gate: o.check } : {}),
    ...(o.install !== undefined ? { install: o.install } : {}),
    capUsd: o.capUsd,
  };
}
