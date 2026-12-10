// W35 K0a1: trust for a `media` row follows its format (spec D1): a user `http` row loads with no question, a user `command` row waits for trust, in the
// list and in the import preview. The key route keeps a media row's key as `<id>:<NAME>`. The real loader on a temp Reins folder; no network, no real key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import { deleteKey, importPreview, putKey, type ModEnv } from '../src/mods/actions.js';
import { readSecrets } from '../src/secrets.js';
import type { Mods } from '../src/mods/types.js';

const KEY = 'sk-test-0123456789abcdef';
const cleanup: Array<() => void> = [];
afterEach(() => { for (const c of cleanup.splice(0)) c(); });

const manifest = (id: string, over: Record<string, unknown>) => ({
  reins: 1, id, kind: 'media', version: '1.0.0', label: id, description: 'Test row.', order: 50, does: 'speech', ...over,
});
const httpRow = (id: string) => manifest(id, {
  format: 'http', url: 'https://api.test/v1/speech', keys: [{ env: 'TEST_API_KEY' }], headers: { Authorization: 'Bearer {key}' }, body: '{"text":"{text}"}', answer: { type: 'bytes' },
});
const commandRow = (id: string) => manifest(id, { format: 'command', program: 'edge-tts', args: ['-f', '{textFile}', '--write-media', '{out}'], output: 'file', ext: 'mp3' });
const text = (m: unknown) => JSON.stringify(m, null, 2);

async function boot(rows: Array<Record<string, unknown>> = []) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-media-kind-')));
  const dir = path.join(root, '.reins');
  for (const r of rows) {
    fs.mkdirSync(path.join(dir, 'mods', String(r.id)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mods', String(r.id), 'mod.json'), text(r));
  }
  fs.mkdirSync(dir, { recursive: true });
  const mods: Mods = await startMods({ dir, env: {} });
  cleanup.push(() => { mods.dispose(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const env: ModEnv = {
    home: dir, catalogDir: path.join(root, 'no-catalog'), mods, consent: { has: () => false, grant: () => {}, revoke: () => {} },
    send: async () => new Response(''), env: {}, redact: (t: string) => t, holdsSecret: (t: string) => t.includes(KEY),
  };
  return { dir, mods, env };
}
const file = (files: Record<string, string>) => ({ reinsMod: 1, files });

describe('trust of a user media row follows its format', () => {
  it('an http row loads with no trust question; a command row waits for trust', async () => {
    const w = await boot([httpRow('say-http'), commandRow('say-cmd')]);
    const http = w.mods.mods.find((m) => m.id === 'say-http')!;
    const cmd = w.mods.mods.find((m) => m.id === 'say-cmd')!;
    expect([http.problems, http.hasCode]).toEqual([[], false]);
    expect(cmd.hasCode).toBe(true);
    expect(cmd.trusted).toBe(false);
    expect(cmd.problems.join(' ')).toContain('needs trust');
  });

  it('the import preview of a command row has a hash and trust lines; an http row has neither', async () => {
    const w = await boot();
    const cmd = (importPreview(w.env, file({ 'mod.json': text(commandRow('say-cmd')) })).body as { summary: Record<string, any> }).summary;
    expect(cmd).toMatchObject({ id: 'say-cmd', hasCode: true, trusted: false });
    expect(cmd.hash).toMatch(/^[0-9a-f]{16,}$/);
    expect(cmd.trustLines).toEqual(['Runs: edge-tts -f {textFile} --write-media {out}']);
    const http = (importPreview(w.env, file({ 'mod.json': text(httpRow('say-http')) })).body as { summary: Record<string, any> }).summary;
    expect(http).toMatchObject({ id: 'say-http', hasCode: false });
    expect(http.hash).toBeUndefined();
    expect(http.trustLines).toBeUndefined();
  });
});

describe('the key route takes a media row as a search row', () => {
  it('PUT stores <id>:<NAME>; DELETE clears it', async () => {
    const w = await boot([httpRow('image-openai')]);
    const put = await putKey(w.env, 'image-openai', { key: KEY });
    expect([put.status, put.body]).toEqual([200, { ok: true, keyStatus: { state: 'set' } }]);
    expect(readSecrets(w.dir).has('image-openai:TEST_API_KEY')).toBe(true);
    const bad = await putKey(w.env, 'image-openai', { key: KEY, env: 'OTHER' });
    expect(bad.status).toBe(400);
    const del = await deleteKey(w.env, 'image-openai');
    expect(del.status).toBe(200);
    expect(readSecrets(w.dir).has('image-openai:TEST_API_KEY')).toBe(false);
  });
});
