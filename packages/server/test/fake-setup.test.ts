// W5 A1 (P8): the fake engine keeps its log and script out of the session folder, so a restore point never sees them.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fakeSetup, until } from './helpers.js';
import { boot, cleanup } from './http-helpers.js';

afterEach(cleanup);

describe('fakeSetup', () => {
  it('the folder is empty and the script sits in the base beside it', () => {
    const f = fakeSetup([]);
    try {
      expect(fs.readdirSync(f.dir)).toEqual([]);
      expect(path.dirname(f.dir)).toBe(f.base);
      expect(fs.readdirSync(f.base).sort()).toEqual(['.fake-script.json', 'work']);
    } finally {
      fs.rmSync(f.base, { recursive: true, force: true });
    }
  });

  it('a booted session that runs one fake turn leaves no .fake-* name in its folder, and the log is in the base', async () => {
    const w = await boot([{ fixture: 'claude-2.1.281-turns.jsonl', turn: 0 }]);
    const id = await w.session();
    await w.say(id, 'hello');
    await until(() => w.rows(id, 'turn_ended').length === 1);
    expect(fs.readdirSync(w.cwd).filter((n) => n.startsWith('.fake-'))).toEqual([]);
    expect(fs.readdirSync(w.fake.base)).toContain('.fake-log.jsonl');
    expect(w.fake.log().length).toBeGreaterThan(0);
  });
});
