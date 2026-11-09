import { describe, expect, it } from 'vitest';
import { TOOLS, noTool, offered, toolSpecs, OPTIONAL_TOOLS, type ToolCtx } from '../src/loop/tools.js';
import { WIRES, rig, toolResults } from './loop-harness.js';

const W3 = TOOLS.filter((t) => t.class !== 'shell' || t.name === 'Bash').map((t) => t.name);
const names = (body: any): string[] => (body.tools ?? []).map((t: any) => t.name ?? t.function?.name);
const prompt = (body: any): string => JSON.stringify({ system: body.system, messages: body.messages });
const call = (id: string, args: unknown) => ({ toolCalls: [{ id, name: 'Remember', args: JSON.stringify(args) }] });

describe('the Remember tool table', () => {
  it('is offered only with the option, last, and needs title and text', () => {
    expect(toolSpecs('linux').map((s) => s.name)).toEqual(W3);
    const on = toolSpecs('linux', { propose: true });
    expect(on.map((s) => s.name)).toEqual([...W3, 'Remember']);
    expect(on.at(-1)!.schema.required).toEqual(['title', 'text']);
    expect(OPTIONAL_TOOLS.map((t) => t.name)).toEqual(['Remember']);
  });

  it('noTool lists Remember only with the option', () => {
    expect(noTool('X', 'linux', true, { propose: true })).toContain('Remember');
    expect(noTool('X', 'linux', true)).not.toContain('Remember');
    expect(offered('linux').some((t) => t.name === 'Remember')).toBe(false);
  });

  it('run without ctx.propose answers Memory is off.', async () => {
    const t = OPTIONAL_TOOLS[0]!;
    expect(await t.run!({ title: 'a', text: 'b' }, {} as ToolCtx, { abs: '', root: '' })).toEqual({ text: 'Memory is off.', isError: true });
  });
});

describe.each(WIRES)('the loop offers Remember when the host says so, on %s', (wireId) => {
  it('follows on() on every turn, and sends the note to the host', async () => {
    let flag = false;
    const sent: Array<{ title: string; text: string }> = [];
    const r = await rig(wireId, { host: { propose: { on: () => flag, send: async (d) => (sent.push(d), { words: 'Proposed as a draft (d_00000000).' }) } } });
    try {
      r.push({ text: 'one' }, call('c1', { title: 't', text: 'x' }), { text: 'two' });
      const s = await r.open();
      await s.turn('hi');
      expect(names(r.fake.requests[0]!.body)).not.toContain('Remember');
      expect(prompt(r.fake.requests[0]!.body)).not.toContain('Remember');
      flag = true;
      const res = await s.turn('again');
      expect(names(r.fake.requests[1]!.body)).toContain('Remember');
      expect(prompt(r.fake.requests[1]!.body)).toContain('Remember');
      expect(res.text).toBe('two');
      expect(sent).toEqual([{ title: 't', text: 'x' }]);
      expect(toolResults(r.fake.requests[2]!.body).at(-1)).toEqual({ id: 'c1', content: 'Proposed as a draft (d_00000000).' });
    } finally {
      await r.cleanup();
    }
  });

  it('an isError answer of send is an error result', async () => {
    const r = await rig(wireId, { host: { propose: { on: () => true, send: async () => ({ words: 'Memory is off.', isError: true }) } } });
    try {
      r.push(call('c1', { title: 't', text: 'x' }), { text: 'ok' });
      const res = await (await r.open()).turn('go');
      expect(res.events!.find((e) => e.type === 'tool_result' && (e as { tool: string }).tool === 'Remember')).toMatchObject({ error: true, output: 'Memory is off.' });
    } finally {
      await r.cleanup();
    }
  });

  it('a host with no propose: Remember is an unknown tool', async () => {
    const r = await rig(wireId);
    try {
      r.push(call('c1', { title: 't', text: 'x' }), { text: 'ok' });
      await (await r.open()).turn('go');
      expect(toolResults(r.fake.requests[1]!.body)[0]!.content).toMatch(/^Reins has no tool Remember; use one of: Read, /);
    } finally {
      await r.cleanup();
    }
  });
});
