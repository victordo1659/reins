// W5 A6: a chat saved as the text of a playbook draft (spec 9.1). Pure.
import { NODES } from '@reins/core';
import { draftSlug } from './run-draft.js';

export interface ChatMessage { seq: number; text: string }

const MAX_TASK = 200;
// The kind a chat message is wrapped in (tags.ts chatTurn): the first loaded block that claims it.
const turnKind = (): string => [...NODES.values()].find((n) => n.chatTurn)?.kind ?? '';

/** The playbook text of a chat: the frontmatter, then one step per kept message, its lines as a quote so no line can read as a heading. */
export function chatDraftText(o: { messages: ChatMessage[]; keep: string[]; name: string; task: string; test?: string }): string {
  const frontmatter = [
    '---',
    'reins: 1',
    `name: ${JSON.stringify(o.name)}`,
    `task: ${JSON.stringify(o.task)}`,
    ...(o.test !== undefined ? [`test: ${JSON.stringify(o.test)}`] : []),
    'always: []',
    'budget: { turns: 20, minutes: 30 }',
    '---',
    '',
  ];
  const kind = turnKind();
  const kept = o.messages.filter((m) => o.keep.includes(String(m.seq)));
  const steps = kept.flatMap((m, i) => [`## ${kind} step-${i + 1}`, ...m.text.split(/\r?\n/).map((l) => `> ${l}`), '']);
  return [...frontmatter, ...steps].join('\n');
}

/** The defaults of a chat's draft: the task is the first line of its first message (a message starting with "/" is a command, not a task). */
export function chatDefaults(messages: ChatMessage[]): { name: string; task: string; keep: string[] } {
  const own = messages.filter((m) => !m.text.startsWith('/'));
  const task = (own[0]?.text.split(/\r?\n/)[0] ?? '').trim().slice(0, MAX_TASK);
  // ponytail: first message only; pick by job if users untick it often.
  return { name: draftSlug(task), task, keep: own.slice(0, 1).map((m) => String(m.seq)) };
}
