// W66 desktop and CLI finds: an MCP tool list that never ends, `reins mods` words, a damaged home folder, and a sudden stop that explains itself.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli.js';
import { readStop, startTrace } from '../src/last-run.js';
import { openClient } from '../src/mcp/client.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

/** An in-memory MCP server whose `tools/list` pages are made by `page(n)`. */
function pipes(page: (n: number) => object) {
  const stdout = new PassThrough();
  const seen = { lists: 0 };
  const io = {
    stdin: {
      write(s: string) {
        const m = JSON.parse(s);
        if (m.id === undefined) return true;
        const result = m.method === 'tools/list' ? page(++seen.lists) : {};
        // the guard of the test itself: an endless client must fail, not fill the memory
        if (seen.lists < 5000) setImmediate(() => stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n'));
        return true;
      },
      end() {},
      on() {},
    },
    stdout,
    stderr: new PassThrough(),
    on() {},
  };
  return { io, seen };
}

describe('an MCP tool list that does not end', () => {
  it('a repeated nextCursor stops the start with plain words', async () => {
    const { io, seen } = pipes(() => ({ tools: [{ name: 'a' }], nextCursor: 'same' }));
    await expect(openClient(io, AbortSignal.timeout(3000))).rejects.toThrow('The server\'s tool list does not end: it gave the same next page twice.');
    expect(seen.lists).toBe(2);
  });
  it('always new cursors stop after 200 pages', async () => {
    const { io, seen } = pipes((n) => ({ tools: [], nextCursor: `c${n}` }));
    await expect(openClient(io, AbortSignal.timeout(3000))).rejects.toThrow('The server\'s tool list does not end: it has more than 200 pages.');
    expect(seen.lists).toBe(200);
  });
  it('a list of a few pages is read whole', async () => {
    const { io } = pipes((n) => ({ tools: [{ name: `t${n}` }], ...(n < 3 ? { nextCursor: `c${n}` } : {}) }));
    expect((await openClient(io, AbortSignal.timeout(3000))).tools.map((t) => t.name)).toEqual(['t1', 't2', 't3']);
  });
});

describe('reins mods words', () => {
  it('an unknown word or enable|disable|trust gives usage and exit 1; an empty search says so', async () => {
    const home = tmpDir();
    const reins = (argv: string[], stop?: Promise<void>) => {
      const stdout = new PassThrough(), stderr = new PassThrough();
      const said = { out: '', err: '' };
      stdout.on('data', (d) => (said.out += d));
      stderr.on('data', (d) => (said.err += d));
      const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: tmpDir(), ...(stop ? { stop } : {}), env: { ...process.env, REINS_HOME: home, CLAUDE_CONFIG_DIR: path.join(home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
      return { done, said };
    };
    let stop!: () => void;
    const serving = reins(['serve'], new Promise<void>((r) => { stop = r; }));
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 40_000);
    try {
      for (const [word, hint] of [['enable', 'reins mods add <id>'], ['disable', 'reins mods remove <id>'], ['trust', 'in the app']]) {
        const r = reins(['mods', word!, 'ollama']);
        expect(await r.done).toBe(1);
        expect(r.said.err).toContain(`reins mods has no "${word}"`);
        expect(r.said.err).toContain(hint);
        expect(r.said.err).toContain('usage:');
      }
      const nope = reins(['mods', 'zzznope']);
      expect(await nope.done).toBe(1);
      expect(nope.said.err).toContain('No mod matches "zzznope".');
      expect(nope.said.err).toContain('usage:');
      const none = reins(['mods', 'search', 'zzznope']);
      expect(await none.done).toBe(0);
      expect(none.said.err).toContain('No mod matches "zzznope".');
    } finally { stop(); await serving.done; }
  }, 60_000);
});

describe('a damaged home folder', () => {
  it('a damaged reins.db is named, with what to do, and is left as it was', () => {
    const file = path.join(tmpDir(), 'reins.db');
    const bytes = Buffer.from('this is not a database, only words '.repeat(100));
    fs.writeFileSync(file, bytes);
    expect(() => openStore(file)).toThrow(`The database ${file} is damaged (file is not a database). Reins did not delete or change it.`);
    expect(() => openStore(file)).toThrow(/rename it/);
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);
  });
  it.each(['null', '5', '"x"', '[]', '{}', '{"end":5}', '{"end":{}}', '{"alive":"x"}', '{"alive":1e999}'])('last-run.json holding %s gives nothing and does not throw', (text) => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'last-run.json'), text);
    expect(readStop(dir)).toBeUndefined();
  });
});

describe('a sudden stop explains itself', () => {
  const write = (run: object) => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'last-run.json'), JSON.stringify({ pid: 1, start: 1, alive: Date.now(), heapMb: 100, limitMb: 4200, ...run }));
    return dir;
  };
  const time = (at: number) => new Date(at).toLocaleTimeString([], { hourCycle: 'h23' });

  it('little free memory at the last heartbeat points to low memory', () => {
    const alive = Date.now();
    expect(readStop(write({ alive, rssMb: 400, freeMb: 300, totalMb: 32_768 }))!.words)
      .toBe(`no reason was written. At the last heartbeat (${time(alive)}) Reins used 400 MB and the computer had 0.3 of 32.0 GB free, which points to low memory`);
  });
  it('much free memory does not', () => {
    expect(readStop(write({ rssMb: 400, freeMb: 9000, totalMb: 32_768 }))!.words).toContain('had 8.8 of 32.0 GB free, which does not point to low memory');
  });
  it('the trace writes the figures, and the next start logs how the last one ended', () => {
    const dir = write({ alive: Date.now(), rssMb: 400, freeMb: 300, totalMb: 32_768 });
    const t = startTrace(dir, { proc: new EventEmitter() });
    t.stop();
    const run = JSON.parse(fs.readFileSync(path.join(dir, 'last-run.json'), 'utf8'));
    for (const k of ['rssMb', 'freeMb', 'totalMb']) expect(run[k]).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(dir, 'server.log'), 'utf8')).toContain('last run ended: no reason was written. At the last heartbeat');
  });
});
