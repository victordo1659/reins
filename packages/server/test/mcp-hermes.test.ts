// mcp-hermes: Browse offers the servers Hermes lists in its config.yaml (`mcp_servers`), and only the ones it has turned on.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFound } from '../src/mcp/found.js';
import { startMods } from '../src/engines.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-mcphermes-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const yaml = [
  'model: x',
  'mcp_servers:',
  '  blender:',
  '    command: uvx',
  '    args:',
  '      - blender-mcp',
  '    enabled: true',
  '  old_one:',
  '    command: node',
  '    args: [old.js]',
  '    enabled: false',
  '  remote:',
  '    url: https://x.test/mcp',
  '',
].join('\n');

describe('found servers from a YAML file under a named key', () => {
  it('reads `mcp_servers` from YAML, leaves out a server with enabled: false, and keeps a URL one', () => {
    const file = path.join(root, 'config.yaml');
    fs.writeFileSync(file, yaml);
    const found = readFound(file, 'mcp_servers');
    expect(found.map((f) => f.id)).toEqual(['blender', 'remote']);
    expect(found[0]).toMatchObject({ name: 'blender', line: 'uvx blender-mcp' });
    expect(found[1]).toMatchObject({ url: 'https://x.test/mcp', line: 'https://x.test/mcp' });
    expect(found[1]!.refused).toBeUndefined();
  });

  it('the default key is still mcpServers (JSON), and a YAML file without the key lists none', () => {
    const json = path.join(root, 'claude.json');
    fs.writeFileSync(json, JSON.stringify({ mcpServers: { a: { command: 'node', args: ['a.js'] } } }));
    expect(readFound(json).map((f) => f.id)).toEqual(['a']);
    expect(readFound(path.join(root, 'config.yaml'))).toEqual([]);
  });

  it('the bundled mcp-hermes source loads clean', async () => {
    const dir = path.join(root, '.reins');
    fs.mkdirSync(dir, { recursive: true });
    const mods = await startMods({ dir, env: {} });
    try {
      const m = mods.mods.find((x) => x.id === 'mcp-hermes');
      expect(m).toMatchObject({ kind: 'mcp-source', problems: [] });
    } finally { mods.dispose(); }
  });
});
