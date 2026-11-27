// W23 T3: skills in a chat: reins_skill offered only with a usable skill and never asked, the skills line passed to open, and the user's attach
// (idle: the skill text goes with the message; busy: a steer that tells the agent to load it; with tags: refused).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Decision, EngineSession, OpenOptions } from '@reins/core';
import { fillWords } from '../src/tool-words.js';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { findSkills } from '../src/skills.js';
import { openStore } from '../src/store.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-sk-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const skill = (home: string, name: string, front: string, body: string) => {
  const dir = path.join(home, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n${front}\n---\n${body}\n`);
  return dir;
};
const NOTES_BODY = 'Read the git log, then write the notes.';

const STUB = (skills: NonNullable<NonNullable<SessionDeps['agentTools']>['skills']>): NonNullable<SessionDeps['agentTools']> => ({
  repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
  stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined, templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
  skills,
});

interface Opts { skills?: boolean; auto?: boolean; hold?: boolean }

async function setup(o: Opts = {}) {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  if (o.skills !== false) {
    skill(home, 'release-notes', 'description: Write release notes from the git log', NOTES_BODY);
    skill(home, 'hidden-one', 'description: Only the user picks me\ndisable-model-invocation: true', 'Hidden body.');
    fs.writeFileSync(path.join(home, 'skills', 'release-notes', 'extra.md'), 'EXTRA FILE');
  }
  const opens: OpenOptions[] = [];
  const approvals: Array<(r: { tool: string; input: unknown; agent?: string }) => Promise<Decision>> = [];
  const sent: string[] = [];
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const makeEngine: MakeEngine = ({ onApprove }) => {
    approvals.push(onApprove);
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (t) => { sent.push(t); if (o.hold && sent.length === 1) await held; return { text: 'ok', events: [], cost: 0 }; },
        };
        return s;
      },
    };
  };
  const deps: SessionDeps = { store, makeEngine, dir: tmp(), agentTools: STUB((c) => findSkills({ home, cwd: c, sources: [] })) };
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  if (o.auto) store.updateSession('s1', { autoApprove: true });
  const s = openSession(deps, row, true);
  const rows = () => store.readLog('s1');
  return { s, opens, approvals, sent, rows, release, cwd, home };
}
type World = Awaited<ReturnType<typeof setup>>;
const first = async (w: World) => { expect(w.s.message('go')).toEqual({ ok: true }); await w.s.idle(); };
const names = (o: OpenOptions) => (o.agentTools ?? []).map((t) => t.name);
const callSkill = async (w: World, input: unknown) => {
  const d = await w.approvals[0]!({ tool: 'mcp__reins__reins_skill', input, agent: 'reins_skill' });
  expect(d).toEqual({ behavior: 'allow' });
  return w.opens[0]!.onAgentTool!('reins_skill', input);
};

describe('reins_skill: offered, never asks, answers', () => {
  it('is offered only when the chat has a usable skill, and the skills line goes to open', async () => {
    const w = await setup();
    await first(w);
    expect(names(w.opens[0]!)).toContain('reins_skill');
    expect(w.opens[0]!.skills).toContain('Skills (load one with reins_skill before you start, when the task fits it):');
    expect(w.opens[0]!.skills).toContain('- release-notes: Write release notes from the git log');
    expect(w.opens[0]!.skills).not.toContain('hidden-one');
    const none = await setup({ skills: false });
    await first(none);
    expect(names(none.opens[0]!)).not.toContain('reins_skill');
    expect(none.opens[0]!.skills).toBeUndefined();
  });

  it('a user-only skill alone makes no line but the tool is still offered (it can be loaded by name)', async () => {
    const w = await setup();
    fs.rmSync(path.join(w.home, 'skills', 'release-notes'), { recursive: true });
    await first(w);
    expect(names(w.opens[0]!)).toContain('reins_skill');
    expect(w.opens[0]!.skills).toBeUndefined();
  });

  it('never asks, even with auto-approve off, and its tool row words hold the name', async () => {
    const w = await setup();
    await first(w);
    const text = await callSkill(w, { name: 'release-notes' });
    expect(w.rows().filter((r) => r.type === 'question')).toEqual([]);
    expect(text).toContain(`[skill release-notes begins]\n${NOTES_BODY}\n[skill release-notes ends]`);
    expect(text).toContain('- extra.md');
    const spec = AGENT_TOOL_SPECS.find((t) => t.name === 'reins_skill')!;
    expect(fillWords(spec.words!, { name: 'release-notes' })).toBe('Load the skill release-notes.');
  });

  it('the yes is good for one call, like every agent tool', async () => {
    const w = await setup();
    await first(w);
    await callSkill(w, { name: 'release-notes' });
    expect(await w.opens[0]!.onAgentTool!('reins_skill', { name: 'release-notes' })).toMatch(/not approve/);
  });

  it('no name lists every skill but a user-only one; a file reads one file; an unknown name says so', async () => {
    const w = await setup();
    await first(w);
    const list = await callSkill(w, {});
    expect(list).toContain('release-notes');
    expect(list).toContain('Write release notes from the git log');
    expect(list).not.toContain('hidden-one');
    expect(await callSkill(w, { name: 'release-notes', file: 'extra.md' })).toBe('EXTRA FILE');
    expect(await callSkill(w, { name: 'release-notes', file: '../hidden-one/SKILL.md' })).toMatch(/^Blocked by Reins/);
    expect(await callSkill(w, { name: 'nope' })).toBe('There is no skill "nope". The skills line names them.');
  });
});

describe('the user picks a skill', () => {
  it('idle: the skill text goes with the message, a note row says so, the message row keeps the user\'s own text', async () => {
    const w = await setup();
    expect(w.s.message('write the notes', [], undefined, ['release-notes'])).toEqual({ ok: true });
    await w.s.idle();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toContain(`[skill release-notes begins]\n${NOTES_BODY}`);
    expect(w.sent[0]).toContain('- extra.md');
    expect(w.sent[0]!.endsWith('write the notes')).toBe(true);
    const rows = w.rows();
    expect(rows.find((r) => r.type === 'message')!.data).toMatchObject({ role: 'user', text: 'write the notes' });
    expect(rows.filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text)).toContain('Skill release-notes is attached to this message.');
  });

  it('a user-only skill can be attached by the user', async () => {
    const w = await setup();
    w.s.message('do it', [], undefined, ['hidden-one']);
    await w.s.idle();
    expect(w.sent[0]).toContain('Hidden body.');
  });

  it('busy: the steer starts with the load line, then the text; no row holds the skill body', async () => {
    const w = await setup({ hold: true });
    expect(w.s.message('first')).toEqual({ ok: true });
    await vi_waitFor(() => w.sent.length === 1);
    expect(w.s.message('and the notes', [], undefined, ['release-notes'])).toEqual({ ok: true });
    const queued = w.opens[0]!.pendingCards!();
    expect(queued).toEqual(['Load the skill release-notes with reins_skill now and follow it.\n\nand the notes']);
    expect(JSON.stringify(w.rows())).not.toContain(NOTES_BODY);
    expect(w.rows().filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text)).toContain('Skill release-notes is attached to this message.');
    w.release();
    await w.s.idle();
  });

  it('skills with tags are refused with words, and so is an unknown skill', async () => {
    const w = await setup();
    expect(w.s.message('x', [{ tag: 'read-only' }], undefined, ['release-notes'])).toMatchObject({ ok: false, code: 400, error: 'Skills and tags cannot go in one message.' });
    expect(w.s.message('x', [], undefined, ['nope'])).toMatchObject({ ok: false, code: 400, error: 'There is no skill "nope".' });
    expect(w.rows().filter((r) => r.type === 'message')).toEqual([]);
  });
});

async function vi_waitFor(ok: () => boolean) {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
}
