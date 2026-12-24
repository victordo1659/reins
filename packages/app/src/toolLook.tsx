import { showText } from '../../core/src/display.js';
import { STATE_OF } from './feed.js';
import { Icon, type IconName } from './icons.js';

// One table: a tool's own entry first, else the entry of its working state (feed.ts STATE_OF), else the gear. The tone is a colour of chat.css.
const LOOK = new Map<string, [IconName, string]>(Object.entries({
  Grep: ['search', 'find'], Glob: ['search', 'find'], reading: ['mem', 'read'], editing: ['pen', 'edit'], running: ['term', 'shell'],
  searching: ['search', 'find'], fetching: ['globe', 'web'], browsing: ['globe', 'web'],
}));
const lookOf = (tool: string): [IconName, string] => LOOK.get(tool) ?? LOOK.get(STATE_OF[tool] ?? '') ?? ['gear', 'gear'];

/** A small coloured icon: `tone` is one of chat.css's. */
export const Mark = ({ name, tone }: { name: IconName; tone: string }) => <span className="tile" data-tone={tone} aria-hidden="true"><Icon name={name} /></span>;
export const Tile = ({ tool }: { tool: string }) => { const [name, tone] = lookOf(tool); return <Mark name={name} tone={tone} />; };

/** What kinds of work a folded row holds: one small coloured icon per kind, each once. */
export function Tiles({ tools }: { tools: string[] }) {
  const kinds = new Map(tools.map((t) => [lookOf(t)[1], t]));
  return <span className="tiles" aria-hidden="true">{[...kinds.values()].map((t) => <Tile key={t} tool={t} />)}</span>;
}

export interface EditLines { /** the whole file is written: what stood there before is not known */ whole?: true; add: number; del: number; lines: Array<{ cls: string; text: string }> }
const split = (s: string) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
/** What an edit call changes, from its own input: the lines both texts share at the start and the end are context. undefined: not an edit of a piece of text.
 *  ponytail: lines that stayed the same in the middle count as changed; the job card has git's own count. */
export function editLines(input: unknown): EditLines | undefined {
  const i = (input ?? {}) as { old_string?: unknown; new_string?: unknown; content?: unknown; replace_all?: unknown };
  if (typeof i.content === 'string' && i.old_string === undefined) { const l = split(i.content); return { add: l.length, del: 0, whole: true, lines: l.map((t) => ({ cls: 'add', text: `+ ${t}` })) }; }
  if (typeof i.old_string !== 'string' || typeof i.new_string !== 'string') return undefined;
  const a = split(i.old_string), b = split(i.new_string);
  let top = 0, end = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const del = a.slice(top, a.length - end), add = b.slice(top, b.length - end);
  // what the lines alone do not show, said in words
  const say = [...(i.replace_all === true ? ['Every match in the file is replaced:'] : []),
    ...(i.old_string && i.new_string && i.old_string.endsWith('\n') !== i.new_string.endsWith('\n') ? [`The line break at the end is ${i.new_string.endsWith('\n') ? 'added' : 'removed'}.`] : [])];
  const same = (l: string[]) => l.map((t) => ({ cls: '', text: `  ${t}` }));
  return { add: add.length, del: del.length, lines: [...say.map((text) => ({ cls: 'hunk', text })), ...same(a.slice(0, top)), ...del.map((t) => ({ cls: 'del', text: `- ${t}` })), ...add.map((t) => ({ cls: 'add', text: `+ ${t}` })), ...same(a.slice(a.length - end))] };
}
/** A tool's input for a person to read: a command first, then the short fields, then each text of several lines as it was written, not as one JSON string. */
export function inputText(v: unknown): string {
  const json = (x: unknown) => showText(JSON.stringify(x, null, 2) ?? '', { lines: true });
  if (typeof v === 'string') return showText(v, { lines: true });
  if (!v || typeof v !== 'object' || Array.isArray(v)) return json(v);
  const { command, ...rest } = v as Record<string, unknown>;
  if (typeof command !== 'string' && command !== undefined) rest.command = command;
  const long = Object.entries(rest).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].includes('\n'));
  for (const [k] of long) delete rest[k];
  return [
    ...(typeof command === 'string' ? [showText(command, { lines: true })] : []),
    ...(Object.keys(rest).length || (typeof command !== 'string' && !long.length) ? [json(rest)] : []),
    ...long.map(([k, x]) => `${k}:\n${showText(x, { lines: true })}`),
  ].join('\n\n');
}
/** The lines of an edit, green and red. Hidden characters are shown, so a card cannot hide one. */
export const EditView = ({ edit }: { edit: EditLines }) => <pre className="diff">{edit.lines.map((l, i) => <div key={i} className={`dl ${l.cls}`}>{showText(l.text, { lines: true })}</div>)}</pre>;
/** `+2 -1`, green and red. */
export const Counts = ({ add, del }: { add: number; del: number }) => <span className="counts">{add > 0 && <span className="cnt-add">+{add}</span>}{add > 0 && del > 0 && ' '}{del > 0 && <span className="cnt-del">-{del}</span>}</span>;
