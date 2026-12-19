// W42 T8: `GET /api/mods` says which of the five groups each kind is in. A real server over HTTP on a temp Reins folder. No network.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor, readSecrets } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { PROBE } from './http-helpers.js';

const TABLE: Record<string, string> = {
  provider: 'models', protocol: 'models',
  tool: 'tools', 'mcp-source': 'tools', search: 'tools', media: 'tools', channel: 'tools', delivery: 'tools', command: 'tools', 'mcp-server': 'tools', hook: 'tools',
  'skill-source': 'skills', guidance: 'skills', 'agent-style': 'skills', vibe: 'skills', skill: 'skills',
  template: 'playbooks', block: 'playbooks', condition: 'playbooks', check: 'playbooks', card: 'playbooks', goal: 'playbooks',
  memory: 'reins', scheduler: 'reins', roles: 'reins', runner: 'reins',
  // The final ids (W43). The old ids above go in W1 and W2; T7 drops them and makes the match exact.
  test: 'playbooks', step: 'playbooks', skills: 'skills',
};
const rm = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } };
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of cleanup.splice(0)) await c(); });

async function kinds(): Promise<Array<{ id: string; group: string }>> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-kind-groups-')));
  const dir = path.join(root, '.reins');
  fs.mkdirSync(dir, { recursive: true });
  const mods: Mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store: Store = openStore(':memory:');
  const srv: Server = await startServer({
    store, dir, mods, env: {}, catalogDir: path.join(root, 'no-catalog'), redactor, send, consent: () => undefined, probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }),
  });
  cleanup.push(async () => { await srv.close(); store.close(); mods.dispose(); rm(root); });
  const text = await new Promise<string>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/api/mods', method: 'GET', agent: false, headers: { authorization: `Bearer ${srv.token}` } }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (t += d));
      res.on('end', () => resolve(t));
    });
    req.on('error', reject);
    req.end();
  });
  return JSON.parse(text).kinds;
}

describe('the kind groups', () => {
  it('every kind says one of the five groups', async () => {
    const list = await kinds();
    expect(list.length).toBeGreaterThan(20);
    for (const k of list) expect(['models', 'tools', 'skills', 'playbooks', 'reins'], k.id).toContain(k.group);
  });

  it('each kind is in the group the table gives it', async () => {
    const got = Object.fromEntries((await kinds()).map((k) => [k.id, k.group]));
    expect(Object.keys(got).length).toBeGreaterThan(20);
    for (const k of Object.keys(got)) expect(got[k], k).toBe(TABLE[k]);
  });
});