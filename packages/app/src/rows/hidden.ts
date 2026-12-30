import type { LogRow } from '@reins/server/store.js';
import { viewHidden, viewHides } from '../viewEvents.js';

// The row types of the app and of core's own events that draw nothing. The events of a kind come from its served view (`view.hidden`).
const BASE = ['status', 'settings', 'session_created', 'answer', 'question_closed', 'command_result', 'budget_reached', 'agent_started', 'agent_edit', 'queue_ended', 'point_choice', 'check_started', 'check_ran', 'auto_job', 'auto_spent'];
/** Read live: `has` and iteration see the base list and every served view's `hidden`. */
export const hidden: { has(type: string): boolean; [Symbol.iterator](): Iterator<string> } = {
  has: (type) => BASE.includes(type) || viewHides(type),
  [Symbol.iterator]: () => new Set([...BASE, ...viewHidden()])[Symbol.iterator](),
};
// the engine event types that draw nothing (the call row shows the result, the cost is in the turn, the context size is in the header)
export const SILENT = new Set(['tool_result', 'hook', 'cost', 'usage']);
/** The memory row of a learned lesson: its "Learned ..." note, with Undo, says the same. */
const saidByNote = (row: LogRow): boolean => { const d = row.data as { op?: unknown; by?: unknown } | null; return row.type === 'memory' && d?.op === 'file' && d.by === 'learn'; };
// one predicate for "does this row draw": the feed groups with it and renderRow checks it. A note with `wait: true` is only the working line's words (a slow restore point).
export const drawable = (row: LogRow, isHidden: (type: string) => boolean = hidden.has): boolean => !isHidden(row.type) && !saidByNote(row) && !(row.type === 'note' && (row.data as { wait?: unknown } | null)?.wait === true) && !(row.type === 'engine' && SILENT.has((row.data as { type: string } | null)?.type ?? ''));
