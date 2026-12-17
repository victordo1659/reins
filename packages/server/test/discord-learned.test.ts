// W40 T6: `/learned` as a Discord command.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commandSet } from '../src/mods/discord/commands.js';
import type { Command } from '../src/palette.js';

describe('commandSet', () => {
  it('holds learned with the option code', () => {
    const { commands } = JSON.parse(fs.readFileSync(new URL('../src/mods/learn/mod.json', import.meta.url), 'utf8')) as { commands: Command[] };
    const { list, skipped } = commandSet(commands, '111111111111111111', '222222222222222222');
    expect(skipped).toEqual([]);
    expect(list.find((c) => c.name === 'learned')).toMatchObject({ options: [{ name: 'code', required: false }] });
  });
});
