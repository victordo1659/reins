import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ChatNoteSettings, MemoryFilesGroup, MemorySettings, fileSizeWords, typedNumber } from '../src/MemorySettings.js';

vi.mock('../src/api.js', () => ({ get: vi.fn(() => new Promise(() => undefined)), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})), ApiError: class extends Error {} }));

// While seen.on, the first state of a render (the memory view) starts loaded, as after the GET answered.
const loaded = vi.hoisted(() => ({ on: false, seen: 0 }));
vi.mock('react', async (orig) => {
  const real = await orig<typeof import('react')>();
  const core = { storeRuns: true, curator: true, storeChats: true, askFolder: false, userTokens: 500, projectTokens: 1000, hardCap: false, turnTokens: 400, recallItems: 5, alwaysTokens: 200, staleDays: 14, hideDays: 30, notUseful: 3, tidyHours: 24 };
  const view = { on: true, cwd: '', core, settings: [], lines: [], actions: [] };
  return { ...real, useState: ((init: unknown) => (loaded.on && loaded.seen++ === 0 ? real.useState(view) : real.useState(init))) as typeof real.useState };
});

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const tag = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
const core = { userTokens: 500, projectTokens: 1000, hardCap: false };
const group = (over: Record<string, unknown> = {}) => html(createElement(MemoryFilesGroup, {
  files: { user: { path: '/h/.reins/USER.md', tokens: 380, budget: 500 }, project: { path: '/a/.reins/MEMORY.md', tokens: 640, budget: 1000 }, hardCap: false },
  folders: ['/a'], cwd: '/a', pick: () => undefined, core, save: () => undefined, ...over,
} as never));

describe('Settings > Memory > Memory files', () => {
  it('shows both files with path and size, and the three controls', () => {
    const raw = group();
    const out = tag(raw);
    for (const w of ['Memory files', 'About you (every project)', '/h/.reins/USER.md', '380 of 500 tokens', 'This project', '/a/.reins/MEMORY.md', '640 of 1,000 tokens', 'Hold the files to their budget']) expect(out).toContain(w);
    expect(raw.match(/type="number"/g)).toHaveLength(2);
    expect(raw).toContain('type="checkbox"');
    expect(raw).not.toContain('mset-warn');
  });
  it('a file over its budget says so in the warn tone, the other does not', () => {
    const raw = group({ files: { user: { path: 'u', tokens: 380, budget: 500 }, project: { path: 'p', tokens: 1040, budget: 1000 }, hardCap: false } });
    expect(tag(raw)).toContain('1,040 of 1,000 tokens, over the budget');
    expect(raw.match(/mset-warn/g)).toHaveLength(1);
    expect(raw).toMatch(/class="mset-warn">1,040 of 1,000 tokens, over the budget/);
  });
  it('a budget of 0 shows only the size, never over', () => {
    expect(fileSizeWords({ tokens: 900, budget: 0 })).toBe('900 tokens');
    expect(group({ files: { user: { path: 'u', tokens: 900, budget: 0 }, hardCap: false } })).not.toContain('mset-warn');
  });
  it('no folder: no project part and a hint; two folders: a Folder select', () => {
    const none = group({ files: { user: { path: 'u', tokens: 1, budget: 500 }, hardCap: false }, folders: [], cwd: '' });
    expect(none).toContain('Open a chat to see the memory file of its folder.');
    expect(none).not.toContain('This project');
    expect(group({ folders: ['/a', '/b'] })).toMatch(/Folder<span class="dd"><button[^>]*role="combobox"[^>]*aria-label="Folder"/);
    expect(group()).not.toContain('<select');
  });
  it('the old preferences group is gone', () => {
    expect(group()).not.toMatch(/Preferences|preference/i);
  });
  it('contains no provider name', () => expect(tag(group())).not.toMatch(/claude|anthropic|openai|gemini/i));
});

describe('Settings > Memory > a number box', () => {
  it('saves a typed 0, and nothing when it was emptied or not touched', () => {
    expect(typedNumber('0')).toBe(0);
    expect(typedNumber('900')).toBe(900);
    expect(typedNumber('')).toBeUndefined();
    expect(typedNumber(' ')).toBeUndefined();
    expect(typedNumber(undefined)).toBeUndefined();
  });
});

describe('Settings > Memory > chat notes', () => {
  const c = { storeChats: true, askFolder: false };
  const out = tag(html(createElement(ChatNoteSettings, { core: c, save: () => undefined })));
  it('keeps the two switches, no automatic-lane words, no number box', () => {
    for (const w of ['Write a note when a chat job changes files', 'Ask before starting memory in a new project']) expect(out).toContain(w);
    expect(html(createElement(ChatNoteSettings, { core: c, save: () => undefined }))).not.toContain('type="number"');
    expect(out).not.toMatch(/Remember automatically|Spend at most|Wait between checks|Longest message|Pause after/);
  });
});

describe('Settings > Memory > the page', () => {
  it('has no playbook-suggestion checkbox (W19: only the agent offers a playbook)', () => {
    loaded.on = true; loaded.seen = 0;
    const out = tag(html(createElement(MemorySettings, {})));
    loaded.on = false;
    expect(out).not.toContain('Suggest a playbook');
    expect(out).not.toContain('Offer a draft playbook');
  });
  it('has the Memory files group, no Preferences group, no automatic words; the 7 numbers sit under More', () => {
    loaded.on = true; loaded.seen = 0;
    const raw = html(createElement(MemorySettings, {}));
    loaded.on = false;
    const m = raw.indexOf('<details class="smore"');
    expect(m).toBeGreaterThan(-1);
    expect(raw).not.toContain('<details class="sdetails"');
    expect(raw).toContain('<legend>Memory files</legend>');
    expect(tag(raw)).toContain('Hold the files to their budget');
    expect(tag(raw)).not.toMatch(/Preferences|Preference tokens|Remember automatically|Spend at most|Where the installed program/);
    const more = tag(raw.slice(m));
    for (const l of ['Tokens per reply', 'Notes per reply', 'Standing tokens', 'Not used after (days)', 'Propose hiding after (days)', 'Not useful clicks', 'At most every (hours)']) expect(more).toContain(l);
    expect(raw.slice(m).match(/type="number"/g)?.length).toBe(7);
    expect(raw).toContain('Write a note when a chat job changes files');
    expect(raw).toContain('Ask before starting memory in a new project');
  });
});
