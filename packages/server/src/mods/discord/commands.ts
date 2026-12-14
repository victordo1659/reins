// The guild command set, built from the command registry (W39 spec D5). Pure: it sends nothing.
import { createHash } from 'node:crypto';
import type { Command, Item } from '../../palette.js';
import type { ChannelHost } from '../types.js';
import type { Links } from './links.js';
import { clip } from './render.js';

export interface CommandOption {
  type: 3; name: string; description: string; required: boolean; autocomplete?: true; choices?: Array<{ name: string; value: string }>;
}
/** A CHAT_INPUT guild command. Guild commands take no `contexts`. "0": only admins see it until the owner grants it. */
export interface DiscordCommand { name: string; description: string; default_member_permissions: '0'; options?: CommandOption[] }
export interface CommandSet { list: DiscordCommand[]; skipped: Array<{ name: string; why: string }>; sha: string }

const MAX = 100;
const NAME = /^[-_\p{L}\p{N}]{1,32}$/u;

const command = (name: string, description: string, options?: CommandOption[]): DiscordCommand =>
  ({ name, description: clip(description, 100), default_member_permissions: '0', ...(options ? { options } : {}) });
const option = (name: string, description: string, required: boolean, more?: Pick<CommandOption, 'autocomplete' | 'choices'>): CommandOption =>
  ({ type: 3, name, description: clip(description, 100), required, ...more });

const EXTRAS: DiscordCommand[] = [
  command('project', 'Link this channel to a project folder', [option('folder', 'The project folder', true, { autocomplete: true })]),
  command('resume', 'Open a Reins chat in a thread', [option('chat', 'The chat', true, { autocomplete: true })]),
  command('use', 'Run a command, playbook, template or skill', [
    option('item', 'The command, playbook, template or skill', true, { autocomplete: true }),
    option('text', 'What to send with it', false),
  ]),
  command('approval', 'Ask before tools, or approve them all', [
    option('mode', 'Ask before tools, or approve them all', true, { choices: [{ name: 'ask', value: 'ask' }, { name: 'auto', value: 'auto' }] }),
  ]),
];

function fromRegistry(c: Command): DiscordCommand {
  if (c.arg === undefined) return command(c.name, c.line || c.name);
  const name = Array.from(c.arg.toLowerCase().replace(/[^-_\p{L}\p{N}]/gu, '-')).slice(0, 32).join('') || 'text';
  const auto = c.arg === 'model' || c.arg === 'effort' || c.playbook === true;
  return command(c.name, c.line || c.name, [option(name, `The ${c.arg || name}`, c.argRequired === true, auto ? { autocomplete: true } : undefined)]);
}

/** A palette name as Discord takes it: the name rule, by replacing and cutting. */
export const discordName = (name: string) => Array.from(name.toLowerCase().replace(/[^-_\p{L}\p{N}]/gu, '-')).slice(0, 32).join('');

/** The palette items that get a command of their own: the linked folders' playbooks and templates, then their skills by name. */
export function ownItems(folders: Item[][]): Item[] {
  const all = folders.flat();
  const skills = all.filter((i) => i.chip === 'skills').sort((a, b) => a.name.localeCompare(b.name));
  return [...all.filter((i) => i.category === 'Playbooks' && !i.chip), ...skills];
}

function fromItem(name: string, i: Item): DiscordCommand {
  if (i.arg !== undefined) return fromRegistry({ ...i, name });
  // a skill needs its task; a saved playbook takes no text
  return command(name, i.line || i.name, i.chip === 'skills' ? [option('text', 'The task', true)] : undefined);
}

/** The extras first, then `registry` in its order, then `items` while there is room (the rest stay reachable by /use). `sha` covers the application, the server and the set: any change registers again. */
export function commandSet(registry: Command[], appId: string, guild: string, items: Item[] = []): CommandSet {
  const list = [...EXTRAS];
  const skipped: CommandSet['skipped'] = [];
  const seen = new Set<string>();
  for (const c of registry) {
    if (seen.has(c.name)) continue; // the app shadows a second command of one name, and Discord would refuse the whole set
    seen.add(c.name);
    const why = !NAME.test(c.name) || c.name !== c.name.toLowerCase() ? "its name does not fit Discord's rules"
      : EXTRAS.some((e) => e.name === c.name) ? 'a Discord setup command has that name'
        : list.length >= MAX ? `Discord allows ${MAX} commands`
          : undefined;
    if (why) skipped.push({ name: c.name, why });
    else list.push(fromRegistry(c));
  }
  const names = new Set([...seen, ...list.map((c) => c.name)]);
  for (const i of items) {
    const name = discordName(i.name);
    if (list.length >= MAX || !name || names.has(name)) continue;
    names.add(name);
    list.push(fromItem(name, i));
  }
  return { list, skipped, sha: createHash('sha1').update(appId + guild + JSON.stringify(list)).digest('hex') };
}

/** The set as it should be now: the registry, and what the linked folders have. */
export function commandsFor(host: Pick<ChannelHost, 'items'>, links: Pick<Links, 'channels'>, registry: Command[], appId: string, guild: string): CommandSet {
  const folders = [...new Set(links.channels().map(([, c]) => c.cwd))].map((cwd) => { try { return host.items(cwd); } catch { return []; } });
  return commandSet(registry, appId, guild, ownItems(folders));
}

/** The message the app would have sent for a command. */
export function commandText(name: string, value?: string): string {
  const v = value?.trim();
  return v ? `/${name} ${v}` : `/${name}`;
}

/** A leading slash word. A second slash in the word belongs to an ordinary message, such as a path. */
export function typedCommand(content: string): { name: string; args: string } | undefined {
  const match = /^\/([^\s/]+)(?=\s|$)/u.exec(content);
  return match ? { name: match[1]!, args: content.slice(match[0].length).trim() } : undefined;
}
