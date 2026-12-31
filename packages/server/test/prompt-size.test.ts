// W49 T7: how big the first request of a chat is for a plain "yo", part by part, and that every tool taken out of the fixed list is still found and loaded.
// A real session on the real loop engine and a fake provider: 168 skills, no pins, an AGENTS.md of 8 KB, a USER.md of 3.6 KB, Knowl's tools.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Rig } from './loop-harness.js';
import { loopTmp, rig } from './loop-harness.js';
import { AGENT_TOOL_SPECS, FIXED_TOOLS } from '../src/agent-tools.js';
import { openSession, type SessionDeps } from '../src/session.js';
import { findSkills } from '../src/skills.js';
import { skillSourcesOf } from '../src/mods/actions.js';
import { forAgent } from '../src/mods/memory-knowl/index.js';
import { guidanceOf } from '../src/templates.js';
import { loopEngine } from '../src/loop/engine.js';
import { dropWebPins, WEB_PINS } from '../src/settings.js';
import { openStore } from '../src/store.js';
import type { RegisteredTool } from '../src/mods/types.js';

/** This test's request was 9,194 tokens (chars/4) before T7 and 8,175 after. W52 put every installed name in the system prompt (168 skills, 6 playbooks, the tools and blocks: 778 tokens with the rule) and it is 8,905. The rest is the owner's AGENTS.md and USER.md (about 3,000), the loop tools (about 1,900) and the guidance files. W56 (playbook and names words, the `skills` field on reins_helpers) made it 9,005; its final fixes cut words the tools already say: 8,901, budget that plus 40 (it was 9,005). W58 dropped the tool names from the first line (48). W60: the three Knowl tools were fakes of 174 each, so the real 2,787 were never seen; they are now the recorded Knowl list as the mod sends it (about 11,151 with Knowl's own field texts, 9,657 with ours and the shorter guidance; budget that plus 40). W66: the name `reins_park` in the list of installed tools (3). The work rule that a path outside the project is allowed after a yes (6). The project's folder is no longer counted (it was 17 tokens here and more on a CI runner: 9,706 to 9,689). */
const BUDGET = 9689;

const rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });

const RECORDED = JSON.parse(fs.readFileSync(new URL('./fixtures/knowl-tools-5.28.1.json', import.meta.url), 'utf8')).tools as Array<{ name: string; description: string; inputSchema: any }>;
const WORDS = JSON.parse(fs.readFileSync(new URL('../src/mods/memory-knowl/agent-words.json', import.meta.url), 'utf8'));
const KNOWL_TOOLS = ['knowl_query', 'knowl_store', 'knowl_update'].map((name) => forAgent(RECORDED.find((x) => x.name === name)!, WORDS[name]));

async function world() {
  const r = await rig('openai-chat', { manifest: { id: 'p' } });
  rigs.push(r);
  const store = openStore(':memory:');
  const cwd = loopTmp('reins-ps-');
  const home = loopTmp('reins-psh-');
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), `# Project\n${'Rule: keep the code small and the words plain.\n'.repeat(180)}`.slice(0, 8000));
  for (let i = 0; i < 168; i++) {
    const d = path.join(home, 'skills', `gen-skill-${i}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: gen-skill-${i}\ndescription: Generated skill number ${i} about topic${i}\n---\nBody.\n`);
  }
  const user = `## About the user\n${'Prefers short answers and plain words.\n'.repeat(90)}`.slice(0, 3600);
  const deps: SessionDeps = {
    store, dir: home, env: () => ({}),
    makeEngine: (e) => loopEngine(r.p, r.wire, { ...r.host, ...e }, { sleep: async () => {}, random: () => 0 }),
    workRules: (provider) => (provider === 'p' ? guidanceOf(r.mods, r.p.protocol, 'work') : undefined),
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined,
      guidance: () => guidanceOf(r.mods, r.p.protocol),
      mcpLabels: () => [], tools: () => r.mods.registry.list<RegisteredTool>('tool-impl'),
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: (c) => findSkills({ home, cwd: c, sources: skillSourcesOf(r.mods) }), // with the ones Reins ships
      blocks: () => [],
    },
    memoryFiles: { block: () => ({ skipped: [], text: user }), move: async () => undefined, apply: async () => ({ answer: 'saved', changes: [] }) },
    memory: {
      hostConfig: async () => ({ tools: KNOWL_TOOLS, guidance: fs.readFileSync(new URL('../src/mods/memory-knowl/guidance.md', import.meta.url), 'utf8').trim() }),
      callTool: async () => 'a note', noteTool: () => {}, release: () => {}, beforeTurn: async (t: { text: string }) => t.text,
    } as unknown as NonNullable<SessionDeps['memory']>,
  };
  const row = store.createSession({ id: 's1', cwd, engine: 'p' });
  const s = openSession(deps, row, true);
  return { r, s, store, cwd };
}

const toks = (x: unknown) => Math.ceil(JSON.stringify(x).length / 4);

describe('the first request of a plain "yo"', () => {
  it('stays under the budget, and the table of its parts is printed', async () => {
    const { r, s, cwd } = await world();
    r.push({ text: 'hi' });
    expect(s.message('yo')).toEqual({ ok: true });
    await s.idle();
    const body = r.fake.requests[0]!.body;
    const system = body.messages.filter((m: { role: string }) => m.role === 'system').map((m: { content: unknown }) => m.content);
    const tools = body.tools as Array<{ function: { name: string } }>;
    const rows = [['system', toks(system)], ...String(system[0]).split('\n\n').map((p) => [`  system part: ${p.slice(0, 40).replace(/\n/g, ' ')}`, toks(p)] as const).filter(([, t]) => t > 60), ...tools.map((t) => [t.function.name, toks(t)] as const)];
    // The project's folder is in the prompt, and its length differs per machine and user name: counted as one character.
    const inBody = JSON.stringify(JSON.stringify(cwd).slice(1, -1)).slice(1, -1);
    const text = JSON.stringify(body);
    expect(text).toContain(inBody);
    // So are the line ends: a Windows checkout can turn those of the guidance files into two characters.
    const total = Math.ceil(text.replaceAll(inBody, '.').replace(/(?<!\\)\\r\\n/g, '\\n').length / 4);
    console.log(`prompt tokens (chars/4): total ${total}\n${rows.map(([n, t]) => `${String(t).padStart(6)}  ${n}`).join('\n')}`);
    expect(total).toBeLessThanOrEqual(BUDGET);
  }, 60_000);

  it('nothing is pinned by default, so the web tools are not sent; a web pin the person adds after the one-time drop is sent', async () => {
    const a = await world();
    dropWebPins(a.store);
    a.r.push({ text: 'hi' });
    a.s.message('yo');
    await a.s.idle();
    const names = (q: { body: { tools: Array<{ function: { name: string } }> } }) => q.body.tools.map((x) => x.function.name);
    expect(names(a.r.fake.requests[0]!)).not.toContain('web_search');
    const b = await world();
    dropWebPins(b.store);
    b.store.putSetting('loader.pinned', ['tool:web_search']);
    b.r.push({ text: 'hi' });
    b.s.message('yo');
    await b.s.idle();
    expect(names(b.r.fake.requests[0]!)).toContain('web_search');
  }, 60_000);
  it('every tool that is not fixed is still found by reins_find and loads with reins_load', async () => {
    const { r, s } = await world();
    r.push({ text: 'hi' });
    s.message('yo');
    await s.idle();
    const fixed = (r.fake.requests[0]!.body.tools as Array<{ function: { name: string } }>).map((t) => t.function.name);
    // The fixed list is the loader and the memory tool and the helper tool; nothing else is sent in full on the first message.
    for (const n of fixed.filter((x) => x.startsWith('reins_'))) expect(FIXED_TOOLS.has(n)).toBe(true);
    for (const spec of AGENT_TOOL_SPECS.filter((t) => !FIXED_TOOLS.has(t.name))) {
      r.push({ toolCalls: [{ id: 'f', name: 'reins_load', args: JSON.stringify({ id: `tool:${spec.name}` }) }] }, { text: 'ok' });
      s.message(`load ${spec.name}`);
      await s.idle();
      const last = r.fake.requests.at(-1)!.body.messages.at(-1);
      expect(JSON.stringify(last)).toContain(spec.name);
    }
    for (const pin of WEB_PINS) {
      r.push({ toolCalls: [{ id: 'h', name: 'reins_find', args: JSON.stringify({ query: pin.replace('tool:', '').replace('_', ' ') }) }] }, { text: 'ok' });
      s.message(`find ${pin}`);
      await s.idle();
      expect(JSON.stringify(r.fake.requests.at(-1)!.body.messages.at(-1))).toContain(pin);
      r.push({ toolCalls: [{ id: 'g', name: 'reins_load', args: JSON.stringify({ id: pin }) }] }, { text: 'ok' });
      s.message(`load ${pin}`);
      await s.idle();
      expect(JSON.stringify(r.fake.requests.at(-1)!.body.messages.at(-1))).toContain(pin.replace('tool:', ''));
    }
  }, 120_000);
});
