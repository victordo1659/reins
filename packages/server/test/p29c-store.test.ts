// Milestone P, Task 29 phase C (S7): the store leaves a session's engine id as it is at open (the old rename of `claude` is gone).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore } from '../src/store.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const dbFile = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-p29c-store-'));
  dirs.push(d);
  return path.join(d, 'reins.db');
};

describe('the store at open', () => {
  it('moves no engine id at open: an old CLI session keeps its id (both old ids are retired, so the session reads as gone)', () => {
    const file = dbFile();
    const a = openStore(file);
    a.createSession({ id: 'old', cwd: 'C:\\work', engine: 'claude', model: 'm', title: 'kept' });
    a.updateSession('old', { engineSessionId: 'cli-session-1' });
    a.createSession({ id: 'cli', cwd: 'C:\\work', engine: 'claude-code' });
    a.createSession({ id: 'other', cwd: 'C:\\work', engine: 'deepseek' });
    a.close();

    const b = openStore(file);
    const get = (id: string) => b.getSession(id)!;
    expect(get('old')).toMatchObject({ engine: 'claude', engineSessionId: 'cli-session-1', model: 'm', title: 'kept', cwd: 'C:\\work' });
    expect(get('cli').engine).toBe('claude-code');
    expect(get('other').engine).toBe('deepseek');
    b.close();
  });

  it('an empty store opens', () => {
    const s = openStore(dbFile());
    expect(s.listSessions()).toEqual([]);
    s.close();
  });
});
