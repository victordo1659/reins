// The real loop on the real Messages wire against the fake Messages server, for a test that builds its own server (it needs options `bootLoop` does not take:
// its own env, `autoMemory`). Same wiring as `bootLoop`: the test provider is a user mod in `dir`, with a key and its consent, and the default.
import fs from 'node:fs';
import path from 'node:path';
import { makeEngineFrom, startMods } from '../src/engines.js';
import type { Mods } from '../src/mods/types.js';
import { setKey } from '../src/secrets.js';
import type { MakeEngine } from '../src/session.js';
import type { Store } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_PROVIDER, repliesOf, type LoopTurn } from './helpers.js';

export interface FakeLoop {
  /** The fake server: `push` more replies, `requests` is what it saw. */
  fake: Awaited<ReturnType<typeof startFakeProvider>>;
  mods: Mods;
  makeEngine: MakeEngine;
  /** Closes the mods and the fake server. */
  close: () => Promise<void>;
}

export async function fakeLoop(o: { dir: string; store: Store; env: NodeJS.ProcessEnv; turns: LoopTurn[] }): Promise<FakeLoop> {
  const fake = await startFakeProvider();
  for (const t of o.turns) fake.push(...repliesOf(t));
  const modDir = path.join(o.dir, 'mods', FAKE_PROVIDER);
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
    reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
    auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] },
    defaultModel: 'fake-model', models: [{ id: 'fake-model', context: 200_000, maxOutput: 8_000, price: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 } }],
  }));
  setKey(o.dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
  o.store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
  o.store.putSetting('defaultProvider', FAKE_PROVIDER);
  const mods = await startMods({ dir: o.dir, env: {} });
  const makeEngine = makeEngineFrom(mods, { env: o.env, home: o.dir }, (id, origin) => o.store.hasConsent(id, origin));
  return { fake, mods, makeEngine, close: async () => { await mods.dispose(); await fake.close(); } };
}
