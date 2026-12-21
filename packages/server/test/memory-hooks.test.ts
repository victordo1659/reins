// E1: the host config seam of the Knowl backend: what the loop gets for the host `reins` (the agent tools and the guidance), and nothing for another host.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { knowlBackend, WARM_QUERY } from '../src/mods/memory-knowl/index.js';
import type { MemoryBackend, MemoryHost } from '../src/mods/types.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-knowl.mjs', import.meta.url));
const TOOLS = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/knowl-tools-5.28.1.json', import.meta.url)), 'utf8')).tools as unknown[];

const tmps: string[] = [];
const backends: MemoryBackend[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-hk-'))); tmps.push(d); return d; };
afterEach(async () => {
  for (const b of backends.splice(0)) await b.stopAll();
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A host whose spawnNode runs fake-knowl.mjs on the scripted file and records each spawn's arguments. */
function world() {
  const home = tmp();
  const file = path.join(tmp(), 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ version: '5.28.4', tools: TOOLS, answers: {}, warm: WARM_QUERY }));
  const spawns: string[][] = [];
  const host: MemoryHost = {
    home,
    helperEnv: () => ({ ...process.env, FAKE_KNOWL: file }),
    killTree: (pid) => { try { if (pid) process.kill(pid); } catch { /* gone */ } },
    spawnNode: (args, o) => { spawns.push(args.slice(1)); return spawn(process.execPath, [FAKE, ...args.slice(1)], { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true }); },
  };
  const backend = knowlBackend(host);
  backends.push(backend);
  return { backend, spawns };
}
function project() {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.knowl'));
  fs.writeFileSync(path.join(root, '.knowl', 'config.json'), '{}');
  return root;
}

describe('backend hostConfig', () => {
  it('for the host reins: the agent tools with their schemas and the guidance, and no hooks or MCP servers', async () => {
    const w = world();
    const cwd = project();
    await w.backend.start({ cwd }, new AbortController().signal);   // a turn never waits on a starting Knowl (W49)
    const c = (await w.backend.hostConfig!('reins', { cwd }))!;
    expect(c.tools!.length).toBeGreaterThan(0);
    for (const t of c.tools!) expect(t).toMatchObject({ name: expect.any(String), description: expect.any(String), schema: expect.anything() });
    expect(c.guidance).toBeTruthy();
  });
  it('is undefined for another host, the host claude included', async () => {
    const w = world();
    expect(await w.backend.hostConfig!('other', { cwd: project() })).toBeUndefined();
    expect(await w.backend.hostConfig!('claude', { cwd: project() })).toBeUndefined();
    expect(w.spawns).toEqual([]);
  });
});
