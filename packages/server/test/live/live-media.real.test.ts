// W25 task J, the real check of media on the owner's own subscription logins (Claude and Codex): the models must SEE what is sent.
// Runs only with REINS_REQUIRE_REAL=1 and a login file per provider (CLAUDE_CONFIG_DIR or ~/.claude, CODEX_HOME or ~/.codex); a missing login skips that
// provider with its reason. Like live-chatgpt-sub.real.test.ts: the login file is read in place and NEVER copied, and Reins' own home is a temp folder.
//   1. a made solid red PNG attached to a message: "One word: what colour is it?" answers red.
//   2. Read of a green PNG in a temp project: the model says green.
//   3. the fake MCP server's `shot` tool answers a blue PNG: the model calls it and says blue.
//   4. a one-page PDF that says PELICAN: the model says PELICAN.
// On a provider whose `accepts` leaves a case out, the case checks the note path instead (never skips): the request that was sent held the note and
// no media part, and the answer does not name the colour. Nothing prints a token: the spy keeps request BODIES only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeEngineFrom, probeFrom, startMods } from '../../src/engines.js';
import { hashFiles, readFolder } from '../../src/mods/loader.js';
import { startServer } from '../../src/server.js';
import { openStore } from '../../src/store.js';
import { until } from '../helpers.js';
import { cleanup, idleMachine, request, rowsOf, tmpDir } from '../http-helpers.js';
import { GREEN_PNG, RED_PNG, pdfSaying } from '../media-fixtures.js';

const REAL = process.env.REINS_REQUIRE_REAL === '1';
const T = 600_000;
const FIXTURE = fileURLToPath(new URL('../fixtures/mcp-fake.mjs', import.meta.url));
const MODS = fileURLToPath(new URL('../../src/mods/', import.meta.url));
// setup-env.ts points both login folders at a temp folder for every test, so the real ones are named here.
const CLAUDE_HOME = process.env.REINS_LIVE_CLAUDE_HOME || path.join(os.homedir(), '.claude');
const CODEX_HOME = process.env.REINS_LIVE_CODEX_HOME || path.join(os.homedir(), '.codex');

const SUBS = [
  { id: 'claude-sub', model: 'claude-haiku-5-5', login: path.join(CLAUDE_HOME, '.credentials.json'), extra: {} },
  { id: 'chatgpt-sub', model: 'gpt-6.1-sol', login: path.join(CODEX_HOME, 'auth.json'), extra: { effort: 'low' } },
];

const manifestOf = (id: string): any => JSON.parse(fs.readFileSync(path.join(MODS, id, 'mod.json'), 'utf8'));
/** What the provider's model takes where (`user` or `result`): the provider's own list, else its protocol's, as the engine reads them. */
const takes = (id: string, where: 'user' | 'result', mime: string, model: string): boolean => {
  const p = manifestOf(id);
  const own = p.models?.find((m: { id: string }) => m.id === model)?.accepts ?? p.accepts ?? manifestOf(p.protocol).accepts ?? {};
  return (own[where] ?? []).includes(mime);
};

const trustMcp = (dir: string) => {
  const folder = path.join(dir, 'mods', 'fake');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'mod.json'), JSON.stringify({ reins: 1, id: 'fake', version: '1.0.0', order: 10, kind: 'mcp-server', label: 'Fake', command: `node "${FIXTURE}" --shot` }, null, 2));
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ fake: hashFiles(readFolder(folder, 'fake')) }));
};

/** The bodies of every request that left for a provider (not the Reins server), kept to see what was sent. Never headers, so never a token. */
const sent: string[] = [];
const realFetch = globalThis.fetch;

afterAll(cleanup, T); // the temp folders of every provider below, once all have run

for (const sub of SUBS) {
  const why = !REAL ? 'set REINS_REQUIRE_REAL=1 to run the real checks' : !fs.existsSync(sub.login) ? `no login file for ${sub.id}` : undefined;
  describe.skipIf(why !== undefined)(`${sub.id}: the model sees media (real login)`, () => {
    const home = tmpDir();
    const cwd = tmpDir();
    const env = { ...process.env, CODEX_HOME, CLAUDE_CONFIG_DIR: CLAUDE_HOME, CLAUDE_CODE_OAUTH_TOKEN: '' }; // the real logins only
    let boot!: Awaited<ReturnType<typeof start>>;

    async function start() {
      trustMcp(home);
      const store = openStore(path.join(tmpDir(), 'reins.db'));
      const mods = await startMods({ dir: home, env });
      const host = { env, home };
      const srv = await startServer({
        store, dir: home, mods, env, machine: idleMachine,
        probe: (provider) => probeFrom(mods, provider, host),
        makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
      });
      const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
      const upload = async (bytes: Buffer, name: string) => {
        const r = await realFetch(new URL('/api/media', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'x-name': encodeURIComponent(name) }, body: bytes });
        expect(r.status).toBe(200);
        return (await r.json()) as { sha: string; name: string };
      };
      const ended = (id: string, before: number) => {
        const rows = rowsOf(store, id).filter((r) => r.seq > before);
        const end = rows.findIndex((r) => r.type === 'turn_ended' || r.type === 'turn_failed');
        return end >= 0 && rows.slice(end).some((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle');
      };
      /** One message (with media refs); resolves with the rows of the turn, its text, and the request bodies it sent. */
      const say = async (id: string, text: string, media: Array<{ sha: string; name: string }> = []) => {
        const before = store.readLog(id).at(-1)?.seq ?? 0;
        const from = sent.length;
        const r = await api('POST', `/api/sessions/${id}/message`, { text, ...(media.length ? { media } : {}) });
        expect(r.status).toBe(200);
        await until(() => ended(id, before), 240_000).catch((e) => { throw new Error(`${e.message}; rows: ${JSON.stringify(rowsOf(store, id).filter((x) => x.seq > before).map((x) => [x.type, JSON.stringify(x.data).slice(0, 200)]))}`); });
        const rows = rowsOf(store, id).filter((x) => x.seq > before);
        expect(rows.find((x) => x.type === 'turn_failed')?.data, 'the turn failed').toBeUndefined();
        const answer = rows.filter((x) => x.type === 'engine' && (x.data as { type?: string }).type === 'text').map((x) => (x.data as { text: string }).text).join('');
        return { rows, answer, bodies: sent.slice(from) };
      };
      const session = async () => {
        const made = await api('POST', '/api/sessions', { cwd, engine: sub.id, model: sub.model, ...sub.extra });
        expect(made.status).toBe(200);
        const id = made.json.id as string;
        expect((await api('POST', `/api/sessions/${id}/settings`, { autoApprove: true })).status).toBe(200); // the MCP tool is asked about otherwise
        return id;
      };
      return { store, mods, srv, upload, say, session };
    }

    beforeAll(async () => {
      globalThis.fetch = ((url: any, init?: any) => {
        if (typeof init?.body === 'string' && !String(url).startsWith(boot?.srv.url ?? 'http://127.0.0.1')) sent.push(init.body);
        return realFetch(url, init);
      }) as typeof fetch;
      boot = await start();
    }, T);
    afterAll(async () => {
      globalThis.fetch = realFetch;
      await boot?.srv.close();
      boot?.store.close();
      boot?.mods.dispose();
    }, T);

    /** A case: the model sees the media when its `accepts` has it, else the request holds the note and no media part. */
    const MEDIA_PART = /"type":"(image|document)"|"type":"input_image"|"type":"input_file"|"image_url"/;
    const noteSent = (bodies: string[], note: RegExp) => {
      expect(bodies.length).toBeGreaterThan(0);
      expect(bodies.some((b) => note.test(b)), 'the note is in the request').toBe(true);
      expect(bodies.some((b) => MEDIA_PART.test(b)), 'no media part was sent').toBe(false);
    };

    it('1. a red PNG attached to a message', async () => {
      const id = await boot.session();
      const m = await boot.upload(RED_PNG(), 'red.png');
      const out = await boot.say(id, 'One word: what colour is it?', [m]);
      if (takes(sub.id, 'user', 'image/png', sub.model)) expect(out.answer).toMatch(/red/i);
      else { noteSent(out.bodies, /\[The user attached an image/); expect(out.answer).not.toMatch(/\bred\b/i); }
      console.log(`${sub.id} red PNG: ${out.answer.slice(0, 120)}`);
    }, T);

    it('2. Read of a green PNG in the project', async () => {
      fs.writeFileSync(path.join(cwd, 'green.png'), GREEN_PNG());
      const id = await boot.session();
      const out = await boot.say(id, 'Use the Read tool on green.png in this folder. One word: what colour is the picture?');
      expect(out.rows.some((r) => r.type === 'engine' && (r.data as { type?: string; tool?: string }).type === 'tool_call' && (r.data as { tool?: string }).tool === 'Read')).toBe(true);
      if (takes(sub.id, 'result', 'image/png', sub.model) || takes(sub.id, 'user', 'image/png', sub.model)) expect(out.answer).toMatch(/green/i);
      else { noteSent(out.bodies, /\[The tool returned an image/); expect(out.answer).not.toMatch(/\bgreen\b/i); }
      console.log(`${sub.id} Read green PNG: ${out.answer.slice(0, 120)}`);
    }, T);

    it('3. the MCP shot tool answers a blue PNG', async () => {
      const id = await boot.session();
      const out = await boot.say(id, 'Call the shot tool of the fake server (mcp__fake__shot). One word: what colour is the picture it returns?');
      expect(out.rows.some((r) => r.type === 'engine' && (r.data as { type?: string; tool?: string }).type === 'tool_call' && (r.data as { tool?: string }).tool === 'mcp__fake__shot')).toBe(true);
      if (takes(sub.id, 'result', 'image/png', sub.model) || takes(sub.id, 'user', 'image/png', sub.model)) expect(out.answer).toMatch(/blue/i);
      else { noteSent(out.bodies, /\[The tool returned an image/); expect(out.answer).not.toMatch(/\bblue\b/i); }
      console.log(`${sub.id} MCP shot: ${out.answer.slice(0, 120)}`);
    }, T);

    it('4. a one-page PDF that says PELICAN', async () => {
      const id = await boot.session();
      const m = await boot.upload(pdfSaying('PELICAN'), 'bird.pdf');
      const out = await boot.say(id, 'One word: what word is written in the attached PDF?', [m]);
      if (takes(sub.id, 'user', 'application/pdf', sub.model)) expect(out.answer).toMatch(/pelican/i);
      else { noteSent(out.bodies, /\[The user attached a file/); expect(out.answer).not.toMatch(/pelican/i); }
      console.log(`${sub.id} PDF: ${out.answer.slice(0, 120)}`);
    }, T);
  });
}
