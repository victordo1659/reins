import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import type { Block, ModelRequest, Msg, WireMedia } from '../src/loop/types.js';
import type { EngineHost, Mods, Protocol, ProviderManifest } from '../src/mods/types.js';
import { Redactor, redactCut, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startFakeProvider } from './fake-provider.js';
import { tempHome } from './mods-harness.js';

const KEY = 'sk-test-0123456789abcdef';
const SHA = 'a'.repeat(64);

type Fake = Awaited<ReturnType<typeof startFakeProvider>>;
let home: ReturnType<typeof tempHome>;
let a: Fake;
let mods: Mods;

beforeEach(async () => {
  home = tempHome();
  a = await startFakeProvider();
  setKey(home.home, 'p', KEY);
  mods = await startMods({ dir: home.home, env: {} });
}, 60_000);
afterEach(async () => {
  mods.dispose();
  await a.close();
  home.cleanup();
});

const host = (): EngineHost => {
  const redactor = new Redactor({ home: home.home, env: {}, keyEnvNames: () => ['P_API_KEY'] });
  const send = makeSend({ secrets: () => new Map([['p', KEY]]), env: {}, redactor, consent: () => true, fetch });
  return { env: {}, home: home.home, onApprove: async () => ({ behavior: 'allow' }), onLive: () => {}, send, redact: (t: string, max?: number) => redactCut(redactor, t, max) };
};

const media = (mime: string, name: string): WireMedia => ({ kind: mime.startsWith('image/') ? 'image' : 'file', mime, name, size: 3, sha: SHA, tokens: 0, data: 'QUJD' });
const png = media('image/png', 'shot.png');
const pdf = media('application/pdf', 'doc.pdf');
const text = (t: string): Block => ({ type: 'text', text: t });
const head: Msg[] = [
  { role: 'user', blocks: [text('go')] },
  { role: 'assistant', blocks: [{ type: 'tool_call', id: 'c1', name: 'read_file', args: '{"path":"a"}' }] },
];
const cases: Record<string, Msg[]> = {
  userImage: [{ role: 'user', blocks: [text('look'), { type: 'media', media: png }] }],
  userPdf: [{ role: 'user', blocks: [text('read'), { type: 'media', media: pdf }] }],
  resultImage: [...head, { role: 'user', blocks: [{ type: 'tool_result', id: 'c1', content: 'shot taken', media: [png] }] }],
  resultImageEmptyText: [...head, { role: 'user', blocks: [{ type: 'tool_result', id: 'c1', content: '', media: [png] }] }],
  imageAfterResults: [...head, { role: 'user', blocks: [{ type: 'tool_result', id: 'c1', content: 'ok' }, text('[image from the tool call c1]'), { type: 'media', media: png }] }],
  noMedia: [...head, { role: 'user', blocks: [{ type: 'tool_result', id: 'c1', content: 'ok' }] }],
};

// Each wire: its id, the provider address, and where the conversation sits in the body.
const wires = [
  { id: 'anthropic-messages', url: () => a.url, field: 'messages' },
  { id: 'openai-responses', url: () => `${a.url}/codex`, field: 'input' },
  { id: 'openai-chat', url: () => `${a.url}/v1`, field: 'messages' },
];

describe.each(wires)('$id request with media', ({ id, url, field }) => {
  const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'wire-media', `${id}.expected.json`), 'utf8')) as Record<string, unknown[]>;

  it.each(Object.keys(cases))('%s', async (name) => {
    const wire = (mods.registry.get<Protocol>('protocol-impl', id) as Protocol).wire;
    const p: ProviderManifest = {
      reins: 1, id: 'p', kind: 'provider', version: '1', label: 'Fake', protocol: id, baseUrl: url(),
      auth: id === 'anthropic-messages' ? { style: 'header', header: 'x-api-key', keyEnv: ['P_API_KEY'] } : { style: 'bearer', keyEnv: ['P_API_KEY'] },
      defaultModel: 'm', models: [{ id: 'm' }],
    };
    const req: ModelRequest = { model: 'm', system: 'be brief', messages: cases[name]! };
    a.push({ text: 'ok' });
    for await (const e of wire.call(req, p, host(), new AbortController().signal)) void e;
    const sent = a.requests.at(-1)!.body[field] as Array<{ role?: string }>;
    // Chat puts the system text first; the fixture holds the conversation only.
    expect(sent.filter((m) => m.role !== 'system')).toEqual(expected[name]);
  });
});
