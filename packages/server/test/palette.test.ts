// The one list behind the / and # popup: built from given inputs, no server, no disk (W23 T2).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OPENS, buildPalette, resolveSlash, type Command, type PaletteInput } from '../src/palette.js';

const commands: Array<Command & { mod: string }> = [
  { mod: 'commands-core', name: 'stop', line: 'Stop the agent now', category: 'Chat', call: { action: 'card', body: { kind: 'stop', text: '' } } },
  { mod: 'commands-core', name: 'compress', line: 'Shorten the history', category: 'Chat', call: { action: 'compress' } },
  { mod: 'commands-core', name: 'run', line: 'Run a playbook file', category: 'Chat', arg: 'path', argRequired: true, playbook: true, call: { action: 'run', body: { path: '{arg}' } } },
  { mod: 'commands-core', name: 'mods', line: 'Open the Marketplace', category: 'App', open: 'marketplace' },
  { mod: 'commands-core', name: 'help', line: 'List everything', category: 'App', open: 'help' },
];
const input = (over: Partial<PaletteInput> = {}): PaletteInput => ({
  commands,
  playbooks: [{ name: 'fix-cart', path: 'fix-cart.reins.md' }],
  templates: [{ id: 'review-pr', line: 'Review a pull request' }],
  skills: [{ name: 'release-notes', description: 'Write release notes' }],
  tags: [{ name: 'mode', place: 'attr', arg: 'mode', argRequired: true, enforced: true }, { name: 'read-only', place: 'attr', argRequired: false, enforced: true }],
  actions: ['message', 'card', 'compress', 'run', 'template', 'settings'],
  ...over,
});
const items = () => buildPalette(input()).items;
const names = (over?: Partial<PaletteInput>) => buildPalette(input(over)).items.map((i) => i.name);

describe('buildPalette', () => {
  it('lists commands, then playbooks (saved, then templates), then skills, then tags', () => {
    expect(names()).toEqual(['stop', 'compress', 'run', 'mods', 'help', 'fix-cart', 'review-pr', 'release-notes', 'mode', 'read-only']);
    expect(items().map((i) => i.category)).toEqual(['Chat', 'Chat', 'Chat', 'App', 'App', 'Playbooks', 'Playbooks', 'Skills', 'Tags', 'Tags']);
  });

  it('a saved playbook copies the call of the command marked as the playbook command, with its path', () => {
    const it = items().find((i) => i.name === 'fix-cart')!;
    expect(it.call).toEqual({ action: 'run', body: { path: 'fix-cart.reins.md' } });
    expect(it.arg).toBeUndefined();
    // the marked command is data: with another action name, the playbook item follows it
    const other = commands.map((c) => (c.playbook ? { ...c, call: { action: 'compress', body: { path: '{arg}' } } } : c));
    expect(buildPalette(input({ commands: other })).items.find((i) => i.name === 'fix-cart')!.call).toEqual({ action: 'compress', body: { path: 'fix-cart.reins.md' } });
  });

  it('a path with a dollar sign or {arg} in it is put in whole', () => {
    const p = buildPalette(input({ playbooks: [{ name: 'a', path: 'x$&{arg}.reins.md' }] })).items.find((i) => i.name === 'a')!;
    expect(p.call).toEqual({ action: 'run', body: { path: 'x$&{arg}.reins.md' } });
  });

  it('a template takes a task and calls the template action', () => {
    expect(items().find((i) => i.name === 'review-pr')).toMatchObject({ category: 'Playbooks', arg: 'task', argRequired: true, line: 'Review a pull request', call: { action: 'template', body: { template: 'review-pr', task: '{arg}' } } });
  });

  it('a skill is a chip item with its description; a tag is a chip item with its facts', () => {
    expect(items().find((i) => i.name === 'release-notes')).toMatchObject({ category: 'Skills', chip: 'skills', line: 'Write release notes' });
    expect(items().find((i) => i.name === 'mode')).toMatchObject({ category: 'Tags', chip: 'tags', arg: 'mode', argRequired: true, tag: { place: 'attr', enforced: true } });
    expect(items().find((i) => i.name === 'read-only')!.argRequired).toBeFalsy();
  });

  it('a name taken by an earlier item goes to shadowed, not items', () => {
    const r = buildPalette(input({ playbooks: [{ name: 'stop', path: 's.reins.md' }, { name: 'fix-cart', path: 'f.reins.md' }], skills: [{ name: 'fix-cart', description: 'd' }] }));
    expect(r.items.filter((i) => i.name === 'stop')).toHaveLength(1);
    expect(r.items.find((i) => i.name === 'fix-cart')!.category).toBe('Playbooks');
    expect(r.shadowed).toEqual([{ name: 'stop', category: 'Playbooks', by: 'Chat' }, { name: 'fix-cart', category: 'Skills', by: 'Playbooks' }]);
  });

  it('an action that is not in actions, and an open that is not in OPENS, are left out with a problem', () => {
    const bad: Array<Command & { mod: string }> = [
      { mod: 'mine', name: 'ghost', line: 'x', category: 'Chat', call: { action: 'nope' } },
      { mod: 'mine', name: 'portal', line: 'x', category: 'App', open: 'elsewhere' },
      { mod: 'mine', name: 'both', line: 'x', category: 'Chat', open: 'help', call: { action: 'compress' } },
      { mod: 'mine', name: 'neither', line: 'x', category: 'Chat' },
      { mod: 'mine', name: 'fine', line: 'x', category: 'Chat', call: { action: 'close' } },
    ];
    const r = buildPalette(input({ commands: [...commands, ...bad], actions: [...input().actions, 'close'] }));
    expect(r.items.map((i) => i.name)).toEqual(expect.arrayContaining(['fine', 'stop']));
    for (const n of ['ghost', 'portal', 'both', 'neither']) expect(r.items.find((i) => i.name === n), n).toBeUndefined();
    expect(r.problems.map((p) => [p.mod, p.name])).toEqual([['mine', 'ghost'], ['mine', 'portal'], ['mine', 'both'], ['mine', 'neither']]);
    expect(r.problems.every((p) => p.problem.length > 0)).toBe(true);
    expect(OPENS).toEqual(['new-chat', 'marketplace', 'help']);
  });

  it('with no playbook command there are no saved-playbook items and one problem', () => {
    const r = buildPalette(input({ commands: commands.filter((c) => !c.playbook) }));
    expect(r.items.map((i) => i.name)).not.toContain('fix-cart');
    expect(r.problems).toHaveLength(1);
  });

  it('with no template action, templates are left out with a problem', () => {
    const r = buildPalette(input({ actions: ['card', 'compress', 'run'] }));
    expect(r.items.map((i) => i.name)).not.toContain('review-pr');
    expect(r.problems.map((p) => p.name)).toContain('review-pr');
  });
});

describe('resolveSlash', () => {
  const its = items();
  it('a call item with no text', () => {
    expect(resolveSlash('/stop', its)).toMatchObject({ item: { name: 'stop' }, rest: '' });
    expect(resolveSlash('/compress', its)).toMatchObject({ item: { name: 'compress' }, rest: '' });
  });
  it('a command with an argument gives the rest, trimmed', () => {
    expect(resolveSlash('/run a.reins.md', its)).toMatchObject({ item: { name: 'run' }, rest: 'a.reins.md' });
    expect(resolveSlash('/run   a.reins.md  ', its)).toMatchObject({ rest: 'a.reins.md' });
  });
  it('a skill with a task', () => {
    expect(resolveSlash('/release-notes do it\nplease', its)).toMatchObject({ item: { name: 'release-notes', chip: 'skills' }, rest: 'do it\nplease' });
  });
  it('an open item is found like any other', () => {
    expect(resolveSlash('/mods', its)).toMatchObject({ item: { name: 'mods', open: 'marketplace' } });
  });
  it('a path is not a command: /etc/hosts is plain text', () => {
    expect(resolveSlash('/etc/hosts is wrong', its)).toBeUndefined();
    expect(resolveSlash('/tmp/x', its)).toBeUndefined();
  });
  it('not a slash message at the start: plain text', () => {
    expect(resolveSlash('hello /stop', its)).toBeUndefined();
    expect(resolveSlash(' /stop', its)).toBeUndefined();
    expect(resolveSlash('/', its)).toBeUndefined();
    expect(resolveSlash('/ stop', its)).toBeUndefined();
    expect(resolveSlash('', its)).toBeUndefined();
  });
  it('a tag name after / is unknown: a tag is typed with #', () => {
    expect(resolveSlash('/mode x', its)).toEqual({ error: 'There is no command /mode. Type / to see them all.' });
  });
  it('an unknown name gives the words', () => {
    expect(resolveSlash('/x', its)).toEqual({ error: 'There is no command /x. Type / to see them all.' });
  });
  it('a name must match whole: /stopper is not /stop', () => {
    expect(resolveSlash('/stopper', its)).toEqual({ error: 'There is no command /stopper. Type / to see them all.' });
  });
});

describe('palette.ts source', () => {
  it('names no action: no run, stop or model literal, and no import of a server file', () => {
    const text = readFileSync(fileURLToPath(new URL('../src/palette.ts', import.meta.url)), 'utf8');
    for (const w of ['run', 'stop', 'model']) expect(text, w).not.toMatch(new RegExp(`['"\`]${w}['"\`]`));
    expect(text).not.toMatch(/^import /m);
  });
});
