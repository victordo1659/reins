import { describe, it, expect } from 'vitest';
import { AGENTS_LINE, apiProtocols, isProvider, isWire, keysLine, needsYou, nextDefault, otherMeta, rowInfo, statusOf, stopsLine, usedBy, type ModRow } from '../src/providersStatus.js';

const WIRE = { main: 'index.js' }; // a wire: a provider mod with code and no models
const manifest = { id: 'deep', protocol: 'chat-wire', baseUrl: 'https://api.deep.test/v1', auth: { style: 'bearer', keyEnv: ['DEEP_API_KEY'] }, models: [{ id: 'a' }, { id: 'b' }] };
const row = (over: Partial<ModRow> = {}): ModRow => ({
  id: 'deep', kind: 'provider', label: 'Deep', enabled: true, bundled: false, source: 'installed', problems: [], host: 'api.deep.test',
  key: { state: 'set', source: 'Reins' }, manifest, ...over,
});

describe('statusOf (spec 7.4 words)', () => {
  const ready = { ready: true, words: 'ready' };
  it('has a word for each state of the mod itself', () => {
    expect(statusOf(row(), ready)).toBe('ready');
    expect(statusOf(row({ problems: ['`deep`: `protocol` is `weird`, which is not installed. Installed: chat-wire.'], manifest: { ...manifest, protocol: 'weird' } }), ready)).toBe('needs protocol weird');
    expect(statusOf(row({ problems: ['`deep`: `baseUrl` is wrong.', 'second'] }), ready)).toBe('invalid: `deep`: `baseUrl` is wrong. second');
    expect(statusOf(row({ trust: 'needs-trust' }), ready)).toBe('needs trust');
    expect(statusOf(row({ trust: 'restart', problems: ['`deep`: restart to run the new code.'] }), ready)).toBe('restart to run the new code');
  });

  it('a provider is ready or not by the words the server served, never by the key state of its row', () => {
    expect(statusOf(row({ key: { state: 'missing' } }), ready)).toBe('ready');
    expect(statusOf(row(), { ready: false, words: 'key missing: set DEEP_API_KEY or add a key' })).toBe('key missing: set DEEP_API_KEY or add a key');
    expect(statusOf(row(), { ready: false, words: 'The program is not installed.' })).toBe('The program is not installed.');
    expect(statusOf(row())).toBe('');
  });

  it('has no disabled word: a row that is off is read like any other', () => {
    expect(statusOf(row({ enabled: false }), { ready: false, words: 'The program is not installed.' })).toBe('The program is not installed.');
  });

  it('a row that is not a provider has no served words: ready when nothing is wrong with the mod', () => {
    expect(statusOf(row({ kind: 'provider', manifest: WIRE }))).toBe('ready');
  });
});
describe('rowInfo', () => {
  it('shows the host, the model count, the untested badge and the shadow line', () => {
    const i = rowInfo(row({ manifest: { ...manifest, untested: true }, replaces: 'bundled' }));
    expect(i).toMatchObject({ host: 'api.deep.test', models: 2, untested: true, replaces: 'replaces the built-in deep' });
    const plain = rowInfo(row());
    expect(plain.untested).toBe(false);
    expect(plain.replaces).toBeUndefined();
  });

  it('shows "key set" for the Reins file, "key set (NAME)" for a variable, "no key" for none, and Clear key only for a key Reins holds (spec 8.1)', () => {
    expect(rowInfo(row()).keyShown).toBe('key set');
    expect(rowInfo(row()).canClearKey).toBe(true);
    expect(rowInfo(row({ key: { state: 'set', source: 'DEEP_API_KEY' } }))).toMatchObject({ keyShown: 'key set (DEEP_API_KEY)', canClearKey: false, canSetKey: true });
    expect(rowInfo(row({ key: { state: 'missing' } }))).toMatchObject({ keyShown: 'no key', canClearKey: false });
  });

  it('hides key buttons and Test connection for the built-in program provider, and Re-install for a custom one; a built-in is removable now', () => {
    const cc = rowInfo({ id: 'built-in', kind: 'provider', label: 'Built-in', enabled: true, bundled: true, source: 'bundled', problems: [], manifest: { protocol: 'cli-wire', baseUrl: 'https://api.builtin.test', models: [] } });
    expect(cc).toMatchObject({ canSetKey: false, canClearKey: false, canTest: false, canEdit: false, canRemove: true, keyShown: undefined });
    expect(rowInfo(row({ source: 'custom' })).canReinstall).toBe(false);
    expect(rowInfo(row()).canReinstall).toBe(true);
  });

  it('a keyless provider can be tested but has no key buttons', () => {
    const i = rowInfo(row({ key: { state: 'none' }, manifest: { ...manifest, auth: { style: 'none', keyEnv: [] } } }));
    expect(i).toMatchObject({ canTest: true, canSetKey: false, keyShown: undefined });
  });
});

describe('Protocols and other mods (S5)', () => {
  const proto = (id: string, over: Partial<ModRow> = {}): ModRow => ({ id, kind: 'provider', manifest: WIRE, label: id.toUpperCase(), enabled: true, bundled: false, source: 'custom', problems: [], ...over });
  const code = { hash: 'h'.repeat(64), codePrompt: 'prompt' };

  it('maps a protocol row to the status words: ready, needs trust, restart, invalid', () => {
    expect(statusOf(proto('wire'))).toBe('ready');
    expect(statusOf(proto('wire', { trust: 'needs-trust', ...code }))).toBe('needs trust');
    expect(statusOf(proto('wire', { trust: 'restart', problems: ['`wire`: restart to run the new code.'] }))).toBe('restart to run the new code');
    expect(statusOf(proto('wire', { trust: 'trusted' }))).toBe('ready');
    expect(statusOf(proto('wire', { problems: ['bad'] }))).toBe('invalid: bad');
  });
  it('Trust shows only for a mod that needs trust and has the hash and the prompt', () => {
    expect(rowInfo(proto('wire', { trust: 'needs-trust', ...code })).canTrust).toBe(true);
    expect(rowInfo(proto('wire', { trust: 'needs-trust' })).canTrust).toBe(false);
    expect(rowInfo(proto('wire', { trust: 'trusted', ...code })).canTrust).toBe(false);
    expect(rowInfo(proto('wire', { trust: 'restart', ...code })).canTrust).toBe(false);
    expect(rowInfo(proto('wire')).canTrust).toBe(false);
  });
  it('a protocol cannot be edited or tested; it can be removed unless it is required or a provider needs it', () => {
    expect(rowInfo(proto('wire'))).toMatchObject({ canEdit: false, canTest: false, canSetKey: false, canRemove: true });
    expect(rowInfo(proto('wire', { bundled: true, source: 'bundled' })).canRemove).toBe(true);
    expect(rowInfo(proto('wire', { bundled: true, source: 'bundled', required: true })).canRemove).toBe(false);
    expect(rowInfo(proto('wire'), undefined, ['Alpha']).canRemove).toBe(false);
  });
  it('a copy of a built-in can always be removed, even of a required one; a row that is off cannot (it is not installed)', () => {
    expect(rowInfo(proto('wire', { replaces: 'bundled', required: true }), undefined, ['Alpha']).canRemove).toBe(true);
    expect(rowInfo(proto('wire', { enabled: false })).canRemove).toBe(false);
  });
  it('has no canDisable any more', () => {
    expect('canDisable' in rowInfo(proto('wire'))).toBe(false);
  });
  it('usedBy counts installed rows only', () => {
    const rows = [row({ id: 'a', label: 'Alpha', manifest: { protocol: 'w' } }), row({ id: 'b', label: 'Beta', enabled: false, manifest: { protocol: 'w' } })];
    expect(usedBy(rows, 'w')).toEqual(['Alpha']);
  });
  it('lists which providers use a protocol, by label, and says it in the second line', () => {
    const rows = [proto('chat-wire'), row({ id: 'a', label: 'Alpha', manifest: { protocol: 'chat-wire' } }), row({ id: 'b', label: 'Beta', manifest: { protocol: 'other' } }), row({ id: 'c', label: 'Gamma', manifest: { protocol: 'chat-wire' } })];
    expect(usedBy(rows, 'chat-wire')).toEqual(['Alpha', 'Gamma']);
    expect(usedBy(rows, 'nobody')).toEqual([]);
    expect(otherMeta(rows[0]!, ['Alpha', 'Gamma'])).toBe('wire · user · used by Alpha, Gamma');
    expect(otherMeta(proto('x', { bundled: true }), [])).toBe('wire · bundled');
  });
  it('the confirm line names the providers that will stop working', () => {
    expect(stopsLine(['Alpha', 'Gamma'])).toBe('Providers that use it will stop working: Alpha, Gamma');
  });
});

describe('apiProtocols', () => {
  it('lists the working protocols a built-in provider does not use', () => {
    const proto = (id: string, over: Partial<ModRow> = {}): ModRow => ({ id, kind: 'provider', manifest: WIRE, label: id, enabled: true, bundled: true, source: 'bundled', problems: [], ...over });
    const cc: ModRow = { ...row({ id: 'built-in', bundled: true, source: 'bundled' }), manifest: { protocol: 'cli-wire' } };
    expect(apiProtocols([proto('chat-wire'), proto('cli-wire'), proto('off', { enabled: false }), proto('bad', { problems: ['x'] }), cc]).map((p) => p.id)).toEqual(['chat-wire']);
  });
  it('a removed built-in provider no longer holds its protocol back', () => {
    const proto = (id: string): ModRow => ({ id, kind: 'provider', manifest: WIRE, label: id, enabled: true, bundled: true, source: 'bundled', problems: [] });
    const gone: ModRow = { ...row({ id: 'built-in', bundled: true, source: 'bundled', enabled: false }), manifest: { protocol: 'cli-wire' } };
    expect(apiProtocols([proto('chat-wire'), proto('cli-wire'), gone]).map((p) => p.id)).toEqual(['chat-wire', 'cli-wire']);
  });
});

describe('nextDefault', () => {
  const p = (id: string, over: Partial<ModRow> = {}) => row({ id, label: id.toUpperCase(), ...over, manifest: { models: [], ...over.manifest } });
  it('names the provider new chats use after the default is removed: the manifest default, else the first installed one', () => {
    expect(nextDefault([p('a'), p('b'), p('c', { manifest: { default: true } })], 'a', 'a')).toBe('C');
    expect(nextDefault([p('a'), p('b'), p('c')], 'a', 'a')).toBe('B');
    expect(nextDefault([p('a'), p('b', { enabled: false }), row({ id: 'c', label: 'C', manifest: WIRE }), p('d')], 'a', 'a')).toBe('D');
  });
  it('says nothing when the row is not the default, or nothing is left', () => {
    expect(nextDefault([p('a'), p('b')], 'b', 'a')).toBeUndefined();
    expect(nextDefault([p('a')], 'a', 'a')).toBeUndefined();
  });
});

describe('the two fixed lines', () => {
  it('are the words of spec 7.4', () => {
    expect(keysLine('C:\\Users\\me\\.reins\\secrets.json')).toBe('Keys you type here are saved in C:\\Users\\me\\.reins\\secrets.json. The file is not encrypted, so a program you run could read it. Safer: set the key as an environment variable instead and leave the box empty.');
    expect(keysLine('/home/me/.reins/secrets.json')).not.toContain('<home>');
    expect(AGENTS_LINE).toBe('Chats on API providers read AGENTS.md, and any other file the provider names.');
  });
});

describe('needsYou', () => {
  const mk = (o: Partial<ModRow> & { notices?: string[] }) => ({ ...row({ kind: 'block', bundled: false }), ...o });
  it('is true for needs-trust, restart, a problem and a notice', () => {
    expect(needsYou(mk({ trust: 'needs-trust' }))).toBe(true);
    expect(needsYou(mk({ trust: 'restart' }))).toBe(true);
    expect(needsYou(mk({ problems: ['bad'] }))).toBe(true);
    expect(needsYou(mk({ notices: ['applies after a restart'] }))).toBe(true);
  });
  it('is false for a well row', () => {
    expect(needsYou(mk({ trust: 'trusted' }))).toBe(false);
    expect(needsYou(mk({}))).toBe(false);
  });
  it('a disabled needs-trust row does not need you', () => {
    expect(needsYou(mk({ enabled: false, trust: 'needs-trust', problems: ['x'] }))).toBe(false);
  });
});

describe('a wire is not a model provider (W43)', () => {
  it('isWire and isProvider tell them apart; a wire has no key pill and cannot be edited', () => {
    const wire = row({ kind: 'provider', manifest: WIRE });
    expect([isWire(wire), isProvider(wire)]).toEqual([true, false]);
    expect([isWire(row({ manifest })), isProvider(row({ manifest }))]).toEqual([false, true]);
    expect(rowInfo(wire)).toMatchObject({ canEdit: false, canSetKey: false });
  });

  it('an old data-only protocol (no main) is a wire too, as the server says', () => {
    const old = row({ kind: 'provider', manifest: { label: 'Old wire' } });
    expect([isWire(old), isProvider(old)]).toEqual([true, false]);
  });
});
