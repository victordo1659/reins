// The one list behind the / and # popup (W23 3.2): commands, playbooks, skills and tags as items, and the reading of a `/` message.
// Pure: it reads no disk and imports no server file, so the server, the CLI and the tests all give it their inputs. A command is data in a mod;
// no action name lives here except the one a template needs.

export interface Call { action: string; body?: Record<string, unknown> }
/** A command of a `command` mod. The flags a mod may set beyond these (the playbook one) are read as `c.flag === true`. */
export interface Command { name: string; line: string; category: string; arg?: string; argRequired?: boolean; call?: Call; open?: string; [flag: string]: unknown }
export interface TagFacts { name: string; place: string; arg?: string; argRequired?: boolean; enforced: boolean }
export interface Item {
  name: string; line: string; category: string; arg?: string; argRequired?: boolean; call?: Call; open?: string;
  chip?: 'tags' | 'skills'; tag?: { place: string; enforced: boolean };
}
export interface PaletteInput {
  commands: Array<Command & { mod: string }>;
  playbooks: Array<{ name: string; path: string; line?: string }>;
  templates: Array<{ id: string; line?: string }>;
  skills: Array<{ name: string; description: string }>;
  tags: TagFacts[];
  /** The names of the session actions a `call` may name. */
  actions: string[];
}
export interface Palette {
  items: Item[];
  shadowed: Array<{ name: string; category: string; by: string }>;
  problems: Array<{ mod: string; name: string; problem: string }>;
}

export const OPENS = ['new-chat', 'marketplace', 'help', 'park'];
const ARG = '{arg}';

/** A call with `{arg}` in its body strings replaced by `value` (put in whole: no `$` pattern of replace applies). */
export function fillArg(call: Call, value: string): Call {
  const fill = (v: unknown): unknown => (typeof v === 'string' ? v.split(ARG).join(value) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
  return { action: call.action, ...(call.body ? { body: fill(call.body) as Record<string, unknown> } : {}) };
}

export function buildPalette(input: PaletteInput): Palette {
  const items: Item[] = [];
  const shadowed: Palette['shadowed'] = [];
  const problems: Palette['problems'] = [];
  const taken = new Map<string, string>();
  const add = (item: Item) => {
    const by = taken.get(item.name);
    if (by !== undefined) { shadowed.push({ name: item.name, category: item.category, by }); return; }
    taken.set(item.name, item.category);
    items.push(item);
  };

  const ok = (mod: string, name: string, c: { call?: Call; open?: string }): boolean => {
    const say = (problem: string) => { problems.push({ mod, name, problem }); return false; };
    if ((c.call === undefined) === (c.open === undefined)) return say('a command has a call or an open, not both and not neither');
    if (c.call && !input.actions.includes(c.call.action)) return say(`there is no session action "${c.call.action}"`);
    if (c.open !== undefined && !OPENS.includes(c.open)) return say(`there is no view "${c.open}" to open`);
    return true;
  };

  for (const { mod, ...c } of input.commands) {
    if (!ok(mod, c.name, c)) continue;
    const { name, line, category, arg, argRequired, call, open } = c;
    add({ name, line, category, ...(arg !== undefined ? { arg } : {}), ...(argRequired ? { argRequired } : {}), ...(call ? { call } : {}), ...(open !== undefined ? { open } : {}) });
  }

  const marked = input.commands.find((c) => c.playbook === true && c.call && input.actions.includes(c.call.action));
  if (input.playbooks.length && !marked) problems.push({ mod: '', name: input.playbooks[0]!.name, problem: 'no command is marked as the playbook command, so saved playbooks have no call' });
  else if (marked) for (const p of input.playbooks) add({ name: p.name, line: p.line ?? 'Run this saved playbook', category: 'Playbooks', call: fillArg(marked.call!, p.path) });

  for (const t of input.templates) {
    const call = { action: 'template', body: { template: t.id, task: ARG } };
    if (!ok('', t.id, { call })) continue;
    add({ name: t.id, line: t.line ?? 'Start a chat from this playbook template', category: 'Playbooks', arg: 'task', argRequired: true, call });
  }

  for (const s of input.skills) add({ name: s.name, line: s.description, category: 'Skills', chip: 'skills' });

  for (const t of input.tags) {
    add({ name: t.name, line: `Tag, ${t.place}`, category: 'Tags', chip: 'tags', ...(t.arg !== undefined ? { arg: t.arg } : {}), ...(t.argRequired ? { argRequired: true } : {}), tag: { place: t.place, enforced: t.enforced } });
  }
  return { items, shadowed, problems };
}

/** A message that starts with `/name` and then a space or the end: the item and the rest of the text. A `/` after the word (a path) is plain text; a tag is typed with `#`, so it is not found here. */
export function resolveSlash(text: string, items: Item[]): undefined | { item: Item; rest: string } | { error: string } {
  const word = /^\/(\S+)/.exec(text)?.[1];
  if (word === undefined || word.includes('/')) return undefined;
  const item = items.find((i) => i.name === word && i.chip !== 'tags');
  if (!item) return { error: `There is no command /${word}. Type / to see them all.` };
  return { item, rest: text.slice(word.length + 1).trim() };
}
