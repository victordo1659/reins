// The bench MCP servers, one JSON per server in bench/servers/ (the file name is the server id, which is the slug of its label).
// A JSON with `fake: [flags]` runs packages/server/test/fixtures/mcp-fake.mjs with those flags (the noise servers); every other JSON runs fixture-server.mjs on itself.
// Every world installs all of them. setup.mjs turns `{ id, label, command, args }` into each harness's own config form.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, '..', 'servers');
const FAKE = path.join(HERE, '..', '..', 'packages', 'server', 'test', 'fixtures', 'mcp-fake.mjs');

/** @returns {{ id: string, label: string, command: string, args: string[] }[]} */
export function servers() {
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const id = f.slice(0, -5);
    const cfg = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    return { id, label: cfg.label, command: process.execPath, args: cfg.fake ? [FAKE, ...cfg.fake] : [path.join(DIR, 'fixture-server.mjs'), path.join(DIR, f)] };
  });
}
