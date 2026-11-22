/** The most all the tasks of a plain run may spend together, in dollars. */

/** The raw request body of a plain run; the server's checkSpec fills in `slug` and `copy`. */
export interface PlainSpec {
  title: string; capUsd?: number; approve?: 'fence'; install?: string; gate?: string;
  tasks: Array<{ name: string; prompt: string; files: []; model?: string; effort?: string }>;
}

/** One task of a plain run. `files: []` turns on wave mode, the only mode that keeps a task's changes out until its check passes. */
const plainTask = (t: { name: string; prompt: string; model?: string; effort?: string }) =>
  ({ name: t.name, prompt: t.prompt, files: [] as [], ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}) });

/** The agent's run: always fenced, no cap of its own (it takes the chat's limit, if the user set one). */
export function specFromTasks(tasks: Array<{ name: string; prompt: string; model?: string; effort?: string }>, o: { check?: string; install?: string }): PlainSpec {
  return {
    title: `${tasks.length} tasks at once`,
    tasks: tasks.map(plainTask),
    approve: 'fence',
    ...(o.check !== undefined ? { gate: o.check } : {}),
    ...(o.install !== undefined ? { install: o.install } : {}),
  };
}

export function specFromLines(text: string, o: { check?: string; install?: string; capUsd?: number; fence: boolean }): PlainSpec {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return {
    title: `${lines.length} tasks at once`,
    tasks: lines.map((line, i) => plainTask({ name: `${i + 1}. ${line}`.slice(0, 60), prompt: line })),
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
