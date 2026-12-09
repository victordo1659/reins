/** The most all the tasks of a plain run may spend together, in dollars. */

/** The raw request body of a plain run; the server's checkSpec fills in `slug` and `copy`. */
export interface PlainSpec {
  title: string; capUsd?: number; approve?: 'fence'; install?: string; gate?: string;
  tasks: Array<{ name: string; prompt: string; files: []; model?: string; effort?: string; role?: string; why?: string }>;
}

/** One task of a plain run. `files: []` turns on wave mode, the only mode that keeps a task's changes out until its check passes. */
const plainTask = (t: { name: string; prompt: string; model?: string; effort?: string; role?: string; why?: string }) =>
  ({ name: t.name, prompt: t.prompt, files: [] as [], ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}), ...(t.role ? { role: t.role } : {}), ...(t.why ? { why: t.why } : {}) });

/**
 * The agent's run: always fenced, no cap of its own (it takes the chat's limit, if the user set one).
 * `roleModel` (D8, empty map = absent): what a role runs on, as `provider:model` and effort. A task's own model wins, then its role, then the `parallel` default role.
 */
export function specFromTasks(
  tasks: Array<{ name: string; prompt: string; model?: string; effort?: string; role?: string; why?: string }>,
  o: { check?: string; install?: string; roleModel?: (role: string | undefined) => { model: string; effort?: string } | undefined },
): PlainSpec {
  const placed = (t: (typeof tasks)[number]) => {
    if (t.model || !o.roleModel) return t;
    const r = o.roleModel(t.role);
    return r ? { ...t, model: r.model, ...(t.effort || !r.effort ? {} : { effort: r.effort }) } : t;
  };
  return {
    title: `${tasks.length} tasks at once`,
    tasks: tasks.map((t) => plainTask(placed(t))),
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
