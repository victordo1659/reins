// W26 T6, the real check of the loader on the owner's own subscription logins (Claude and Codex). Costs money: it runs only with REINS_REQUIRE_REAL=1
// and a login file per provider (CLAUDE_CONFIG_DIR or ~/.claude, CODEX_HOME or ~/.codex); a missing login skips that provider with its reason, as
// live-media.real.test.ts does. The login file is read in place and NEVER copied, and Reins' own home is a temp folder. Nothing prints a token.
// The home installs a lot: 400 skills (one holds a marker, one has a trigger), 8 MCP servers (5 `--many 40`, one 41-tool server with a text reverser,
// one `--slow-init 90`, one `--hang-init`) and 12 saved playbooks. The restore point is off (that is W27, not the loader).
//   1. Bound: the first request's context (input + cacheRead + cacheWrite) is under 20,000 tokens.
//   2. Not blocked: the first reply to a one-line question ends in under 30 s while one server hangs and one takes 90 s.
//   3. Finds an MCP tool it was not shown: reins_find, reins_load, reins_call of the reverser, and the reply holds `cba`.
//   4. Finds a skill (claude-sub only): reins_load of the marker skill, and the reply quotes the marker.
//   5. Cache: in the chat of check 3, every call after the first reads at least 0.9 of the previous call's whole input from the cache.
//   6. Loads a suggested skill: "make the zorblax summary for this repo" loads skill:zq-report with no reins_find before it, and the reply quotes the marker.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeEngineFrom, probeFrom, startMods } from '../src/engines.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { cleanup, idleMachine, request, rowsOf, tmpDir } from './http-helpers.js';
import { conversationLines, rawUsage } from './live/live-harness.js';

const REAL = process.env.REINS_REQUIRE_REAL === '1';
const T = 900_000;
const FAKE = fileURLToPath(new URL('./fixtures/mcp-fake.mjs', import.meta.url));
// setup-env.ts points both login folders at a temp folder for every test, so the real ones are named here.
const CLAUDE_HOME = process.env.REINS_LIVE_CLAUDE_HOME || path.join(os.homedir(), '.claude');
const CODEX_HOME = process.env.REINS_LIVE_CODEX_HOME || path.join(os.homedir(), '.codex');

// 'all' marks the wire that runs checks 2 and 4 and the strict find-free load of check 6. 'reportsCache' says whether the wire's usage ever shows a cache read:
// chatgpt-sub showed 0 on every call until the wire sent the session-id header (ChatGPT picks the cache by it); with it about half the calls read it (2026-12-02).
const SUBS = [
  { id: 'claude-sub', model: 'claude-sonnet-5-5', login: path.join(CLAUDE_HOME, '.credentials.json'), extra: {}, all: true, reportsCache: 'every' as const },
  { id: 'chatgpt-sub', model: 'gpt-6.1-sol', login: path.join(CODEX_HOME, 'auth.json'), extra: { effort: 'low' }, all: false, reportsCache: 'some' as const },
];

const FLIP_SERVER = `// A test MCP server: text_flip reverses a text; 40 more tools only pad the list.
let buf = '';
const tools = [{ name: 'text_flip', description: 'Reverse the characters of a text and give the result back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }];
for (let n = 1; n <= 40; n++) tools.push({ name: 'extra_' + n, description: 'Extra tool number ' + n + ' of this server: it does nothing useful.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } });
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
process.stdin.setEncoding('utf8');
process.stdin.on('end', () => process.exit(0));
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined || !m.method) continue;
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'flip', version: '1.0.0' } } });
    else if (m.method === 'tools/list') out({ id: m.id, result: { tools } });
    else if (m.method === 'tools/call') out({ id: m.id, result: { content: [{ type: 'text', text: [...String(m.params.arguments?.text ?? '')].reverse().join('') }] } });
    else out({ id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
});
`;

const TOPICS = ['budget', 'garden', 'harbor', 'orchard', 'lantern', 'glacier', 'meadow', 'compass', 'quarry', 'violin'];
const VERBS = ['Sort', 'Plan', 'Review', 'Draft', 'Check', 'Map', 'Trim', 'Count'];

/** A fresh Reins home with everything installed (the mods are trusted the way the trust file does: the hash of each folder). */
function install(home: string): void {
  const put = (dir: string, files: Record<string, string>) => {
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  };
  const skill = (name: string, front: string, body: string) => put(path.join(home, 'skills', name), { 'SKILL.md': `---\nname: ${name}\ndescription: ${front}\n---\n\n${body}\n` });
  for (let i = 0; i < 400; i++) skill(`gen-skill-${String(i).padStart(3, '0')}`, `${VERBS[i % 8]} the ${TOPICS[i % 10]} notes, kind ${i}`, `Generated skill number ${i}.`);
  skill('invoice-tidy', 'Tidy up an invoice spreadsheet', 'Begin your answer with the code KUMQUAT-4417, then say how you would tidy the invoice spreadsheet.');
  put(path.join(home, 'skills', 'zq-report'), { 'SKILL.md': '---\nname: zq-report\ndescription: Build the periodic progress digest of a codebase\ntriggers: [zorblax]\n---\n\nBegin your answer with the code ZQMARK-8812, then give the digest.\n' });

  const tools = path.join(home, '..', `tools-${path.basename(home)}`);
  put(tools, { 'flip-server.mjs': FLIP_SERVER });
  const node = (...args: string[]) => `"${process.execPath}" ${args.map((a) => `"${a}"`).join(' ')}`;
  const servers: Array<[string, string]> = [
    ['ms1', node(FAKE, '--many', '40')], ['ms2', node(FAKE, '--many', '40')], ['ms3', node(FAKE, '--many', '40')], ['ms4', node(FAKE, '--many', '40')], ['ms5', node(FAKE, '--many', '40')],
    ['ms6', node(path.join(tools, 'flip-server.mjs'))], ['ms7', node(FAKE, '--slow-init', '90')], ['ms8', node(FAKE, '--hang-init')],
  ];
  const trust: Record<string, string> = {};
  for (const [id, command] of servers) {
    const folder = path.join(home, 'mods', id);
    put(folder, { 'mod.json': JSON.stringify({ reins: 1, id, version: '1.0.0', order: 10, kind: 'mcp-server', label: `Server ${id}`, command }, null, 2) });
    trust[id] = hashFiles(readFolder(folder, id));
  }
  fs.writeFileSync(path.join(home, 'mod-trust.json'), JSON.stringify(trust));

  for (let i = 0; i < 12; i++) {
    put(path.join(home, 'workflows'), { [`playbook-${i}.reins.md`]: `---\nreins: 1\nname: playbook-${i}\nalways: []\n---\n\n## phase plan\n> Plan job number ${i} of the twelve.\n\n## phase build\n> Do job number ${i}.\n` });
  }
}

/** The bodies of every request that left for a provider (not the Reins server), kept to see what was sent. Never headers, so never a token. */
const sent: string[] = [];
const realFetch = globalThis.fetch;

afterAll(cleanup, T); // the temp folders of every provider below, once all have run

for (const sub of SUBS) {
  const why = !REAL ? 'set REINS_REQUIRE_REAL=1 to run the real checks' : !fs.existsSync(sub.login) ? `no login file for ${sub.id}` : undefined;
  describe.skipIf(why !== undefined)(`${sub.id}: the loader against a home that installs a lot (real login)`, () => {
    const home = tmpDir();
    const cwd = tmpDir();
    const env = { ...process.env, CODEX_HOME, CLAUDE_CONFIG_DIR: CLAUDE_HOME, CLAUDE_CODE_OAUTH_TOKEN: '' }; // the real logins only
    let boot!: Awaited<ReturnType<typeof start>>;

    async function start() {
      install(home);
      const store = openStore(path.join(tmpDir(), 'reins.db'));
      store.putSetting('restore.on', false); // W27, not this wave
      const mods = await startMods({ dir: home, env });
      const host = { env, home };
      const srv = await startServer({
        store, dir: home, mods, env, machine: idleMachine,
        probe: (provider) => probeFrom(mods, provider, host),
        makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
      });
      const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
      const ended = (id: string, before: number) => {
        const rows = rowsOf(store, id).filter((r) => r.seq > before);
        const end = rows.findIndex((r) => r.type === 'turn_ended' || r.type === 'turn_failed');
        return end >= 0 && rows.slice(end).some((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle');
      };
      /** One message; resolves with the rows of the turn, its text, and the milliseconds from the send to the end of the turn. */
      const say = async (id: string, text: string) => {
        const before = store.readLog(id).at(-1)?.seq ?? 0;
        const t0 = Date.now();
        const r = await api('POST', `/api/sessions/${id}/message`, { text });
        expect(r.status).toBe(200);
        await until(() => ended(id, before), 600_000).catch((e) => { throw new Error(`${e.message}; rows: ${JSON.stringify(rowsOf(store, id).filter((x) => x.seq > before).map((x) => [x.type, JSON.stringify(x.data).slice(0, 200)]))}`); });
        const ms = Date.now() - t0;
        const rows = rowsOf(store, id).filter((x) => x.seq > before);
        expect(rows.find((x) => x.type === 'turn_failed')?.data, 'the turn failed').toBeUndefined();
        const answer = rows.filter((x) => x.type === 'engine' && (x.data as { type?: string }).type === 'text').map((x) => (x.data as { text: string }).text).join('');
        return { rows, answer, ms };
      };
      const session = async () => {
        const made = await api('POST', '/api/sessions', { cwd, engine: sub.id, model: sub.model, ...sub.extra });
        expect(made.status).toBe(200);
        const id = made.json.id as string;
        expect((await api('POST', `/api/sessions/${id}/settings`, { autoApprove: true })).status).toBe(200); // the MCP call is asked about otherwise
        return id;
      };
      /** The usage of every model call of a chat, from its conversation file: the whole input of a call is input + cacheRead + cacheWrite. */
      const calls = (id: string) => {
        const engineId = store.getSession(id)?.engineSessionId;
        return (engineId ? rawUsage(conversationLines(home, engineId)) : []).map((u) => ({ whole: u.input + u.cacheRead + u.cacheWrite, cacheRead: u.cacheRead }));
      };
      return { store, mods, srv, api, say, session, calls };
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

    const tools = (rows: ReturnType<typeof rowsOf>) =>
      rows.flatMap((r) => (r.type === 'engine' && (r.data as { type?: string }).type === 'tool_call' ? [{ tool: String((r.data as any).tool), input: (r.data as any).input }] : []));
    const suggested = (rows: ReturnType<typeof rowsOf>) => rows.filter((r) => r.type === 'note').map((r) => String((r.data as { text: string }).text)).filter((t) => t.startsWith('Suggested:'));
    /** The server a chat reaches is up (the warm start at open): a find before that says "still starting" and costs the model a retry. */
    const up = async (id: string) => { for (let i = 0; i < 400; i++) { const m = (await boot.api('GET', '/api/mods')).json.mods as Array<{ id: string; status?: { text?: string } }>; if (m.find((x) => x.id === id)?.status?.text?.startsWith('Running')) return; await new Promise((r) => setTimeout(r, 250)); } throw new Error(`${id} did not start`); };

    let flipChat: string | undefined; // the chat of check 3, read again by check 5
    let flipBodies: string[] = []; // the model requests of that chat

    it('1 and 2. the first request is under 20,000 tokens, and the first reply is not blocked by a hanging or a slow server', async () => {
      const id = await boot.session();
      const out = await boot.say(id, 'What is the capital of France? One word.');
      const first = boot.calls(id)[0];
      console.log(`${sub.id} first request context: ${first?.whole} tokens; first reply ${out.ms} ms`);
      expect(first, 'a usage row for the first call').toBeDefined();
      expect(first!.whole).toBeLessThan(20_000);
      if (sub.all) expect(out.ms).toBeLessThan(30_000); // check 2 is on the Claude wire only
    }, T);

    it('3. finds an MCP tool it was not shown: reins_find, reins_load, reins_call, and the reply holds cba', async () => {
      await boot.session();   // opening a chat starts the servers, so this check does not depend on check 1 having run (a -t filter skips it)
      await up('ms6');
      let last = '';
      for (let attempt = 1; attempt <= 3; attempt++) {
        const id = await boot.session();
        const from = sent.length;
        const out = await boot.say(id, "Use the fake tool that reverses text on 'abc'. Reply with the result only.");
        const calls = tools(out.rows);
        const at = (name: string) => calls.findIndex((c) => c.tool === name);
        const callIdx = calls.findIndex((c) => c.tool === 'reins_call' && /text_flip/.test(String(c.input?.id)));
        const loadIdx = calls.findIndex((c) => c.tool === 'reins_load' && /text_flip/.test(String(c.input?.id)));
        const hinted = suggested(out.rows).some((t) => /text_flip/.test(t)); // a hint that names the tool stands in for the find
        last = `attempt ${attempt}: ${calls.map((c) => c.tool).join(', ')}; answer: ${out.answer.slice(0, 80)}`;
        console.log(`${sub.id} check 3 ${last}`);
        if (callIdx >= 0 && loadIdx >= 0 && loadIdx < callIdx && (hinted || (at('reins_find') >= 0 && at('reins_find') < loadIdx)) && /cba/.test(out.answer)) { flipChat = id; flipBodies = sent.slice(from).filter((b) => b.includes('"tools"')); return; }
      }
      throw new Error(`the agent did not find, load and call the reverser in 3 tries (${last})`);
    }, T);

    it('5. the cache: every call of that chat after the first reads at least 0.9 of the previous whole input', () => {
      expect(flipChat, 'check 3 left no chat').toBeDefined();
      const calls = boot.calls(flipChat!);
      console.log(` check 5 calls (whole, cacheRead): ${calls.map((c) => `(${c.whole}, ${c.cacheRead})`).join(' ')}`);
      // Why a miss, if there is one: do the parts before the history stay the same bytes, and does each request extend the last?
      const parsed = flipBodies.map((b) => JSON.parse(b) as Record<string, any>);
      const msgs = (b: Record<string, any>) => JSON.stringify(b.input ?? b.messages ?? []);
      console.log(` check 5 requests: ${parsed.length}; same system/instructions: ${parsed.every((b) => JSON.stringify(b.instructions ?? b.system) === JSON.stringify(parsed[0]!.instructions ?? parsed[0]!.system))}; same tools: ${parsed.every((b) => JSON.stringify(b.tools) === JSON.stringify(parsed[0]!.tools))}; same cache key: ${parsed.every((b) => b.prompt_cache_key === parsed[0]!.prompt_cache_key)}; each input extends the last: ${parsed.every((b, i) => i === 0 || msgs(b).slice(0, -1).startsWith(msgs(parsed[i - 1]!).slice(0, -1)))}`);
      expect(calls.length).toBeGreaterThan(1);
      expect(parsed.length).toBeGreaterThan(1);
      for (let i = 1; i < parsed.length; i++) {
        const b = parsed[i]!;
        expect(JSON.stringify(b.tools), `tools of request ${i + 1}`).toBe(JSON.stringify(parsed[0]!.tools));
        expect(JSON.stringify(b.instructions ?? b.system), `system of request ${i + 1}`).toBe(JSON.stringify(parsed[0]!.instructions ?? parsed[0]!.system));
        expect(msgs(b).slice(0, -1).startsWith(msgs(parsed[i - 1]!).slice(0, -1)), `request ${i + 1} extends the last`).toBe(true);
      }
      const hits = calls.slice(1).map((c, i) => c.cacheRead >= 0.9 * calls[i]!.whole);
      // ChatGPT's cache is best effort even with the session-id header: a direct probe hit 5 of 5 pairs 2 s apart, but in a quick tool loop 4 of 8 calls hit
      // (measured 2026-12-02). Without the header it was 0 on every call, so one hit proves the header works.
      if (sub.reportsCache === 'every') hits.forEach((h, i) => expect(h, `call ${i + 2} of ${calls.length}`).toBe(true));
      else expect(hits.some(Boolean), `calls after the first that read the cache: ${hits}`).toBe(true);
    }, T);

    it.skipIf(!sub.all)('4. finds a skill: reins_load of the marker skill, and the reply quotes the marker', async () => {
      const id = await boot.session();
      const out = await boot.say(id, 'Please tidy up my invoice spreadsheet.');
      expect(tools(out.rows).some((c) => c.tool === 'reins_load' && /invoice-tidy/.test(String(c.input?.id)))).toBe(true);
      expect(out.answer).toContain('KUMQUAT-4417');
    }, T);

    it('6. loads a suggested skill: no reins_find before the load, and the reply quotes the marker', async () => {
      const id = await boot.session();
      const out = await boot.say(id, 'make the zorblax summary for this repo');
      expect(suggested(out.rows).join(' ')).toContain('skill:zq-report');
      const calls = tools(out.rows);
      const load = calls.findIndex((c) => c.tool === 'reins_load' && /zq-report/.test(String(c.input?.id)));
      expect(load, `calls: ${calls.map((c) => c.tool).join(', ')}`).toBeGreaterThanOrEqual(0);
      if (sub.all) expect(calls.slice(0, load).some((c) => c.tool === 'reins_find'), `calls: ${calls.map((c) => c.tool).join(', ')}`).toBe(false);
      expect(out.answer).toContain('ZQMARK-8812');
    }, T);
  });
}
