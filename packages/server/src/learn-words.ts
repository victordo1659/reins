// W40: the words of spec 2.10 that the server says. The Undo refusals of 2.9 are in learn-log.ts; the app has its own page words.

const WHERE = { user: 'About you', project: 'This project' } as const;
type Where = keyof typeof WHERE;

// What was learned.
export const ruleAdded = (target: Where, text: string): string => `a rule in ${WHERE[target]}: "${text}"`;
export const ruleChanged = (target: Where, old: string, text: string): string => `a changed rule in ${WHERE[target]}: "${old}" is now "${text}"`;
export const skillFix = (name: string, file: string): string => `a fix to the skill ${name} (${file})`;
export const newSkill = (kind: 'skill' | 'playbook', name: string): string => `a new ${kind} ${name}`;

// Chat lines.
/** A rule that ends its own sentence inside the quotes gets no second stop. */
const stop = (s: string): string => (/[.!?]"$/.test(s) ? s : `${s}.`);
export const learned = (what: string, code: string): string => `Learned ${stop(what)} (Undo: /learned ${code})`;
export const learnedElsewhere = (target: Where, text: string, skill: string, code: string): string =>
  `Learned ${ruleAdded(target, text)} (the skill ${skill} is not in your Reins skills, so Reins did not change it). (Undo: /learned ${code})`;
export const dayCapLine = (n: number): string => `Reins did not save more lessons today: it already made ${n}. Change the limit on the Memory page, under Learning.`;
export const DAY_LIMIT = "Reins did not look for lessons in this chat: today's limit for learning is reached.";
export const PRICED = "Reins did not look for lessons in this chat: it would use this chat's model, which costs more. Give the Judge role a cheap model to turn this on.";
export const BAD_ANSWER = 'the answer was not in the expected form';
export const failed = (reason: string): string => `Reins could not look for lessons in this chat: ${reason}`;

// /learned
export interface WhyInput { by: string; kind: string; signal?: string | undefined; quote?: string | undefined }
export interface ListRow extends WhyInput { code: string; at: number; what: string; undone?: boolean | undefined }

export function why(c: WhyInput): string {
  const words = c.by === 'agent' ? 'the agent saved it in a chat'
    : c.by === 'review' ? 'the chat review saved it'
      : c.signal === 'stop' ? `you stopped it and said "${c.quote ?? ''}"`
        : `you said "${c.quote ?? ''}"`;
  return `Why: ${words}${c.kind === 'knowl' ? '  (undo on the Memory page)' : ''}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
/** "Today 14:02" or "Dec 16 09:30", local time. */
function when(at: number, now: number): string {
  const d = new Date(at);
  const day = d.toDateString() === new Date(now).toDateString() ? 'Today' : `${MONTHS[d.getMonth()]} ${two(d.getDate())}`;
  return `${day} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const LIST_MAX = 15;
/** `rows` newest first. */
export function learnedList(rows: ListRow[], now: number): string {
  if (!rows.length) return 'Reins has not changed anything about itself yet.';
  return [
    'What Reins changed about itself, newest first:',
    ...rows.slice(0, LIST_MAX).map((r) => `${r.code}  ${when(r.at, now)}  ${r.what}  ${why(r)}${r.undone ? '  (undone)' : ''}`),
    ...(rows.length > LIST_MAX ? [`And ${rows.length - LIST_MAX} more on the Memory page.`] : []),
    'Undo one with /learned and its code.',
    'Memory changes made elsewhere (kept notes, tidy) are on the Memory page.',
  ].join('\n');
}

export const undone = (what: string): string => `Undone: ${stop(what)}`;
export const unknownCode = (code: string): string => `There is no change with the code ${code}. Type /learned to see the codes.`;
