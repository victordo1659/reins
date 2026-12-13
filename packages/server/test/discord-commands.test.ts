// The Discord command set built from the registry (W39 spec D5). Pure: no Discord, no server.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commandSet, commandText } from '../src/mods/discord/commands.js';
import type { Command } from '../src/palette.js';

const APP = '111111111111111111';
const GUILD = '222222222222222222';
const core = (JSON.parse(fs.readFileSync(new URL('../src/mods/commands-core/mod.json', import.meta.url), 'utf8')) as { commands: Command[] }).commands;
const EFFORT: Command = { name: 'effort', line: "Switch this chat's reasoning level", category: 'Chat', arg: 'effort', argRequired: true, call: { action: 'settings', body: { effort: '{arg}' } } };
const registry = [...core.filter((c) => c.name !== 'effort'), EFFORT];
const cmd = (name: string, over: Partial<Command> = {}): Command => ({ name, line: 'A line', category: 'Chat', call: { action: 'compress' }, ...over });
const find = (list: ReturnType<typeof commandSet>['list'], name: string) => list.find((c) => c.name === name)!;
const NAME = /^[-_\p{L}\p{N}]{1,32}$/u;
const described = (d: string) => d.length >= 1 && d.length <= 100;

describe('commandSet', () => {
  it('puts the four extras first, then the registry in order', () => {
    const { list, skipped } = commandSet(registry, APP, GUILD);
    expect(list.map((c) => c.name)).toEqual(['project', 'resume', 'use', 'approval', ...registry.map((c) => c.name)]);
    expect(skipped).toEqual([]);
  });

  it('gives every command and option a description and a name Discord takes, and no contexts', () => {
    const odd = [cmd('bare', { line: '' }), cmd('long', { line: 'x'.repeat(300), arg: 'The File!', argRequired: false }), cmd('noarg', { arg: '' }), cmd('wide', { arg: 'a'.repeat(200) })];
    const { list } = commandSet([...registry, ...odd], APP, GUILD);
    for (const c of list) {
      expect(c.name).toMatch(NAME);
      expect(c.name).toBe(c.name.toLowerCase());
      expect(described(c.description), c.name).toBe(true);
      expect(c.default_member_permissions).toBe('0');
      expect(c).not.toHaveProperty('contexts');
      expect(c).not.toHaveProperty('dm_permission');
      expect(c).not.toHaveProperty('integration_types');
      for (const o of c.options ?? []) {
        expect(o.name, c.name).toMatch(NAME);
        expect(o.name).toBe(o.name.toLowerCase());
        expect(described(o.description), `${c.name}.${o.name}`).toBe(true);
      }
    }
    expect(find(list, 'bare').description).toBe('bare');
    expect(find(list, 'long').options).toEqual([{ type: 3, name: 'the-file-', description: 'The The File!', required: false }]);
    expect(find(list, 'noarg').options![0]!.name).toBe('text');
    expect(find(list, 'wide').options![0]!.name).toBe('a'.repeat(32));
    expect(find(list, 'stop').options).toBeUndefined();
  });

  it('builds the extras options', () => {
    const { list } = commandSet([], APP, GUILD);
    expect(find(list, 'project').options).toEqual([{ type: 3, name: 'folder', description: 'The project folder', required: true, autocomplete: true }]);
    expect(find(list, 'resume').options).toEqual([{ type: 3, name: 'chat', description: 'The chat', required: true, autocomplete: true }]);
    expect(find(list, 'use').options).toEqual([
      { type: 3, name: 'item', description: 'The command, playbook, template or skill', required: true, autocomplete: true },
      { type: 3, name: 'text', description: 'What to send with it', required: false },
    ]);
    expect(find(list, 'approval').options).toEqual([
      { type: 3, name: 'mode', description: 'Ask before tools, or approve them all', required: true, choices: [{ name: 'ask', value: 'ask' }, { name: 'auto', value: 'auto' }] },
    ]);
  });

  it('autocompletes model, effort and the playbook path, and nothing else', () => {
    const { list } = commandSet(registry, APP, GUILD);
    for (const [name, arg] of [['model', 'model'], ['effort', 'effort'], ['run', 'path']]) {
      expect(find(list, name!).options![0]).toMatchObject({ name: arg, autocomplete: true });
    }
    expect(find(list, 'goal').options![0]).not.toHaveProperty('autocomplete');
  });

  it("skips a bad name and an extra's name with the reason", () => {
    const bad = ['Upper', 'has space', 'x'.repeat(33), 'a.b'];
    const { list, skipped } = commandSet([...bad.map((n) => cmd(n)), cmd('use'), cmd('ok')], APP, GUILD);
    expect(skipped).toEqual([
      ...bad.map((name) => ({ name, why: "its name does not fit Discord's rules" })),
      { name: 'use', why: 'a Discord setup command has that name' },
    ]);
    expect(list.map((c) => c.name)).toEqual(['project', 'resume', 'use', 'approval', 'ok']);
  });

  it('takes a name held by two mods once, as the app does', () => {
    const { list, skipped } = commandSet([cmd('twice', { line: 'first' }), cmd('twice', { line: 'second' })], APP, GUILD);
    expect(list.filter((c) => c.name === 'twice').map((c) => c.description)).toEqual(['first']);
    expect(skipped).toEqual([]);
  });

  it('stops at 100 commands', () => {
    const many = Array.from({ length: 97 }, (_, i) => cmd(`c${i}`));
    const { list, skipped } = commandSet(many, APP, GUILD);
    expect(list).toHaveLength(100);
    expect(skipped).toEqual([{ name: 'c96', why: 'Discord allows 100 commands' }]);
  });

  it('changes the sha with a line, the guild and the application id', () => {
    const sha = commandSet(registry, APP, GUILD).sha;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(commandSet(registry, APP, GUILD).sha).toBe(sha);
    const changed = registry.map((c, i) => (i === 0 ? { ...c, line: 'Another line' } : c));
    expect(commandSet(changed, APP, GUILD).sha).not.toBe(sha);
    expect(commandSet(registry, APP, '333333333333333333').sha).not.toBe(sha);
    expect(commandSet(registry, '333333333333333333', GUILD).sha).not.toBe(sha);
  });
});

describe('commandText', () => {
  it('is what the app would have typed', () => {
    expect(commandText('stop')).toBe('/stop');
    expect(commandText('model', 'gpt-x')).toBe('/model gpt-x');
    expect(commandText('goal', '  ')).toBe('/goal');
    expect(commandText('run', ' a b.md ')).toBe('/run a b.md');
  });
});
