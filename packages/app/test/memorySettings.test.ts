import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AutoSettings, MemorySettings, PreferencesGroup, TRANSCRIPT_WORDS } from '../src/MemorySettings.js';

vi.mock('../src/api.js', () => ({ get: vi.fn(() => new Promise(() => undefined)), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})), ApiError: class extends Error {} }));

// While seen.on, the first state of a render (the memory view) starts loaded, as after the GET answered.
const loaded = vi.hoisted(() => ({ on: false, seen: 0 }));
vi.mock('react', async (orig) => {
  const real = await orig<typeof import('react')>();
  const core = { storeRuns: true, draftRuns: true, curator: true, auto: true, storeChats: true, autoCentsDay: 20, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6, turnTokens: 400, recallItems: 5, alwaysTokens: 200, prefTokens: 300, staleDays: 14, hideDays: 30, notUseful: 3, tidyHours: 24 };
  const view = { on: true, cwd: '', core, settings: [], lines: [], actions: [] };
  return { ...real, useState: ((init: unknown) => (loaded.on && loaded.seen++ === 0 ? real.useState(view) : real.useState(init))) as typeof real.useState };
});

const AUTO_WORDS_START = 'Reins reads the short messages you type, after a chat goes quiet';
const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const tag = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

describe('Settings > Memory > Remember automatically', () => {
  const core = { auto: true, storeChats: true, askFolder: false, autoCentsDay: 20, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6 };
  const out = tag(html(createElement(AutoSettings, { core, save: () => undefined })));
  it('shows the three switches and the short line, no number box and no long words', () => {
    for (const w of ['Remember automatically', 'Write a note when a chat job changes files', 'Ask before starting memory in a new project', 'Reads your short messages after a chat goes quiet and keeps rules and facts.']) expect(out).toContain(w);
    expect(html(createElement(AutoSettings, { core, save: () => undefined }))).not.toContain('type="number"');
    for (const w of ['Spend at most', 'Wait between checks', 'Longest message', 'Pause after a failed check', 'Reins reads the short messages you type', 'Where the installed program']) expect(out).not.toContain(w);
    expect(TRANSCRIPT_WORDS).toBe("Where the installed program cannot skip it, it keeps its own copy of each check's prompt on this computer.");
  });
  it('contains no provider name', () => expect(out).not.toMatch(/claude|anthropic|openai|gemini/i));
});

describe('Settings > Memory > Preferences', () => {
  it('two folders: legend, the sentence, a Folder select, the preference list', () => {
    const out = html(createElement(PreferencesGroup, { folders: ['/a', '/b'] }));
    expect(out).toContain('<legend>Preferences</legend>');
    expect(out).toContain('Sent with every message in this project.');
    expect(out).toMatch(/Folder<select[^>]*><option value="\/a"[^>]*>\/a<\/option><option value="\/b"/);
    expect(out).toContain('aria-label="Add a preference"');
  });
  it('one folder: no select; the list is still there (pair)', () => {
    const out = html(createElement(PreferencesGroup, { folders: ['/a'] }));
    expect(out).not.toContain('<select');
    expect(out).toContain('aria-label="Add a preference"');
  });
  it('no folder: the hint line and no list', () => {
    const out = html(createElement(PreferencesGroup, { folders: [] }));
    expect(out).toContain('Open a chat to see the preferences of its folder.');
    expect(out).not.toContain('Add a preference');
  });
});

describe('Settings > Memory > the draft checkbox', () => {
  it('the draft checkbox names chats and runs', () => {
    loaded.on = true; loaded.seen = 0;
    const out = tag(html(createElement(MemorySettings, {})));
    loaded.on = false;
    expect(out).toContain('Suggest a playbook after a chat or run that passed a check');
    expect(out).not.toContain('Offer a draft playbook');
  });
  it('the 12 numbers sit under More, the long automatic words under Details', () => {
    loaded.on = true; loaded.seen = 0;
    const raw = html(createElement(MemorySettings, {}));
    loaded.on = false;
    const d = raw.indexOf('<details class="sdetails"');
    const m = raw.indexOf('<details class="smore"');
    expect(d).toBeGreaterThan(-1);
    expect(m).toBeGreaterThan(d);
    const head = tag(raw.slice(0, d)), details = tag(raw.slice(d, m)), more = tag(raw.slice(m));
    expect(head).toContain('Suggest a playbook after a chat or run that passed a check');
    expect(head).not.toContain('type="number"');
    for (const w of [AUTO_WORDS_START, TRANSCRIPT_WORDS]) { expect(details).toContain(w); expect(head).not.toContain(w); }
    const labels = ['Spend at most, per day (cents)', 'Wait between checks of one chat (minutes)', 'Longest message it reads (characters)', 'Pause after a failed check (hours)', 'Tokens per reply', 'Notes per reply', 'Standing tokens', 'Preference tokens per reply', 'Not used after (days)', 'Propose hiding after (days)', 'Not useful clicks', 'At most every (hours)'];
    for (const l of labels) { expect(more).toContain(l); expect(head + details).not.toContain(l); }
    expect(raw.slice(m).match(/type="number"/g)?.length).toBe(12);
    expect(raw).not.toContain('mset-adv');
  });
});
