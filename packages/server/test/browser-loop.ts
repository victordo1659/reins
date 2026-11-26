// A server for the browser tests whose sessions run the real loop on the real Messages wire against the fake Messages server.
// It is `bootLoop` (http-helpers.ts) plus the extra server options a browser test needs (the built app, a catalog folder, a folder picker).
import fs from 'node:fs';
import path from 'node:path';
import { makeEngineFrom, startMods } from '../src/engines.js';
import type { LoadedMod, ProviderManifest } from '../src/mods/types.js';
import { startServer, type ServerOptions } from '../src/server.js';
import { setKey } from '../src/secrets.js';
import { openStore, type Store } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_PROVIDER, repliesOf, type LoopTurn } from './helpers.js';
import { idleMachine, PROBE, tmpDir, cleanup } from './http-helpers.js';

/** The id of the shipped Claude provider (a bundled mod: its address needs no consent). */
export const CLAUDE_SUB = 'claude-sub';

export interface BrowserLoopOptions {
  /** More server options (`appDir`, `catalogDir`, `pickFolder`, `memory`...); they win over the defaults here. */
  server?: Partial<ServerOptions>;
  /** The models the test provider lists (the first is its default). */
  models?: string[];
  store?: Store;
  /** The Reins home; none = a temp folder. */
  dir?: string;
  /** Skip the test provider: the home has no key, no consent and no default, as a first run. */
  noProvider?: boolean;
  /**
   * Use the shipped Claude provider (its real manifest, models and prices) with only its address changed to the fake: `'key'` saves a key for it,
   * so it is ready; `'none'` leaves it with no key and no login (`CLAUDE_CONFIG_DIR` is an empty folder).
   */
  claudeSub?: 'key' | 'none';
  /** The bundled provider `claudeSub` uses (default `claude-sub`); a provider with a model list gets that address on the fake too. */
  sub?: string;
  /** Runs once the home exists, before the mods are read (a test writes a mod or a login file there); `fakeUrl` is the fake Messages server. */
  prep?: (home: string, fakeUrl: string) => void;
  /** The server's env (default: this process's, with no Claude login of the machine). */
  env?: NodeJS.ProcessEnv;
}

/** Closes with `cleanup()` of http-helpers (call it from `afterAll`), or with `close()` for a test that wants it sooner. */
export async function browserLoop(turns: LoopTurn[] = [], o: BrowserLoopOptions = {}) {
  const dir = o.dir ?? tmpDir();
  const cwd = tmpDir();
  const store = o.store ?? openStore(':memory:');
  const fake = await startFakeProvider();
  for (const t of turns) fake.push(...repliesOf(t));
  const models = o.models ?? ['fake-model'];
  const price = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 };
  if (!o.noProvider && !o.claudeSub) {
    const modDir = path.join(dir, 'mods', FAKE_PROVIDER);
    fs.mkdirSync(modDir, { recursive: true });
    fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
      reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
      auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] },
      defaultModel: models[0], models: models.map((id) => ({ id, context: 200_000, maxOutput: 8_000, price })),
    }));
    setKey(dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
    store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
    store.putSetting('defaultProvider', FAKE_PROVIDER);
  }
  o.prep?.(dir, fake.url);
  const env = o.env ?? { ...process.env, CLAUDE_CONFIG_DIR: dir, CODEX_HOME: dir, CLAUDE_CODE_OAUTH_TOKEN: '' }; // never the real login file or token of the machine running the tests
  const mods = await startMods({ dir, env });
  const sub = o.sub ?? CLAUDE_SUB;
  if (o.claudeSub) {
    const manifest = mods.registry.get<LoadedMod>('provider', sub)!.manifest as ProviderManifest; // the registry hands the same object to every reader
    manifest.baseUrl = fake.url;
    if (manifest.modelsUrl) manifest.modelsUrl = `${fake.url}/codex/models`; // `send` refuses a list on another origin than the wire's
    if (o.claudeSub === 'key') setKey(dir, sub, 'sk-test-0123456789abcdef');
  }
  const host = { env, home: dir };
  const srv = await startServer({
    store, dir, mods, env,
    probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
    machine: idleMachine,
    ...o.server,
  });
  const close = async () => { await srv.close(); await mods.dispose(); await fake.close(); try { store.close(); } catch { /* closed by the test */ } };
  return { srv, store, dir, cwd, fake, close, engine: o.claudeSub ? sub : FAKE_PROVIDER };
}

export { cleanup };
