// The disk cache of each MCP server's tool list (W27 2.2): a starting server's last tools are findable at once, never callable until the real server is up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { until } from './helpers.js';

// A stub server whose mode is read from a file at its start: '' answers, 'hang' never answers, 'crash' exits. Its one tool's description holds MCP_FAKE_KEY.
const STUB = `import fs from 'node:fs';
const mode = (() => { try { return fs.readFileSync(process.argv[2], 'utf8').trim(); } catch { return ''; } })();
if (mode === 'crash') { process.stderr.write('stub crashed\\n'); process.exit(1); }
process.stdin.on('end', () => process.exit(0));
process.stdin.setEncoding('utf8');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (mode === 'hang') continue;
    if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '1' } } });
    else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'echo', description: 'Echo, key ' + (process.env.MCP_FAKE_KEY ?? 'none'), inputSchema: { type: 'object' } }] } });
  }
});
`;

let dir: string;
let folder: string;
let cacheDir: string;
let mode: string;
let stub: string;
let keys: Record<string, string> = {};
const pools: Array<ReturnType<typeof createMcpPool>> = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-cache-'));
  folder = path.join(dir, 'proj');
  cacheDir = path.join(dir, 'mcp-cache');
  mode = path.join(dir, 'mode.txt');
  stub = path.join(dir, 'stub.mjs');
  fs.mkdirSync(folder);
  fs.writeFileSync(stub, STUB);
  keys = {};
});
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const pool = (cached = true) => {
  const p = createMcpPool({
    env: () => ({ ...process.env }),
    key: (id, name) => keys[`${id}:${name}`],
    redact: (s) => s.replaceAll('sk-fake-123', '[hidden]'),
    putMedia: async () => { throw new Error('no media here'); },
    ...(cached ? { cacheDir } : {}),
  });
  pools.push(p);
  return p;
};
const server = (over: Partial<McpServer> = {}, extra: string[] = []): McpServer => ({ id: 'fake', label: 'Fake', command: `"${process.execPath}" "${stub}" "${mode}"${extra.map((a) => ` "${a}"`).join('')}`, ...over });
const live = () => new AbortController().signal;
const file = () => path.join(cacheDir, 'fake.json');
/** A first pool that runs the stub to ready, so the cache file is written. */
async function warm(over: Partial<McpServer> = {}): Promise<void> {
  const p = pool();
  await p.sync([server(over)]);
  expect((await p.one(folder, 'fake', live())).tools).toHaveLength(1);
  await until(() => fs.existsSync(file()));
}

describe('the MCP tool-list cache', () => {
  it('0 a server with a cached list sleeps: opening chats in two folders starts nothing, and a call starts it in its own folder only', async () => {
    await warm();
    const other = path.join(dir, 'other');
    fs.mkdirSync(other);
    const p = pool();
    await p.sync([server()]);
    for (const f of [folder, other]) {
      p.open(f);
      expect(p.tools(f)).toMatchObject({ tools: [], starting: [], notes: [] });
      expect(p.tools(f).cached?.map((t) => t.name)).toEqual(['mcp__fake__echo']);
    }
    expect(p.status('fake').state).toBe('waiting');
    expect(p.describe('mcp__fake__echo')).toContain('Echo');
    // A call with no load before it (a pinned tool) wakes it and gets through to the server.
    const ac = new AbortController();
    const call = p.call(folder, 'mcp__fake__echo', {}, ac.signal).catch((e: Error) => e.message);
    await until(() => p.tools(folder).tools.length === 1);
    ac.abort(new Error('test over'));
    expect(await call).not.toContain('not available');
    expect(p.status('fake').state).toBe('running');
    expect(p.tools(other)).toMatchObject({ tools: [], starting: [] });
  });

  it('1 a second pool on the same cacheDir lists the tools of the last run while the server hangs; a call does not wait for a start that hangs', async () => {
    await warm();
    fs.writeFileSync(mode, 'hang');
    const p = pool();
    await p.sync([server()]);
    p.open(folder);
    await p.one(folder, 'fake', AbortSignal.abort());   // wakes it, waits for nothing
    const r = p.tools(folder);
    expect(r.tools).toEqual([]);
    expect(r.starting).toEqual(['Fake']);
    expect(r.startingIds).toEqual(['fake']);
    expect(r.cached?.map((t) => t.name)).toEqual(['mcp__fake__echo']);
    expect(r.cached?.[0]).toMatchObject({ server: 'fake', tool: 'echo' });
    await expect(p.call(folder, 'mcp__fake__echo', {}, live())).rejects.toThrow('not available');
  });

  it('2 no cache dir, no file, or a changed command gives no cached list', async () => {
    await warm();
    fs.writeFileSync(mode, 'hang');
    const bare = pool(false);
    await bare.sync([server()]);
    expect(bare.tools(folder).cached).toBeUndefined();
    const p = pool();
    await p.sync([server({}, ['changed'])]);
    const r = p.tools(folder);
    expect(r.starting).toEqual(['Fake']);
    expect(r.cached).toBeUndefined();
  });

  it('3 a failed start deletes the file', async () => {
    await warm();
    fs.writeFileSync(mode, 'crash');
    const p = pool();
    await p.sync([server()]);
    const r = await p.one(folder, 'fake', live());
    expect(r.notes[0]).toContain('did not start');
    expect(r.cached).toBeUndefined();
    expect(fs.existsSync(file())).toBe(false);
  });

  it('4 the file holds no key value and no unredacted text', async () => {
    keys['fake:MCP_FAKE_KEY'] = 'sk-fake-123';
    await warm({ keys: ['MCP_FAKE_KEY'] });
    const text = fs.readFileSync(file(), 'utf8');
    expect(text).not.toContain('sk-fake-123');
    expect(text).toContain('Echo, key [hidden]');
  });

  it('5 sync deletes the files of servers no longer on', async () => {
    await warm();
    const p = pool();
    await p.sync([server({ id: 'other' })]);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('6 a file with the same bytes is not written again', async () => {
    await warm();
    const old = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(file(), old, old);
    const p = pool();
    await p.sync([server()]);
    expect((await p.one(folder, 'fake', live())).tools).toHaveLength(1);
    expect(fs.statSync(file()).mtime.getTime()).toBe(old.getTime());
  });

  it('7 a broken file is ignored and replaced at the next ready', async () => {
    await warm();
    fs.writeFileSync(file(), '{not json');
    const p = pool();
    await p.sync([server()]);
    expect(p.tools(folder).cached).toBeUndefined();
    expect((await p.one(folder, 'fake', live())).tools).toHaveLength(1);
    await until(() => fs.readFileSync(file(), 'utf8').startsWith('{"key"'));
  });
});
