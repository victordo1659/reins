/** The most all the tasks of a plain run may spend together, in dollars. */

/** The raw request body of a plain run; the server's checkSpec fills in `slug` and `copy`. */
export interface PlainSpec {
  title: string; capUsd?: number; approve?: 'fence'; install?: string; gate?: string;
  tasks: Array<{ name: string; prompt: string; files: [] }>;
}

export function specFromLines(text: string, o: { check?: string; install?: string; capUsd?: number; fence: boolean }): PlainSpec {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return {
    title: `${lines.length} tasks at once`,
    // `files: []` turns on wave mode, the only mode that keeps a task's changes out until its check passes
    tasks: lines.map((line, i) => ({ name: `${i + 1}. ${line}`.slice(0, 60), prompt: line, files: [] as [] })),
    ...(o.fence ? { approve: 'fence' as const } : {}),
    ...(o.check !== undefined ? { gate: o.check } : {}),
    ...(o.install !== undefined ? { install: o.install } : {}),
    ...(o.capUsd !== undefined ? { capUsd: o.capUsd } : {}),   // no cap unless the user set one
  };
}

/** The words of a plain run, shared by the app form and `reins parallel`. */
export const NOT_REPO = 'Running tasks at once needs this folder to be a git project. Reins can\'t do that yet; ask the AI in a chat to "set up git and save everything".';
export const DIRTY = 'This project has changes that are not saved in git yet. Each task starts from the last save, so these would be left out.';
export const COPY = 'Each task gets its own copy of the project.';
