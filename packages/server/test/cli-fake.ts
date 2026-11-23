// For the tests that run `main` (the terminal commands) in-process: a temp REINS_HOME whose default provider is the fake Messages server,
// behind the real wire and the real loop. T7's one helper; the server-side twin is `bootLoop` in http-helpers.ts.
import fs from 'node:fs';
import path from 'node:path';
import type { Decision, Engine, EngineEvent, ToolRequest } from '@reins/core';
import { makeEngineFrom, startMods } from '../src/engines.js';
import { shellToolName } from '../src/loop/tools.js';
import { setKey } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_PROVIDER, repliesOf, type LoopTurn } from './helpers.js';
import { cleanup, tmpDir } from './http-helpers.js';

const closers: Array<() => Promise<void> | void> = [];
/** For `afterEach`: closes the fake servers, then what `cleanup` closes. */
export async function cleanupAll() {
  for (const f of closers.splice(0).reverse()) await f();
  await cleanup();
}

export interface FakeHome {
  /** The REINS_HOME: the folder that holds `.reins`. */
  home: string;
  /** `<home>/.reins`. */
  dir: string;
  /** An empty temp folder to work in (the `cwd` of a `reins` run). */
  cwd: string;
  /** The fake Messages server: `fake.requests` is what it saw, `fake.push` queues more replies. */
  fake: Awaited<ReturnType<typeof startFakeProvider>>;
  /** What `main` gets as its env. */
  env: NodeJS.ProcessEnv;
}

/**
 * Installs the test provider in `o.home` (a new temp home by default): a user mod on the Messages wire pointed at a fake server, its key,
 * the consent for its address, and `defaultProvider: fake`. Each turn is queued on the fake (`repliesOf`). Nothing reads the machine's own Claude login.
 */
export async function fakeHome(turns: LoopTurn[] = [], o: { home?: string; cwd?: string } = {}): Promise<FakeHome> {
  const home = o.home ?? tmpDir();
  const dir = path.join(home, '.reins');
  const cwd = o.cwd ?? tmpDir();
  const fake = await startFakeProvider();
  closers.push(() => fake.close());
  for (const t of turns) fake.push(...repliesOf(t));
  const modDir = path.join(dir, 'mods', FAKE_PROVIDER);
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
    reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
    auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] },
    defaultModel: 'fake-model', models: [{ id: 'fake-model', context: 200_000, maxOutput: 8_000, price: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 } }],
  }));
  setKey(dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
  const store = openStore(path.join(dir, 'reins.db'));
  try {
    store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
    store.putSetting('defaultProvider', FAKE_PROVIDER);
  } finally { store.close(); }
  // never the real login file or token of the machine running the tests
  return { home, dir, cwd, fake, env: { ...process.env, REINS_HOME: home, CLAUDE_CONFIG_DIR: path.join(home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } };
}

/** What the loop told the model about each tool call so far, in order: the tool results of the last request the fake saw (the history carries every earlier one). */
export function toolResults(f: Pick<FakeHome, 'fake'>): Array<{ text: string; error: boolean }> {
  const last = f.fake.requests.filter((r) => r.path.endsWith('/v1/messages')).at(-1)?.body;
  const blocks: any[] = (Array.isArray(last?.messages) ? last.messages : []).flatMap((m: any) => (Array.isArray(m.content) ? m.content : []));
  return blocks.filter((b) => b.type === 'tool_result').map((b) => ({
    text: typeof b.content === 'string' ? b.content : (Array.isArray(b.content) ? b.content : []).map((c: any) => c.text ?? '').join('\n'),
    error: b.is_error === true,
  }));
}

/** A tool call of the loop that edits a file in the project: under the default policy it goes through with no question. */
export const write = (file: string, content: string): NonNullable<LoopTurn['tools']>[number] => ({ name: 'Write', input: { file_path: file, content } });

/** A tool call of the loop that asks the user: a shell command (the default policy asks before one runs). `command` must work in both shells. */
export const ask = (command = 'echo asked'): NonNullable<LoopTurn['tools']>[number] => ({ name: shellToolName(process.platform), input: { command } });

/**
 * For a test that drives `startRunCli` itself: the `makeEngine` and `subagentEngine` of the test provider, the real loop on the real wire against
 * the fake server (what `reins run` builds, with the consent already given).
 */
export async function loopEngines(f: FakeHome) {
  const mods = await startMods({ dir: f.dir, env: f.env });
  closers.push(() => mods.dispose());
  const engineOf = makeEngineFrom(mods, { env: f.env, home: f.dir }, () => true);
  type Io = { onApprove: (r: ToolRequest) => Promise<Decision>; onLive: (e: EngineEvent) => void };
  const makeEngine = (io: Io): Engine => engineOf({ provider: FAKE_PROVIDER, settings: { maxCallsPerTurn: 0 }, ...io });
  return { makeEngine, subagentEngine: (_s: unknown, io: Io) => ({ engine: makeEngine(io), fullDetail: true }) };
}
