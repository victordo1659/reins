// The generic MCP client against the fake stdio server (fixtures/mcp-fake.mjs).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openClient, ToolError } from '../src/mcp/client.js';
import { openClient as openKnowl } from '../src/mods/memory-knowl/client.js';
import { until } from './helpers.js';

const FAKE = path.join(import.meta.dirname, 'fixtures', 'mcp-fake.mjs');
let dir: string;
const kids: ChildProcessWithoutNullStreams[] = [];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-client-')); });
afterEach(async () => {
  await Promise.all(kids.splice(0).map((k) => (k.exitCode !== null || k.signalCode !== null ? undefined : new Promise<void>((res) => { k.once('close', () => res()); k.kill(); }))));
  fs.rmSync(dir, { recursive: true, force: true });
});
const logFile = () => path.join(dir, 'log.txt');
const log = () => (fs.existsSync(logFile()) ? fs.readFileSync(logFile(), 'utf8') : '');
const server = (...flags: string[]) => {
  const child = spawn(process.execPath, [FAKE, ...flags], { env: { ...process.env, MCP_FAKE_LOG: logFile(), MCP_FAKE_FILE: path.join(dir, 'cancelled.txt'), MCP_FAKE_KEY: 'sk-fake-123' }, stdio: 'pipe', windowsHide: true });
  kids.push(child);
  return child;
};
const open = (flags: string[] = [], words?: { stopped?: string; refused?: string }) => openClient(server(...flags), AbortSignal.timeout(20_000), words);
const names = (c: { tools: Array<{ name: string }> }) => c.tools.map((t) => t.name);

describe('the generic MCP client', () => {
  it('1 handshake and list: the tools, the server version', async () => {
    const c = await open();
    expect(names(c)).toEqual(['echo', 'slow', 'spawn', 'fail', 'big', 'data']);
    expect(c.serverVersion).toBe('1.0.0');
    const a = await c.call('echo', { text: 'hi' });
    expect(a.content[0]!.text).toBe('echo {"text":"hi"} key=sk-fake-123');
  });

  it('2 --pages gives every tool, none lost', async () => {
    const c = await open(['--pages']);
    expect(names(c)).toEqual(['echo', 'slow', 'spawn', 'fail', 'big', 'data']);
  });

  it('3 a ping from the server is answered {} and the call still gets its answer', async () => {
    const c = await open(['--ping']);
    const a = await c.call('echo', { text: 'p' });
    expect(a.content[0]!.text).toContain('"text":"p"');
    await until(() => log().includes('answer {"jsonrpc":"2.0","id":"ping-'));
    expect(log()).toContain('"id":"ping-1","result":{}');
  });

  it('4 any other request from the server gets -32601', async () => {
    const c = await open(['--unknown']);
    await c.call('echo', {});
    await until(() => log().includes('answer '));
    expect(log()).toContain('"id":"unknown-1","error":{"code":-32601');
  });

  it('5 a line over the limit fails only its call; the next call works and the child lives', async () => {
    const child = server();
    const c = await openClient(child, AbortSignal.timeout(20_000), {}, 4 * 1024 * 1024); // `big` is 5 MB: over this limit, far under the real one
    await expect(c.call('big', {})).rejects.toThrow('too long');
    const a = await c.call('echo', { text: 'after' });
    expect(a.content[0]!.text).toContain('"text":"after"');
    expect(child.exitCode).toBeNull();
  });

  it('6 an abort sends notifications/cancelled and ends the wait', async () => {
    const c = await open();
    const ac = new AbortController();
    const p = c.call('slow', {}, ac.signal);
    ac.abort(new Error('Stopped.'));
    await expect(p).rejects.toThrow('Stopped.');
    await until(() => fs.existsSync(path.join(dir, 'cancelled.txt')));
    expect(log()).toContain('notifications/cancelled');
  });

  it('7 an abort during initialize sends no cancel', async () => {
    const ac = new AbortController();
    const p = openClient(server('--hang-init'), ac.signal);
    await until(() => log().includes('initialize'));
    ac.abort(new Error('Stopped.'));
    await expect(p).rejects.toThrow('Stopped.');
    await new Promise((r) => setTimeout(r, 200));
    expect(log()).not.toContain('notifications/cancelled');
  });

  it('8 a closed child fails every call with the given words; the default words are neutral', async () => {
    const mine = await open([], { stopped: 'Mine stopped.' });
    const slowCall = mine.call('slow', {});
    mine.close();
    await expect(slowCall).rejects.toThrow('Mine stopped.');
    await mine.exited;
    await expect(mine.call('echo', {})).rejects.toThrow('Mine stopped.');
    const plain = await open();
    plain.close();
    await plain.exited;
    const err = await plain.call('echo', {}).catch((e) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toBe('The server stopped while answering.');
  });

  it('9 stderrTail holds what the server wrote; a start that fails carries it', async () => {
    const err = await open(['--crash']).catch((e) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toBe('The server stopped while answering.');
    expect(err.stderrTail).toContain('fake server crashed on purpose');
  });

  it('10 an error answer from the server is a ToolError with its first line', async () => {
    const c = await open();
    const e = await c.call('nope', {}).catch((x) => x);
    expect(e).toBeInstanceOf(ToolError);
    expect(e.message).toBe('no tool nope');
  });

  it('11 the Knowl wrapper keeps the memory words', async () => {
    const c = await openKnowl(server(), AbortSignal.timeout(20_000));
    c.close();
    await c.exited;
    await expect(c.call('echo', {})).rejects.toThrow('Memory stopped while answering.');
  });
});
