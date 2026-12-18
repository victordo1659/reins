// W42 T1: GET /api/mods serves the merged roles (the server's `rolesOf`), so the app reads them and keeps no copy of the rule.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor, readSecrets } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { PROBE } from './http-helpers.js';

const CATALOG = fileURLToPath(new URL('../catalog/', import.meta.url));
const DEFAULT = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/mods/roles-default/mod.json', import.meta.url)), 'utf8')) as { roles: Array<{ id: string; label: string; for: string }> };

const worlds: Array<{ root: string; srv: Server; store: Store; mods: Mods }> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const w of worlds.splice(0)) {
    await w.srv.close();
    w.store.close();
    w.mods.dispose();
    try { fs.rmSync(w.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ }
  }
});

async function rolesOfWorld(prep?: (dir: string) => void): Promise<Array<{ id: string; label: string; for: string }>> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-roles-route-')));
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('HOME', root);
  const dir = path.join(root, '.reins');
  fs.mkdirSync(dir, { recursive: true });
  prep?.(dir);
  const mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store = openStore(':memory:');
  const srv = await startServer({
    store, dir, mods, env: {}, catalogDir: CATALOG, redactor, send, consent: () => undefined, probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }),
  });
  worlds.push({ root, srv, store, mods });
  const res = await fetch(new URL('/api/mods', srv.url), { headers: { Authorization: `Bearer ${srv.token}` } });
  return ((await res.json()) as { roles: Array<{ id: string; label: string; for: string }> }).roles;
}

describe('GET /api/mods roles', () => {
  it('holds the roles of the roles-default mod, in order, with label and for', async () => {
    expect(await rolesOfWorld()).toEqual(DEFAULT.roles.map(({ id, label, for: f }) => ({ id, label, for: f })));
  });

  it('holds none when the roles mod is off', async () => {
    const roles = await rolesOfWorld((dir) => fs.writeFileSync(path.join(dir, 'disabled-mods.json'), JSON.stringify(['roles-default'])));
    expect(roles).toEqual([]);
  });
});
