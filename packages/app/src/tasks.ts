// W65: the AI's own task list (the TodoWrite tool), as its last call left it. Pure; TaskList.tsx draws it.
export interface Task { content: string; status: 'pending' | 'in_progress' | 'completed' }
/** `used`: written in the turn that runs now. A list that a whole later turn did not touch belongs to an old job and goes. */
export interface Tasks { items: Task[]; used: boolean }

/** The list of a TodoWrite call. undefined: another call, a helper's own list (it has a `step`), or no list (an empty one clears). */
export function tasksOf(call: { tool?: unknown; step?: unknown; input?: unknown }): Tasks | undefined {
  if (call.tool !== 'TodoWrite' || call.step !== undefined) return undefined;
  const list = (call.input as { todos?: unknown } | undefined)?.todos;
  const items = (Array.isArray(list) ? list : []).filter((t): t is Task => typeof t?.content === 'string' && ['pending', 'in_progress', 'completed'].includes(t.status));
  return { items, used: true };
}

export const doneOf = (items: Task[]): number => items.filter((t) => t.status === 'completed').length;

/** The words beside the count: what it works on now, or, when the chat stands still, what comes next. */
export function nowWords(items: Task[], busy: boolean): string {
  const at = items.find((t) => t.status === 'in_progress') ?? items.find((t) => t.status === 'pending');
  return !at ? '' : busy ? at.content : `Next: ${at.content}`;
}
