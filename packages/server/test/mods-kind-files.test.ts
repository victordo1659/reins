// W43 T1: one file per kind, by the final kind. Reads the source text of src/mod-kinds/ and the kind list.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { kindIds } from '../src/mods/kinds.js';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const dir = path.join(src, 'mod-kinds');

// The kinds each file may register (old kinds sit in the file of the kind they merge into).
const OWN: Record<string, string[]> = {
  provider: ['protocol', 'provider'],
  test: ['condition', 'check'],
  step: ['card', 'block'],
  skills: ['agent-style', 'guidance', 'skill-source', 'vibe'],
  'mcp-server': ['mcp-source', 'mcp-server'],
  runner: ['runner'], memory: ['memory'], tool: ['tool'], scheduler: ['scheduler'], template: ['template'], command: ['command'], hook: ['hook'],
  search: ['search'], media: ['media'], delivery: ['delivery'], goal: ['goal'], roles: ['roles'], channel: ['channel'],
};

const registered = (text: string) => [...text.matchAll(/registerKind\(\{\s*id:\s*'([^']+)'/g)].map((m) => m[1]!);

describe('one file per kind', () => {
  it('kinds.ts holds no registerKind call', () => {
    expect(fs.readFileSync(path.join(src, 'mods/kinds.ts'), 'utf8')).not.toMatch(/registerKind\(/);
  });

  it('the kind files are the ones listed, and each registers only its own kinds', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3)).sort();
    expect(files).toEqual([...Object.keys(OWN), 'registry', 'shared'].sort());
    for (const [file, kinds] of Object.entries(OWN)) {
      expect(registered(fs.readFileSync(path.join(dir, `${file}.ts`), 'utf8')), file).toEqual(kinds);
    }
    for (const file of ['registry', 'shared']) expect(fs.readFileSync(path.join(dir, `${file}.ts`), 'utf8')).not.toMatch(/registerKind\(\{/);
  });

  it('the same 25 kinds are registered as before', () => {
    expect(kindIds().slice().sort()).toEqual([
      'agent-style', 'block', 'card', 'channel', 'check', 'command', 'condition', 'delivery', 'goal', 'guidance', 'hook', 'mcp-server', 'mcp-source',
      'media', 'memory', 'protocol', 'provider', 'roles', 'runner', 'scheduler', 'search', 'skill-source', 'template', 'tool', 'vibe',
    ]);
  });
});
