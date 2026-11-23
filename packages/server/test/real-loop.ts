// The engine the by-hand real tests (REINS_E2E=1, REINS_LIVE=1) run: the real loop on `claude-sub`, on the real login of the machine
// (Reins' own login in the home, then CLAUDE_CODE_OAUTH_TOKEN, then Claude Code's file). Never used by a test that runs in CI.
import os from 'node:os';
import path from 'node:path';
import { makeEngineFrom, probeFrom, startMods } from '../src/engines.js';

export const REAL_PROVIDER = 'claude-sub';

/** The Reins home as `cli.ts` finds it, the mods loaded from it, and the factory and probe over them. The caller disposes `mods`. */
export async function realLoop(env: NodeJS.ProcessEnv = process.env) {
  const dir = path.join(env.REINS_HOME ?? os.homedir(), '.reins');
  const mods = await startMods({ dir, env });
  const host = { env, home: dir };
  return { dir, mods, makeEngine: makeEngineFrom(mods, host), probe: (id: string) => probeFrom(mods, id, host) };
}
