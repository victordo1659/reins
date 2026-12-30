// The disaster guard: a PreToolUse check that refuses a very short list of commands nobody means to run. The refusal goes to the agent as the result
// of its call; a person is never asked. It is a seat belt, not a security wall: a command it cannot read runs, and so does everything off the list.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shellOf } from '../../approve-fence.js';
import type { ModApi } from '../types.js';
import { disasterWords } from './guard.js';

const spellings = (p: string): string[] => { try { return [p, fs.realpathSync.native(p)]; } catch { return [p]; } };
/** The system temp folder, as it is written and as it really is. */
const tempDirs = (): string[] => [os.tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp', '/var/tmp'])].flatMap(spellings);

export default function activate(api: Pick<ModApi, 'registerHook'>): void {
  api.registerHook({
    event: 'PreToolUse',
    check: () => (o) => {
      if (o.tool !== 'Bash' && o.tool !== 'PowerShell') return undefined;
      const input = (o.input ?? {}) as { command?: unknown; workdir?: unknown };
      if (typeof input.command !== 'string') return undefined;
      try {
        const cwd = typeof input.workdir === 'string' && input.workdir ? path.resolve(o.cwd, input.workdir) : o.cwd;
        const block = disasterWords(input.command, { shell: shellOf(o.tool), cwd, platform: process.platform, home: os.homedir(), temp: tempDirs(), sysRoot: process.env.SystemRoot });
        return block === undefined ? undefined : { block };
      } catch {
        return undefined; // a check that throws would block every command, and this guard lets run what it cannot read
      }
    },
  });
}
