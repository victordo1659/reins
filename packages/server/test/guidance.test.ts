// W13 T1: the `guidance` part of a skills mod, `guidanceOf`, the shipped guidance mod, and the add-feature template.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { startMods } from '../src/engines.js';
import { kindOf } from '../src/mods/kinds.js';
import type { Mods } from '../src/mods/types.js';
import { guidanceOf, listTemplates, templateText } from '../src/templates.js';
import { tempHome } from './mods-harness.js';

const PROTOCOL = 'anthropic-messages';
// The part and protocol go in guidance; every other key stays at the top.
const gd = (id: string, over: Record<string, unknown> = {}) => {
  const { protocol, part, ...top } = { protocol: PROTOCOL, ...over } as { protocol?: unknown; part?: unknown } & Record<string, unknown>;
  return { reins: 1, id, kind: 'skills', version: '1.0.0', label: id, description: `The ${id} mod`, order: 20, guidance: { ...(protocol !== undefined ? { protocol } : {}), ...(part !== undefined ? { part } : {}) }, ...top };
};
const homes: Array<ReturnType<typeof tempHome>> = [];
const opened: Mods[] = [];
afterAll(() => { for (const m of opened) m.dispose(); for (const h of homes) h.cleanup(); });

/** A temp home with the given user mods (id to manifest and files), started and ready. */
async function open(user: Record<string, [unknown, Record<string, string>?]> = {}, disabled: string[] = []): Promise<Mods> {
  const h = tempHome();
  homes.push(h);
  for (const [id, [manifest, files]] of Object.entries(user)) h.writeMod(id, manifest, files);
  if (disabled.length) fs.writeFileSync(path.join(h.home, 'disabled-mods.json'), JSON.stringify(disabled));
  const m = await startMods({ dir: h.home, env: {} });
  opened.push(m);
  return m;
}
const check = (raw: Record<string, unknown>) => {
  const k = kindOf('skills');
  expect(k, 'kind skills').toBeDefined();
  return k ? k.validate(raw, { id: String(raw.id), registry: undefined as never, source: 'user' }) : ['no such kind'];
};

describe('the guidance part of a skills mod', () => {
  it('accepts a good manifest and refuses code, a bad order and a bad protocol', () => {
    expect(check(gd('mine'))).toEqual([]);
    expect(check(gd('mine', { main: 'x.js' }))).toHaveLength(1);
    expect(check(gd('mine', { order: 'x' }))).toHaveLength(1);
    expect(check(gd('mine', { protocol: undefined }))).toEqual([]); // no protocol: the words are for every protocol
    expect(check(gd('mine', { part: 'work' }))).toEqual([]);
    expect(check(gd('mine', { part: 'a\nb' }))).toHaveLength(1);
    expect(check(gd('mine', { protocol: 'a\nb' }))).toHaveLength(1);
    expect(check(gd('mine', { protocol: '' }))).toHaveLength(1);
    expect(check(gd('mine', { protocol: 'a'.repeat(101) }))).toHaveLength(1);
    expect(check(gd('mine', { protocol: 'a'.repeat(100) }))).toEqual([]);
  });
});

describe('guidanceOf', () => {
  it('joins every .md file in name order with a blank line', async () => {
    const m = await open({ mine: [gd('mine'), { 'b.md': 'BEE', 'a.md': 'AY', 'c.txt': 'NO' }] });
    expect(guidanceOf(m, PROTOCOL)).toBe('AY\n\nBEE');
  });

  it('refuses a file that is a link to outside the folder', async () => {
    const outside = path.join(os.tmpdir(), `reins-outside-${process.pid}.md`);
    fs.writeFileSync(outside, 'OUTSIDE');
    try {
      const h = tempHome();
      homes.push(h);
      const dir = h.writeMod('mine', gd('mine'), { 'a.md': 'AY' });
      try { fs.symlinkSync(outside, path.join(dir, 'b.md'), 'file'); } catch { return; } // no link rights on this machine: nothing to prove
      const m = await startMods({ dir: h.home, env: {} });
      opened.push(m);
      expect(guidanceOf(m, PROTOCOL)).toBeUndefined();
    } finally { fs.rmSync(outside, { force: true }); }
  });

  it.each([['8 KB', 8 * 1024, true], ['over 8 KB', 8 * 1024 + 1, false]])('with %s of rules', async (_n, size, ok) => {
    const m = await open({ mine: [gd('mine', { order: 30 }), { 'a.md': 'x'.repeat(size) }] });
    expect(guidanceOf(m, PROTOCOL)).toBe(ok ? 'x'.repeat(size) : undefined);
  });

  it('a mod of another protocol is ignored; the highest order of the right protocol wins', async () => {
    const m = await open({
      other: [gd('other', { order: 90, protocol: 'openai-chat' }), { 'a.md': 'OTHER' }],
      low: [gd('low', { order: 5 }), { 'a.md': 'LOW' }],
      high: [gd('high', { order: 50 }), { 'a.md': 'HIGH' }],
    });
    expect(guidanceOf(m, PROTOCOL)).toBe('HIGH');
    expect(guidanceOf(m, 'openai-chat')).toBe('OTHER');
    expect(guidanceOf(m, 'nobody')).toContain('reins_parallel'); // no mod names this protocol: the bundled general one answers
  });

  it('a disabled mod gives none', async () => {
    const m = await open({}, ['guidance-claude-code']);
    expect(guidanceOf(m, PROTOCOL)).toBeUndefined();
  });
});

describe('guidanceOf: general mods and parts', () => {
  it('a mod that names the protocol beats a general one; a general one serves any protocol', async () => {
    const m = await open({
      general: [gd('general', { order: 90, protocol: undefined }), { 'a.md': 'GENERAL' }],
      named: [gd('named', { order: 5, protocol: 'openai-chat' }), { 'a.md': 'NAMED' }],
    });
    expect(guidanceOf(m, 'openai-chat')).toBe('NAMED');
    expect(guidanceOf(m, 'anything-else')).toBe('GENERAL');
  });

  it('a part is returned only when asked for, and a plain ask never returns a part', async () => {
    const m = await open({ extra: [gd('extra', { order: 99, protocol: undefined, part: 'bits' }), { 'a.md': 'BITS' }] });
    expect(guidanceOf(m, PROTOCOL)).not.toContain('BITS');
    expect(guidanceOf(m, PROTOCOL, 'bits')).toBe('BITS');
    expect(guidanceOf(m, PROTOCOL, 'nope')).toBeUndefined();
  });
});

describe('the shipped work rules', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'mods');

  it('load as part work for every protocol, hold the ten rules and name no provider', async () => {
    const m = await open();
    expect(m.mods.find((x) => x.id === 'guidance-work')).toMatchObject({ kind: 'skills', source: 'bundled', problems: [] });
    expect(m.problems).toEqual([]);
    for (const proto of [PROTOCOL, 'openai-chat']) expect(guidanceOf(m, proto, 'work'), proto).toBeDefined();
    const text = guidanceOf(m, 'anthropic-messages', 'work') ?? '';
    for (const s of [
      'Change file contents only with Edit and Write, never with shell commands or scripts. To move, rename or delete a file, use the shell (an emptied file is not a deleted one).',
      'Read a file before you edit it. Prefer Edit to rewriting a whole file.',
      'Find code with Grep and Glob. Read only the parts you need.',
      'Put several independent tool calls in one reply.',
      'After changes, run the project',
      'Keep working until the job is done. When told to work alone, do not stop to ask.',
      'Do not commit unless asked.',
      'Work in the project folder unless the job needs a file elsewhere (Reins asks the user; undo does not cover it). In a parallel task, never leave your copy.',
      'Never run git push, git reset --hard, rm -rf or other destructive or outward-facing commands unless the user asked for them in this conversation.',
      'Say when you are unsure.',
    ]) expect(text, s).toContain(s);
    expect(text).not.toMatch(/claude|anthropic|openai|knowl/i);
    expect(text).not.toContain('â€”');
    // the plain ask does not carry the work rules, and the work ask does not carry the guidance
    expect(guidanceOf(m, PROTOCOL) ?? '').not.toContain('Say when you are unsure.');
    expect(text).not.toContain('reins_parallel');
  });

  it('the guidance mod names no protocol, so loop chats get it too', async () => {
    const man = JSON.parse(fs.readFileSync(path.join(dir, 'guidance-claude-code', 'mod.json'), 'utf8')) as Record<string, unknown>;
    expect((man.guidance as Record<string, unknown>).protocol).toBeUndefined();
    const m = await open();
    expect(guidanceOf(m, 'anthropic-messages')).toContain('reins_find');
  });
});

describe('the shipped guidance mod', () => {
  it('loads and says the rules in plain words', async () => {
    const m = await open();
    expect(m.mods.find((x) => x.id === 'guidance-claude-code')).toMatchObject({ kind: 'skills', source: 'bundled', problems: [] });
    expect(m.problems).toEqual([]);
    const text = guidanceOf(m, PROTOCOL) ?? '';
    expect(text).not.toBe('');
    expect(text).not.toContain('npm test');
    expect(text).not.toContain('â€”');
    const tool = (n: string) => AGENT_TOOL_SPECS.find((t) => t.name === n)!.description;
    expect(tool('reins_parallel')).toContain('Do not ask the user in the chat');
    expect(text).toContain('before you change any file');
    expect(text).toContain('reins_parallel');
    expect(text.indexOf('Use `reins_helpers`')).toBeGreaterThan(-1);
    expect(text).not.toContain('load tool:reins_helpers');
    expect(text.indexOf('Use `reins_helpers`')).toBeLessThan(text.indexOf('`reins_parallel` is for'));
    expect(tool('reins_helpers')).toContain('without it a helper only reads');
    expect(text).toContain('reins_run_playbook');
    expect(text).toContain('reins_skill');
    expect(text).toContain('reins_memory');
    expect(text).toContain('without asking');
    expect(text).toContain('forget');
    expect(text).not.toMatch(/knowl/i);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(8 * 1024);
  });

  it('is at most 2,700 characters', async () => {
    const m = await open();
    expect((guidanceOf(m, PROTOCOL) ?? '').length).toBeLessThanOrEqual(2700);
  });
});

describe('the add-feature template', () => {
  it('is not broken and has no npm test step', async () => {
    const m = await open();
    expect(listTemplates(m).find((t) => t.id === 'template-add-feature')?.broken).toBeUndefined();
    const t = templateText(m, 'template-add-feature');
    if ('error' in t) throw new Error(t.error);
    expect(t.text).not.toContain('npm test');
    expect(t.text).toContain("> Run the project's test command and read the result. Say which tests still fail, if any.");
  });
});

describe('W15 guidance words', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'mods');
  const read = (p: string) => fs.readFileSync(path.join(dir, p), 'utf8');

  it('50-memory.md says one save per turn, near the end, and keeps facts out of the files when Knowl is there', () => {
    const t = read('guidance-claude-code/50-memory.md');
    expect(t).toContain('ONE reins_memory call');
    expect(t).toContain('near the end of the turn');
    expect(t).toContain('SHORT ALWAYS-ON RULES only');
    expect(t).toContain('when this chat has a long-term memory tool (it says so in its own instructions), save them there, once, and do not also write them here');
    expect(t).not.toContain('That includes a fact said in passing');
    expect(t).not.toContain('and at once');
  });

  it('the Knowl guidance says one place, and update instead of a second item', () => {
    const t = read('memory-knowl/guidance.md');
    expect(t).toContain('Save each thing in ONE place');
    expect(t).toContain('do NOT write them with reins_memory');
    expect(t).toContain('knowl_update (id, and the new title and content) instead of storing a new one');
  });

  it('the Knowl guidance says when to query (past work, people, preferences, decisions; not small talk) and to store verified findings during the work', () => {
    const t = read('memory-knowl/guidance.md');
    expect(t).toContain('touches past work, people, preferences or decisions, call knowl_query');
    expect(t).toContain('skip it for small talk');
    expect(t).not.toContain('recalled in the message');
    expect(t).not.toContain('call knowl_query once');
    expect(t).toContain('store what you verified yourself too');
    expect(t).toContain('could a fresh session get this back from memory alone');
    expect(t).toContain('Never store transcripts, secrets or noise');
  });

  it('20-playbook.md points at the loader', () => {
    const t = read('guidance-claude-code/20-playbook.md');
    for (const n of ['reins_find', 'reins_load', 'reins_call']) expect(t, n).toContain(n);
    expect(t).not.toContain('reins_find_playbook');
    expect(t).toContain('Inside a run Reins refuses helpers');
    expect(t).toContain('say in one line that this job suits a playbook, do one round, save it');
    expect(read('guidance-claude-code/30-parallel.md')).toContain('A list of separate fixes or review findings counts');
  });

  it('the guidance names every always-loaded tool, the fallback when a tool is deferred', async () => {
    const m = await open();
    const text = guidanceOf(m, PROTOCOL) ?? '';
    for (const n of ['reins_parallel', 'reins_run_playbook', 'reins_skill', 'reins_memory', 'reins_find', 'reins_load', 'reins_call']) expect(text, n).toContain(n);
    expect(text).not.toMatch(/reins_find_playbook|reins_save_playbook|reins_suggest_playbook|playbooks line/);
    const knowl = read('memory-knowl/guidance.md');
    expect(knowl).toContain('knowl_query');
    expect(knowl).toContain('knowl_store');
    expect(text).not.toContain('â€”');
    expect(knowl).not.toContain('â€”');
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(8 * 1024);
  });
});