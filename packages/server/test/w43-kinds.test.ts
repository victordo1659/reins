// W43 T7: the 18 kinds, their groups, and no old kind name left in the bundled mods or the two guides.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { kindIds } from '../src/mods/kinds.js';
import { upgradeManifest } from '../src/mods/aliases.js';
import { Redactor, readSecrets } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { PROBE } from './http-helpers.js';

const GROUPS: Record<string, string[]> = {
  models: ['provider'],
  tools: ['tool', 'command', 'mcp-server', 'hook', 'search', 'media', 'delivery', 'channel'],
  skills: ['skills', 'skill'],
  playbooks: ['test', 'step', 'template', 'goal'],
  reins: ['runner', 'memory', 'scheduler', 'roles'],
};
const EIGHTEEN = Object.values(GROUPS).flat().filter((k) => k !== 'skill');
const OLD = ['block', 'card', 'condition', 'check', 'protocol', 'skill-source', 'agent-style', 'vibe', 'guidance', 'mcp-source'];
const modsDir = new URL('../src/mods/', import.meta.url);
const rm = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } };
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const c of cleanup.splice(0)) await c(); });

async function served(): Promise<Array<{ id: string; group: string }>> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w43-kinds-')));
  const dir = path.join(root, '.reins');
  fs.mkdirSync(dir, { recursive: true });
  const mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store = openStore(':memory:');
  const srv = await startServer({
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

describe('W43 kinds', () => {
  it('kindIds is exactly the 18', () => {
    expect(EIGHTEEN).toHaveLength(18);
    expect([...kindIds()].sort()).toEqual([...EIGHTEEN].sort());
  });

  it('/api/mods serves the 18 plus skill, each in its group, and every group has one', async () => {
    const got = Object.fromEntries((await served()).map((k) => [k.id, k.group]));
    expect(Object.keys(got)).toHaveLength(19);
    for (const [group, ids] of Object.entries(GROUPS)) {
      expect(ids.length, group).toBeGreaterThan(0);
      for (const id of ids) expect(got[id], id).toBe(group);
    }
  });

  it('no bundled mod.json names an old kind or an old provides key', () => {
    const dirs = fs.readdirSync(modsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(new URL(`${d.name}/mod.json`, modsDir)));
    expect(dirs.length).toBeGreaterThan(0);
    for (const d of dirs) {
      const raw = JSON.parse(fs.readFileSync(new URL(`${d.name}/mod.json`, modsDir), 'utf8'));
      expect(OLD, d.name).not.toContain(raw.kind);
      expect('from' in upgradeManifest(raw, () => false), d.name).toBe(false);
    }
  });

  it('README and PACK.md name no old kind as a kind', () => {
    for (const file of ['../src/mods/README.md', '../src/mods/PACK.md']) {
      const text = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(text.length).toBeGreaterThan(0);
      // The "Old kind names" section of the README may list them; the rest may not.
      const body = text.split(/^## Old kind names$/m)[0]!;
      for (const k of OLD) expect(body, `${file} ${k}`).not.toContain(`"kind": "${k}"`);
    }
  });
});
