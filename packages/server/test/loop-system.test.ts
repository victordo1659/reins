// W17 T4: the loop's system prompt (order, work rules, project files), the system tail, the cache breakpoint, and the backend tools from hostConfig.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Decision, OpenOptions, ToolRequest } from '@reins/core';
import { readAgents, readInstructions, systemPrompt } from '../src/loop/system.js';
import { TOOLS } from '../src/loop/tools.js';
import type { HostConfig } from '../src/mods/types.js';
import { WIRES, loopTmp, rig, toolResults, type Rig, type WireId } from './loop-harness.js';

const NONCE = 'a'.repeat(32);
const parts = (o: Partial<Parameters<typeof systemPrompt>[0]> = {}) => ({ cwd: '/work/proj', platform: 'linux' as NodeJS.Platform, tools: ['Read', 'Bash'], nonce: NONCE, ...o });
const plain = { redact: (t: string, max?: number) => (max === undefined ? t : t.slice(0, max)), redactAll: (t: string) => t };
const ALLOW = async (_q?: ToolRequest): Promise<Decision> => ({ behavior: 'allow' });

describe('file work goes through the file tools', () => {
  it('the system prompt says so when Write is offered, and not when it is not', () => {
    const on = systemPrompt(parts({ tools: ['Read', 'Write', 'Edit', 'Bash'] })).system;
    expect(on).toContain('Use Read, Write, Edit, Glob and Grep');
    expect(on).toContain('not shell commands');
    expect(systemPrompt(parts()).system).not.toContain('not shell commands');
  });

  it('both shell tool descriptions say so', () => {
    for (const name of ['Bash', 'PowerShell']) {
      const d = TOOLS.find((t) => t.name === name)!.description;
      expect(d).toContain('use Read, Write, Edit, Glob and Grep');
      expect(d).toContain('heredocs');
    }
  });
});

describe('systemPrompt: order and the tail', () => {
  it('who, work rules, guidance, backend guidance, project files, memory; the trust note is only in the tail', () => {
    const { system, tail } = systemPrompt(parts({
      workRules: 'RULES-TEXT', guidance: ['GUIDE-ONE', 'GUIDE-TWO'], instructions: [{ name: 'AGENTS.md', text: 'Use tabs.' }, { name: 'CLAUDE.md', text: 'Be kind.' }], memory: '## Memory\nM-TEXT',
    }));
    const at = ['coding agent working in', 'RULES-TEXT', 'GUIDE-ONE', 'GUIDE-TWO', '[AGENTS.md begins]', '[CLAUDE.md begins]', 'M-TEXT'].map((s) => system.indexOf(s));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(system).not.toContain('REINS CARD');
    expect(system).not.toContain('## Reins cards');
    expect(tail).toContain(`[REINS CARD ${NONCE}:`);
    expect(tail).toContain('## Reins cards');
  });

  it('workRules text stands in the How to work section; none gives no section and no built-in rules', () => {
    expect(systemPrompt(parts({ workRules: 'Do it well.' })).system).toContain('## How to work\nDo it well.');
    const none = systemPrompt(parts()).system;
    expect(none).not.toContain('How to work');
    expect(none).not.toContain('Read a file before you edit it.');
  });

  it('each project file has its own section with its name', () => {
    const { system } = systemPrompt(parts({ instructions: [{ name: 'AGENTS.md', text: 'A' }, { name: 'CLAUDE.md', text: 'B' }] }));
    expect(system).toContain('## Project instructions (AGENTS.md)');
    expect(system).toContain('[CLAUDE.md begins]\nB\n[CLAUDE.md ends]');
    expect(system).toContain('## Project instructions (CLAUDE.md)');
  });
});

describe('readInstructions', () => {
  let cwd = '';
  const read = (names?: string[]) => readInstructions({ cwd, home: path.join(cwd, '..', 'no-home'), platform: process.platform, ...plain, ...(names ? { names } : {}) });
  const put = (name: string, text: string) => fs.writeFileSync(path.join(cwd, name), text);
  afterEach(() => fs.rmSync(cwd, { recursive: true, force: true }));

  it('the default is AGENTS.md alone', () => {
    cwd = loopTmp('reins-instr-');
    put('AGENTS.md', 'a\n');
    put('CLAUDE.md', 'c\n');
    expect(read()).toEqual([{ name: 'AGENTS.md', text: 'a\n' }]);
  });

  it('every listed file is read, in the order listed; an absent one is left out', () => {
    cwd = loopTmp('reins-instr-');
    put('AGENTS.md', 'a\n');
    put('CLAUDE.md', 'c\n');
    expect(read(['CLAUDE.md', 'MISSING.md', 'AGENTS.md']).map((f) => f.name)).toEqual(['CLAUDE.md', 'AGENTS.md']);
  });

  it('a file with the same text as one already read is skipped', () => {
    cwd = loopTmp('reins-instr-');
    put('AGENTS.md', 'same\n');
    put('CLAUDE.md', 'same\n');
    expect(read(['AGENTS.md', 'CLAUDE.md']).map((f) => f.name)).toEqual(['AGENTS.md']);
  });

  it('the guards of each file hold: a folder with that name is ignored, a cut file says its own name', () => {
    cwd = loopTmp('reins-instr-');
    fs.mkdirSync(path.join(cwd, 'CLAUDE.md'));
    put('AGENTS.md', 'x'.repeat(30_000));
    const got = read(['CLAUDE.md', 'AGENTS.md']);
    expect(got.map((f) => f.name)).toEqual(['AGENTS.md']);
    expect(got[0]!.text.endsWith('[AGENTS.md cut]')).toBe(true);
    expect(readAgents({ cwd, home: path.join(cwd, '..', 'no-home'), platform: process.platform, ...plain })).toBe(got[0]!.text);
  });
});

describe.each(WIRES)('a loop turn, on %s', (wireId) => {
  const rigs: Rig[] = [];
  afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
  const make = async (wire: WireId, o: Parameters<typeof rig>[1] = {}) => { const r = await rig(wire, o); rigs.push(r); return r; };
  const sys = (r: Rig, i = 0) => r.fake.requests[i]!.body;

  it('the trust note goes last: after the project files, in the tail', async () => {
    const cwd = loopTmp('reins-sys-');
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'Be brief.\n');
    const r = await make(wireId);
    r.push({ text: 'hi' });
    await (await r.open({ cwd, workRules: 'WORK-RULES', guidance: 'GUIDE' })).turn('go');
    const text: string = wireId === 'openai-chat' ? sys(r).messages[0].content : sys(r).system;
    expect(text.indexOf('WORK-RULES')).toBeLessThan(text.indexOf('GUIDE'));
    expect(text.indexOf('GUIDE')).toBeLessThan(text.indexOf('[AGENTS.md begins]'));
    expect(text.indexOf('[AGENTS.md ends]')).toBeLessThan(text.indexOf('REINS CARD'));
  });

  it('a manifest with instructions reads each file it names', async () => {
    const cwd = loopTmp('reins-sys-');
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'From agents.\n');
    fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'From claude.\n');
    const r = await make(wireId, { manifest: { instructions: ['AGENTS.md', 'CLAUDE.md'] } });
    r.push({ text: 'hi' });
    await (await r.open({ cwd })).turn('go');
    const text = JSON.stringify(sys(r));
    expect(text).toContain('From agents.');
    expect(text).toContain('From claude.');
  });
});

describe('the Messages wire: system blocks', () => {
  const rigs: Rig[] = [];
  afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
  const turn = async (manifest: object, open: Partial<OpenOptions> = {}) => {
    const r = await rig('anthropic-messages', { manifest });
    rigs.push(r);
    r.push({ text: 'hi' });
    await (await r.open({ cwd: loopTmp('reins-blocks-'), ...open })).turn('go');
    return r.fake.requests[0]!.body;
  };

  it('a caching manifest with systemFirst: [systemFirst] [system + cache_control] [tail]', async () => {
    const body = await turn({ systemFirst: 'FIRST LINE.', body: { cache_control: { type: 'ephemeral' } } }, { workRules: 'WORK' });
    expect(body.system).toHaveLength(3);
    expect(body.system[0]).toEqual({ type: 'text', text: 'FIRST LINE.' });
    expect(body.system[1].text).toContain('WORK');
    expect(body.system[1].text).not.toContain('REINS CARD');
    expect(body.system[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(body.system[2].text).toContain('REINS CARD');
    expect(body.system[2].cache_control).toBeUndefined();
    expect(body.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('the breakpoint is only there when the body has cache_control', async () => {
    const body = await turn({ systemFirst: 'FIRST LINE.' });
    expect(body.system).toHaveLength(3);
    expect(JSON.stringify(body.system)).not.toContain('cache_control');
    expect('cache_control' in body).toBe(false);
  });

  it('no systemFirst and no caching: one plain string, as today, with the note at its end', async () => {
    const body = await turn({});
    expect(typeof body.system).toBe('string');
    expect(body.system).toMatch(/REINS CARD[\s\S]*$/);
  });

  it('no systemFirst, caching: the system block and the tail, breakpoint on the system block', async () => {
    const body = await turn({ body: { cache_control: { type: 'ephemeral' } } });
    expect(body.system).toHaveLength(2);
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(body.system[1].text).toContain('REINS CARD');
  });
});

describe('the chat wire: system and tail', () => {
  it('one system message holds both', async () => {
    const r = await rig('openai-chat');
    try {
      r.push({ text: 'hi' });
      await (await r.open({ cwd: loopTmp('reins-chat-'), workRules: 'WORK' })).turn('go');
      const msgs = r.fake.requests[0]!.body.messages as Array<{ role: string; content: string }>;
      expect(msgs.filter((m) => m.role === 'system')).toHaveLength(1);
      expect(msgs[0]!.content.indexOf('WORK')).toBeLessThan(msgs[0]!.content.indexOf('REINS CARD'));
    } finally {
      await r.cleanup();
    }
  });
});

describe('backend tools from hostConfig', () => {
  const rigs: Rig[] = [];
  afterEach(async () => { for (const r of rigs.splice(0)) await r.cleanup(); });
  const SCHEMA = { type: 'object', properties: { q: { type: 'string' } } };
  const CFG: HostConfig = { tools: [{ name: 'mem_query', description: 'Ask the notes', schema: SCHEMA }, { name: 'Read', description: 'HOST READ', schema: {} }], guidance: 'BACKEND-GUIDE' };
  const make = async (hostConfig: (h: string) => Promise<HostConfig | undefined>) => {
    const r = await rig('anthropic-messages', { strictPairs: true, host: { hostConfig } });
    rigs.push(r);
    return r;
  };
  const policy = () => ({ mode: 'write' as const, guards: [], allowShell: true });

  it('are in req.tools after the loop tools, reach onAgentTool, and their guidance is in the prompt after opts.guidance', async () => {
    const asked = vi.fn(async (_h: string) => CFG);
    const r = await make(asked);
    r.push({ toolCalls: [{ id: 'a', name: 'mem_query', args: '{"q":"x"}' }] }, { text: 'done' });
    const ran: Array<[string, unknown]> = [];
    const s = await r.open({ cwd: loopTmp('reins-bt-'), policy, onApprove: ALLOW, guidance: 'OWN-GUIDE', onAgentTool: async (n, a) => { ran.push([n, a]); return 'NOTE ANSWER'; } });
    await s.turn('go');
    const tools = r.fake.requests[0]!.body.tools as Array<{ name: string; description: string; input_schema: unknown }>;
    expect(tools).toContainEqual({ name: 'mem_query', description: 'Ask the notes', input_schema: SCHEMA });
    expect(tools.filter((t) => t.name === 'Read')).toHaveLength(1);
    expect(tools.find((t) => t.name === 'Read')!.description).not.toContain('HOST READ');
    expect(ran).toEqual([['mem_query', { q: 'x' }]]);
    expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toBe('NOTE ANSWER');
    const system: string = r.fake.requests[0]!.body.system;
    expect(system.indexOf('OWN-GUIDE')).toBeLessThan(system.indexOf('BACKEND-GUIDE'));
    expect(system).not.toContain('mem_query'); // W58: the prompt no longer lists the tool names; the tool list has them
    expect(asked).toHaveBeenCalledWith('reins');
  });

  it('hostConfig is asked once per turn, not per call (an MCP server added mid-chat shows up at the next turn)', async () => {
    const asked = vi.fn(async (_h: string) => CFG);
    const r = await make(asked);
    r.push({ toolCalls: [{ id: 'a', name: 'mem_query', args: '{}' }] }, { text: 'one' }, { text: 'two' });
    const s = await r.open({ cwd: loopTmp('reins-bt-'), policy, onApprove: ALLOW, onAgentTool: async () => 'x' });
    await s.turn('a');
    await s.turn('b');
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('with no onAgentTool the backend is not asked and no tool is listed', async () => {
    const asked = vi.fn(async (_h: string) => CFG);
    const r = await make(asked);
    r.push({ text: 'hi' });
    await (await r.open({ cwd: loopTmp('reins-bt-'), policy })).turn('go');
    expect(asked).not.toHaveBeenCalled();
    expect(JSON.stringify(r.fake.requests[0]!.body.tools)).not.toContain('mem_query');
  });

  it('a hostConfig that throws or answers nothing leaves the turn as it was', async () => {
    for (const ask of [async () => { throw new Error('down'); }, async () => undefined]) {
      const r = await make(ask);
      r.push({ text: 'hi' });
      const res = await (await r.open({ cwd: loopTmp('reins-bt-'), policy, onAgentTool: async () => 'x' })).turn('go');
      expect(res.text).toBe('hi');
      expect(JSON.stringify(r.fake.requests[0]!.body.tools)).not.toContain('mem_query');
    }
  });
});

describe('systemPrompt: the skills line', () => {
  const base = { workRules: 'R', guidance: ['G'], instructions: [{ name: 'AGENTS.md', text: 'Use tabs.' }] };
  it('comes after the project files and before the memory', () => {
    const { system } = systemPrompt(parts({ ...base, skills: 'SKILLS-LINE', memory: 'M-TEXT' }));
    const at = ['[AGENTS.md ends]', 'SKILLS-LINE', 'M-TEXT'].map((s) => system.indexOf(s));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('a memory change leaves the prompt up to the skills line as it was', () => {
    const a = systemPrompt(parts({ ...base, skills: 'SKILLS-LINE', memory: 'M-ONE' })).system;
    const b = systemPrompt(parts({ ...base, skills: 'SKILLS-LINE', memory: 'M-TWO, longer' })).system;
    const upTo = (s: string) => s.slice(0, s.indexOf('SKILLS-LINE') + 'SKILLS-LINE'.length);
    expect(upTo(a)).toBe(upTo(b));
    expect(a).not.toBe(b);
  });
  it('none: no line', () => {
    expect(systemPrompt(parts({ ...base })).system).toBe(systemPrompt(parts({ ...base, skills: '' })).system);
  });
});

describe('the skills line reaches the prompt through open', () => {
  it('open({ skills }) puts the line in the system prompt, before the memory', async () => {
    const r = await rig('anthropic-messages', {});
    try {
      r.push({ text: 'hi' });
      const s = await r.open({ cwd: loopTmp('reins-sk-'), policy: () => ({ mode: 'write', guards: [], allowShell: true }), skills: 'SKILLS-LINE', memory: 'M-TEXT' });
      await s.turn('go');
      const sys = JSON.stringify(r.fake.requests[0]!.body.system);
      expect(sys).toContain('SKILLS-LINE');
      expect(sys.indexOf('SKILLS-LINE')).toBeLessThan(sys.indexOf('M-TEXT'));
    } finally { await r.cleanup(); }
  });
});