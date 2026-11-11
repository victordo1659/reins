// W6 E1: the lean call of the Claude engine. `leanArgs` over a help text, and `open({ lean: true })` against the fake and against stub binaries.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { Policy } from '@reins/core';
import { claudeEngine, leanArgs } from '../src/mods/claude-code-cli/engine.js';
import type { LeanArg } from '../src/mods/types.js';
import { FAKE_CLAUDE, fakeSetup, until } from './helpers.js';

const LEAN: LeanArg[] = [
  { flag: '--strict-mcp-config', need: true },
  { flag: '--setting-sources', value: 'project', need: true },
  { flag: '--no-session-persistence' },
  { flag: '--disable-slash-commands' },
  { flag: '--tools', value: '' },
];
const HELP = [
  'Options:',
  '  --disable-slash-commands              Disable all skills',
  '  --no-session-persistence              Disable session persistence - sessions',
  '  --setting-sources <sources>           Comma-separated list of setting sources',
  '  --strict-mcp-config                   Only use MCP servers from --mcp-config,',
  '  --tools <tools...>                    Specify the list of available tools from',
].join('\n');
const read: Policy = { mode: 'read-only', guards: [], allowShell: false };

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-lean-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

describe('leanArgs', () => {
  it('a help text with all five flags gives the args in manifest order, a value as its own item', () => {
    expect(leanArgs(HELP, LEAN)).toEqual({
      args: ['--strict-mcp-config', '--setting-sources', 'project', '--no-session-persistence', '--disable-slash-commands', '--tools', ''],
    });
  });
  it('without --tools the entry is skipped, no error', () => {
    const r = leanArgs(HELP.replace(/^ {2}--tools.*$/m, ''), LEAN);
    expect(r).toEqual({ args: ['--strict-mcp-config', '--setting-sources', 'project', '--no-session-persistence', '--disable-slash-commands'] });
  });
  it('a missing needed flag blocks the call', () => {
    expect(leanArgs(HELP.replace('--strict-mcp-config', '--strict-x'), LEAN)).toEqual({ missing: ['--strict-mcp-config'] });
    expect(leanArgs(HELP, LEAN)).not.toHaveProperty('missing');
  });
  it('a prefix of another flag does not count', () => {
    expect(leanArgs('  --tools-x <x>   other', [{ flag: '--tools', value: '' }])).toEqual({ args: [] });
    expect(leanArgs('  --tools-x <x>   other', [{ flag: '--tools', need: true }])).toEqual({ missing: ['--tools'] });
    expect(leanArgs('  -t, --tools <tools...>   list', [{ flag: '--tools' }])).toEqual({ args: ['--tools'] });
    expect(leanArgs('--tools', [{ flag: '--tools' }])).toEqual({ args: ['--tools'] });
    expect(leanArgs('  --tools=a', [{ flag: '--tools' }])).toEqual({ args: ['--tools'] });
  });
});

describe('open with lean', () => {
  const open = async (cfg: { hostConfig?: () => Promise<undefined>; bin?: string }, lean: boolean) => {
    const f = fakeSetup([]);
    const e = claudeEngine({ bin: cfg.bin ?? FAKE_CLAUDE, onApprove: async () => ({ behavior: 'deny', message: 'no' }), lean: LEAN, ...(cfg.hostConfig ? { hostConfig: cfg.hostConfig } : {}) });
    const s = await e.open({ cwd: f.dir, policy: () => read, ...(lean ? { lean: true as const } : {}) });
    await until(() => f.log().some((l) => l.kind === 'args'));
    const args: string[] = f.log().find((l) => l.kind === 'args').args;
    await s.close();
    return { args, f };
  };

  it('lean reads no host config', async () => {
    let calls = 0;
    const hostConfig = async () => { calls++; return undefined; };
    const lean = await open({ hostConfig }, true);
    expect(calls).toBe(0);
    expect(lean.args).toContain('--strict-mcp-config');
    expect(lean.args.slice(lean.args.indexOf('--setting-sources'), lean.args.indexOf('--setting-sources') + 2)).toEqual(['--setting-sources', 'project']);
    await open({ hostConfig }, false);
    expect(calls).toBe(1);
  });

  it('without lean the lean flags are not passed', async () => {
    const r = await open({}, false);
    expect(r.args).not.toContain('--strict-mcp-config');
    expect(r.f.log().filter((l) => l.kind === 'help')).toEqual([]);
  });

  it('the help is read once per binary and mtime', async () => {
    // A wrapper of its own, so the module's cache holds no earlier answer for this path.
    const bin = path.join(tmp(), 'claude.mjs');
    fs.writeFileSync(bin, `import ${JSON.stringify(pathToFileURL(FAKE_CLAUDE).href)};\n`);
    const f = fakeSetup([]);
    const e = claudeEngine({ bin, onApprove: async () => ({ behavior: 'deny', message: 'no' }), lean: LEAN });
    for (let i = 0; i < 2; i++) {
      const s = await e.open({ cwd: f.dir, policy: () => read, lean: true });
      await until(() => f.log().filter((l) => l.kind === 'args').length === i + 1);
      await s.close();
    }
    expect(f.log().filter((l) => l.kind === 'help')).toHaveLength(1);
  });

  it('a CLI without a needed flag makes open throw the words', async () => {
    const bin = path.join(tmp(), 'claude.mjs');
    fs.writeFileSync(bin, "if (process.argv.includes('--help')) { console.log('  --tools <tools...>   list'); process.exit(0); }\n");
    const f = fakeSetup([]);
    const e = claudeEngine({ bin, onApprove: async () => ({ behavior: 'deny', message: 'no' }), lean: LEAN });
    await expect(e.open({ cwd: f.dir, policy: () => read, lean: true })).rejects.toThrow('This Claude Code lacks --strict-mcp-config, so Reins does not start a lean call.');
  });
});
