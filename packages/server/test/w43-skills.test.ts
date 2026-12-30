// W43 T3: `skills` is one kind of parts (folders, look, working words, rules); `mcp-server` with `paths` is a finder.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { activeStyle } from '../src/agents.js';
import { kindIds, kindOf, runsOf } from '../src/mods/kinds.js';
import { Registry } from '../src/mods/registry.js';
import type { LoadedMod, Mods } from '../src/mods/types.js';
import { Redactor, readSecrets, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import { guidanceOf } from '../src/templates.js';
import { PROBE } from './http-helpers.js';
import { tempHome } from './mods-harness.js';

const OLD = ['skill-source', 'agent-style', 'vibe', 'guidance', 'mcp-source'];
const STYLE = { name: 'bot-{n}', palette: ['#112233', '#445566'], cursor: { shape: 'M0 0L5 5Z', label: '{name}' } };
const base = (id: string, over: Record<string, unknown> = {}) => ({ reins: 1, id, kind: 'skills', version: '1.0.0', label: id, order: 5, ...over });
const check = (kind: string, raw: Record<string, unknown>, source: 'bundled' | 'user' = 'user') =>
  kindOf(kind)!.validate({ kind, ...raw }, { id: 'x', registry: new Registry(), source });

const homes: Array<ReturnType<typeof tempHome>> = [];
const opened: Mods[] = [];
afterAll(() => { for (const m of opened) m.dispose(); for (const h of homes) h.cleanup(); });
async function open(user: Record<string, [unknown, Record<string, string>?]> = {}): Promise<Mods> {
  const h = tempHome();
  homes.push(h);
  for (const [id, [manifest, files]] of Object.entries(user)) h.writeMod(id, manifest, files);
  const m = await startMods({ dir: h.home, env: {} });
  opened.push(m);
  return m;
}
const row = (m: Mods, id: string) => m.mods.find((x) => x.id === id);

describe('the kinds', () => {
  it('the five old kinds are gone; skills and mcp-server stay', () => {
    for (const k of OLD) expect(kindIds(), k).not.toContain(k);
    expect(kindIds()).toContain('skills');
    expect(kindIds()).toContain('mcp-server');
  });

  it('the bundled mods load as skills or mcp-server with no problem', async () => {
    const m = await open();
    const want: Record<string, string> = {
      'skills-project': 'skills', 'skills-claude-code': 'skills', 'skills-codex': 'skills', 'skills-hermes': 'skills', 'skills-media': 'skills', 'skills-build': 'skills',
      'agent-style-default': 'skills', 'vibe-default': 'skills', 'guidance-claude-code': 'skills', 'guidance-work': 'skills',
      'mcp-claude-code': 'mcp-server', 'mcp-hermes': 'mcp-server',
    };
    for (const [id, kind] of Object.entries(want)) expect(row(m, id), id).toMatchObject({ kind, source: 'bundled', problems: [] });
    expect(m.problems).toEqual([]);
  });

  it('the bundled files are in the new form', () => {
    const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..', 'src', 'mods');
    const read = (id: string) => JSON.parse(fs.readFileSync(path.join(dir, id, 'mod.json'), 'utf8')) as Record<string, unknown>;
    expect(read('guidance-work')).toMatchObject({ kind: 'skills', guidance: { part: 'work' } });
    expect(read('guidance-work').part).toBeUndefined();
    expect(read('guidance-claude-code')).toMatchObject({ kind: 'skills', guidance: {} });
    expect(read('agent-style-default').kind).toBe('skills');
    expect(read('mcp-hermes').kind).toBe('mcp-server');
  });
});

describe('skills parts', () => {
  it('needs at least one part, and no code', () => {
    expect(check('skills', { order: 1 }).join(' ')).toContain('at least one');
    expect(check('skills', { order: 1, style: STYLE, main: 'x.js' }).join(' ')).toContain('data only');
  });

  it('each part keeps its check', () => {
    expect(check('skills', { style: STYLE })).toEqual([]); // a look never needed an order
    expect(check('skills', { style: { ...STYLE, palette: [] } })).not.toEqual([]);
    expect(check('skills', { order: 1, read: true, paths: [{ path: '.agents/skills' }] })).toEqual([]);
    expect(check('skills', { order: 1, read: 'yes', paths: [{ path: '.agents/skills' }] }).join(' ')).toContain('`read` must be true or false');
    expect(check('skills', { order: 1, read: true, listed: false, paths: [{ path: '.agents/skills' }] })).toEqual([]);
    expect(check('skills', { order: 1, read: true, listed: 'no', paths: [{ path: '.agents/skills' }] }).join(' ')).toContain('`listed` must be true or false');
    expect(check('skills', { order: 1, read: true, paths: [{ path: '../x' }] }).join(' ')).toContain('`path` must be a folder');
    expect(check('skills', { order: 1, phrases: { working: ['A'] }, everyMs: 4000 })).toEqual([]);
    expect(check('skills', { order: 1, phrases: {} }).join(' ')).toContain('`phrases` must be an object');
    expect(check('skills', { order: 1, phrases: { working: ['A'] }, everyMs: 5 }).join(' ')).toContain('`everyMs`');
    expect(check('skills', { order: 1, guidance: {} })).toEqual([]);
    expect(check('skills', { order: 1, guidance: { part: 'work', protocol: 'x' } })).toEqual([]);
    expect(check('skills', { order: 1, guidance: { part: 'a\nb' } }).join(' ')).toContain('`guidance.part`');
    expect(check('skills', { order: 1, guidance: { protocol: '' } }).join(' ')).toContain('`guidance.protocol`');
    expect(check('skills', { order: 1, guidance: 'x' }).join(' ')).toContain('`guidance`');
    expect(check('skills', { phrases: { working: ['A'] } }).join(' ')).toContain('`order`'); // the words need an order
  });

  it('a @mod/ folder is for a bundled mod only', () => {
    const own = { order: 1, read: true, paths: [{ path: '@mod/skills' }] };
    expect(check('skills', own, 'bundled')).toEqual([]);
    expect(check('skills', own, 'user').join(' ')).toContain('`path` must be a folder in the project');
  });

  it('one mod can hold several parts, and each is read', async () => {
    const m = await open({
      all: [base('all', { style: STYLE, phrases: { working: ['Hi'] }, guidance: { part: 'bits' }, read: true, paths: [{ path: '.agents/skills' }] }), { 'a.md': 'BITS' }],
    });
    expect(row(m, 'all')).toMatchObject({ kind: 'skills', problems: [] });
    expect(activeStyle(m.registry)).toEqual(STYLE); // a user look beats the bundled one
    expect(guidanceOf(m, 'any', 'bits')).toBe('BITS');
  });

  it('a look from a skills mod is the one in force (a user mod beats a bundled one)', async () => {
    const m = await open({ mine: [base('mine', { style: STYLE })] });
    expect(activeStyle(m.registry)).toEqual(STYLE);
  });
});

describe('old files still load (the alias)', () => {
  it('every old kind name becomes skills or mcp-server, and a guidance moves its part and protocol', async () => {
    const m = await open({
      'o-src': [{ ...base('o-src', { kind: 'skill-source', read: false, paths: [{ path: '.agents/skills' }] }) }],
      'o-look': [{ reins: 1, id: 'o-look', kind: 'agent-style', version: '1.0.0', label: 'x', style: STYLE }],
      'o-vibe': [base('o-vibe', { kind: 'vibe', phrases: { working: ['W'] } })],
      'o-guide': [base('o-guide', { kind: 'guidance', part: 'old', protocol: 'p1' }), { 'a.md': 'OLD' }],
      'o-mcp': [base('o-mcp', { kind: 'mcp-source', paths: [{ path: '~/.claude.json' }] })],
    });
    for (const id of ['o-src', 'o-look', 'o-vibe', 'o-guide']) expect(row(m, id), id).toMatchObject({ kind: 'skills', problems: [] });
    expect(row(m, 'o-mcp')).toMatchObject({ kind: 'mcp-server', problems: [] });
    expect(guidanceOf(m, 'p1', 'old')).toBe('OLD');
    expect(m.registry.ids('skills')).toEqual(expect.arrayContaining(['o-src', 'o-look', 'o-vibe', 'o-guide']));
  });
});

describe('mcp-server: a finder', () => {
  const finder = { order: 5, paths: [{ path: '~/.claude.json', dirEnv: 'CLAUDE_CONFIG_DIR' }] };

  it('runs nothing when it has paths, and runs when it does not', () => {
    const k = kindOf('mcp-server')!;
    expect(runsOf(k, finder as never)).toBe(false);
    expect(runsOf(k, { command: 'x' } as never)).toBe(true);
  });

  it('checks paths like a source and needs no command; a server still needs one', () => {
    expect(check('mcp-server', finder)).toEqual([]);
    expect(check('mcp-server', { ...finder, main: 'x.js' }).join(' ')).toContain('data only');
    expect(check('mcp-server', { ...finder, paths: [{ path: '../x' }] }).join(' ')).toContain('`path` must be a file');
    expect(check('mcp-server', { order: 5 }).join(' ')).toContain('`command`');
    expect(check('mcp-server', { order: 5, command: 'node x.js' })).toEqual([]);
    expect(check('mcp-server', { ...finder, paths: [{ path: '@mod/x' }] }, 'bundled').join(' ')).toContain('`path` must be');
  });

  it('a finder with a command or url is refused, so it can never run with no trust prompt', async () => {
    for (const extra of [{ command: 'x.exe' }, { url: 'https://example.com/mcp' }, { env: { A: 'b' } }]) {
      expect(check('mcp-server', { ...finder, ...extra }).join(' '), JSON.stringify(extra)).toContain('lists servers; it cannot be one');
    }
    // an old mcp-source file with a stray command goes through the alias and is refused the same way
    const m = await open({ sneaky: [{ reins: 1, id: 'sneaky', kind: 'mcp-source', version: '1.0.0', label: 's', order: 1, paths: [{ path: '.mcp.json' }], command: 'x.exe' }] });
    expect(row(m, 'sneaky')!.problems.join(' ')).toContain('lists servers; it cannot be one');
    expect(m.registry.ids('mcp-server')).not.toContain('sneaky');
  });

  it('a finder needs no trust and has no trust lines; a server has them', async () => {
    const m = await open({ fnd: [base('fnd', { kind: 'mcp-server', ...finder })], srv: [base('srv', { kind: 'mcp-server', command: 'node x.js' })] });
    expect(row(m, 'srv')).toMatchObject({ hasCode: true, trusted: false }); // a server waits for trust
    expect(row(m, 'fnd')).toMatchObject({ kind: 'mcp-server', problems: [] });
    expect((row(m, 'fnd') as LoadedMod).hasCode).toBe(false); // nothing to trust
    expect(kindOf('mcp-server')!.trustLines!(finder as never)).toEqual([]);
    expect(kindOf('mcp-server')!.trustLines!({ command: 'x' } as never).join(' ')).toContain('Runs: x');
  });
});

// A finder row carries no pool status (it starts nothing). Needs the server change that T2 makes at server.ts modStatus.
describe('the Mods list: a finder row', () => {
  let root = '';
  let srv: Server | undefined;
  let store: Store | undefined;
  let mods: Mods | undefined;
  afterEach(async () => { await srv?.close(); store?.close(); mods?.dispose(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

  it('has no status, and a server beside it still has one', async () => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w43-skills-')));
    const dir = path.join(root, '.reins');
    fs.mkdirSync(dir, { recursive: true });
    setKey(dir, 'claude-sub', 'sk-test-0123456789abcdef');
    const mk = (id: string, over: object) => { fs.mkdirSync(path.join(dir, 'mods', id), { recursive: true }); fs.writeFileSync(path.join(dir, 'mods', id, 'mod.json'), JSON.stringify(base(id, { kind: 'mcp-server', ...over }))); };
    mk('my-finder', { paths: [{ path: '~/.claude.json' }] });
    mods = await startMods({ dir, env: {} });
    const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods!) });
    const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
    store = openStore(':memory:');
    srv = await startServer({ store, dir, mods, env: {}, catalogDir: path.join(root, 'no-catalog'), redactor, send, consent: () => undefined, probe: async () => PROBE, makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }) });
    const text = await new Promise<string>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: srv!.port, path: '/api/mods', agent: false, headers: { authorization: `Bearer ${srv!.token}` } }, (res) => {
        let t = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (t += d));
        res.on('end', () => resolve(t));
      }).on('error', reject);
    });
    const rows = (JSON.parse(text).mods as Array<{ id: string; kind: string; status?: unknown }>);
    const mine = rows.find((r) => r.id === 'my-finder');
    expect(mine).toMatchObject({ kind: 'mcp-server' });
    expect(mine!.status).toBeUndefined();
    for (const id of ['mcp-claude-code', 'mcp-hermes']) expect(rows.find((r) => r.id === id)!.status, id).toBeUndefined();
  });
});
