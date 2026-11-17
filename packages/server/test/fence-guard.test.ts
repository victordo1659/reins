// W12 orchestrator fix: the fence's command list is enforced in the guard (checkTool), not only at the approval card.
// Found live: Claude Code's acceptEdits ran `Remove-Item` under `reins --yes` without asking, so the card-side fence never saw it.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkTool } from '@reins/core';
import { DENY_CHAT } from '../src/approve-fence.js';
import { openSession } from '../src/session.js';
import { openStore } from '../src/store.js';
import { testEngine } from './test-engine.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-fguard-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ } } });

/** A chat on the test engine; `seen` holds what the guard said, during the job, for each command of `probe`. */
function chat(probe: Array<[string, string]>) {
  const store = openStore(':memory:');
  const t = testEngine([{ fixture: 'claude-2.1.281-turns.jsonl', turn: 0 }]);
  const cwd = tmp();
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-code' });
  const seen: Array<string | null> = [];
  const s = openSession({
    store, folderTrust: t.folderTrust, dir: tmp(),
    makeEngine: (o) => {
      const e = t.makeEngine(o);
      const open = e.open.bind(e);
      e.open = (opts) => { for (const [tool, command] of probe) seen.push(checkTool(opts.policy(), tool, { command }, cwd)); return open(opts); };
      return e;
    },
  }, row, true);
  return { s, seen };
}

describe('the fence in the guard', () => {
  it('--yes: an off-list shell command is blocked before it runs; a listed one passes', async () => {
    const x = chat([['PowerShell', 'Remove-Item notes.txt'], ['Bash', 'Remove-Item notes.txt'], ['PowerShell', 'npm run lint'], ['Bash', 'npm run lint']]);
    expect(x.s.settings({ approve: 'fence' })).toEqual({ ok: true });
    x.s.message('go');
    await x.s.idle();
    const no = `Blocked by Reins: ${DENY_CHAT.slice(2)}`;
    expect(x.seen).toEqual([no, no, null, null]);
  });
  it('no fence: the same command passes the guard (the card decides, as before)', async () => {
    const x = chat([['PowerShell', 'Remove-Item notes.txt']]);
    x.s.message('go');
    await x.s.idle();
    expect(x.seen).toEqual([null]);
  });
});
