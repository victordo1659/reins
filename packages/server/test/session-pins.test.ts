// W27 T5a (spec 4.2): `loader.pinned` is read at open only. A pinned tool joins the tool list, a pinned skill joins the start text, an unknown pin gets a note.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineSession, OpenOptions } from '@reins/core';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { put as putMedia } from '../src/media.js';
import { findSkills } from '../src/skills.js';
import { usePack } from './pack-helper.js';

usePack();

const FAKE = path.join(import.meta.dirname, 'fixtures', 'mcp-fake.mjs');
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-pin-'))); tmps.push(d); return d; };
const pools: Array<ReturnType<typeof createMcpPool>> = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  for (const d of tmps.splice(0)) {
    for (let i = 0; i < 25; i++) {
      try { fs.rmSync(d, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
  }
});

const live = () => new AbortController().signal;

async function setup(pinned: string[], slow = 0) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  fs.mkdirSync(path.join(home, 'skills', 'release-notes'), { recursive: true });
  fs.writeFileSync(path.join(home, 'skills', 'release-notes', 'SKILL.md'), '---\nname: release-notes\ndescription: Write release notes from the git log\n---\nPIN-BODY-4417\n');
  const pool = createMcpPool({ env: () => ({ ...process.env }), key: () => undefined, putMedia: (buf, name) => putMedia(home, Readable.from([buf]), name, (s) => s) });
  pools.push(pool);
  await pool.sync([{ id: 'fake', label: 'Fake', command: `"${process.execPath}" "${FAKE}"${slow ? ` --slow-init ${slow}` : ''}` } as McpServer]);
  pool.open(cwd);
  if (!slow) await pool.one(cwd, 'fake', live());
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  const sent: string[] = [];
  const makeEngine: MakeEngine = (e) => {
    made.push(e);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (t) => { sent.push(t); return { text: 'ok', events: [], cost: 0 }; },
        };
        return s;
      },
    };
  };
  const deps: SessionDeps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), mcp: pool,
    agentTools: {
      repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: (c) => findSkills({ home, cwd: c, sources: [] }), mcpLabels: () => ['Fake'], blocks: () => [],
    },
    toolWords: (_p, tool) => ({ text: `Run ${tool}`, more: 0 }),
  };
  store.putSetting('loader.pinned', pinned);
  store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, store.getSession('s1')!, true);
  const notes = () => store.readLog('s1').filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
  const turn = async (text = 'go') => { expect(s.message(text)).toEqual({ ok: true }); await s.idle(); };
  return { s, opens, sent, notes, store, made, turn };
}
const names = (o: OpenOptions) => (o.agentTools ?? []).map((t) => t.name);

describe('pinned items', () => {
  it('a pinned mcp tool is in the first request tools, byte-identical over 3 turns, and a call by its name works', async () => {
    const w = await setup(['mcp:mcp__fake__echo']);
    await w.turn();
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call', 'mcp__fake__echo']);
    const before = JSON.stringify(w.opens[0]!.agentTools);
    await w.turn(); await w.turn();
    expect(w.opens).toHaveLength(1);
    expect(JSON.stringify(w.opens[0]!.agentTools)).toBe(before);
    const d = await w.made[0]!.onApprove({ tool: 'mcp__fake__echo', input: { text: 'hi' }, agent: 'mcp__fake__echo' });
    expect(d.behavior).toBe('allow');
    const out = await w.opens[0]!.onAgentTool!('mcp__fake__echo', { text: 'hi' });
    expect(typeof out === 'string' ? out : out.text).toContain('echo {"text":"hi"}');
  });

  it('a pinned tool of a server still starting, with no saved tool list, is waited for and is in the first tools', async () => {
    const w = await setup(['mcp:mcp__fake__echo'], 2);
    await w.turn();
    expect(w.notes().join(' ')).not.toContain('is not available now');
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call', 'mcp__fake__echo']);
  });

  it('a pinned skill: its text is in the start text, after the counts line', async () => {
    const w = await setup(['skill:release-notes']);
    await w.turn();
    expect(w.opens[0]!.skills).toMatch(/^Installed here: 1 skill, 1 MCP server \(Fake\).*\s\[skill release-notes begins\]\nPIN-BODY-4417/s);
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call']);
  });

  it('a pin changed mid-chat changes nothing until a reopen', async () => {
    const w = await setup(['skill:release-notes']);
    await w.turn();
    w.store.putSetting('loader.pinned', ['mcp:mcp__fake__echo']);
    await w.turn(); await w.turn();
    expect(w.opens).toHaveLength(1);
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call']);
  });

  it('an unknown pin gives the note and is left out', async () => {
    const w = await setup(['skill:nope', 'mcp:mcp__fake__missing']);
    await w.turn();
    expect(w.notes()).toContain('Pinned skill:nope is not available now; find it with reins_find.');
    expect(w.notes()).toContain('Pinned mcp:mcp__fake__missing is not available now; find it with reins_find.');
    expect(names(w.opens[0]!)).toEqual(['reins_helpers', 'reins_skill', 'reins_find', 'reins_load', 'reins_call']);
  });
});
