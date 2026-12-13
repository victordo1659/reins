// The guild command set, built from the command registry (W39 spec D5). Pure: it sends nothing.
import { createHash } from 'node:crypto';
import type { Command } from '../../palette.js';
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

/** The extras first, then `registry` in its order. `sha` covers the application, the server and the set: any change registers again. */
export function commandSet(registry: Command[], appId: string, guild: string): CommandSet {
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
  return { list, skipped, sha: createHash('sha1').update(appId + guild + JSON.stringify(list)).digest('hex') };
}

/** The message the app would have sent for a command. */
export function commandText(name: string, value?: string): string {
  const v = value?.trim();
  return v ? `/${name} ${v}` : `/${name}`;
}
