import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AutoSettings, MemorySettings, PreferencesGroup, TRANSCRIPT_WORDS } from '../src/MemorySettings.js';

vi.mock('../src/api.js', () => ({ get: vi.fn(() => new Promise(() => undefined)), post: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve({})), ApiError: class extends Error {} }));

// While seen.on, the first state of a render (the memory view) starts loaded, as after the GET answered.
const loaded = vi.hoisted(() => ({ on: false, seen: 0 }));
vi.mock('react', async (orig) => {
  const real = await orig<typeof import('react')>();
  const view = { on: true, cwd: '', core: { storeRuns: true, draftRuns: true, curator: true }, settings: [], lines: [], actions: [] };
  return { ...real, useState: ((init: unknown) => (loaded.on && loaded.seen++ === 0 ? real.useState(view) : real.useState(init))) as typeof real.useState };
});

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const tag = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

describe('Settings > Memory > Remember automatically', () => {
  const core = { auto: true, storeChats: true, autoCentsDay: 20, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6 };
  const out = tag(html(createElement(AutoSettings, { core, save: () => undefined })));
  it('shows the six controls and the words', () => {
    for (const w of ['Remember automatically', 'Write a note when a chat job changes files', 'Spend at most, per day (cents)', 'Wait between checks of one chat (minutes)', 'Longest message it reads (characters)', 'Pause after a failed check (hours)']) expect(out).toContain(w);
    expect(html(createElement(AutoSettings, { core, save: () => undefined }))).toMatch(/aria-label="Spend at most, per day \(cents\)"[^>]*value="20"|value="20"[^>]*aria-label="Spend at most, per day \(cents\)"/);
    expect(out).toContain("Reins reads the short messages you type, after a chat goes quiet, and keeps the sentences where you set a rule or state a fact about this project, word for word. Pasted text, code, quotes and logs are skipped. Each check goes to this chat's provider on its cheapest model. On a subscription plan, a check uses your plan's usage, which the cents limit does not measure.");
    expect(out).toContain("Where the installed program cannot skip it, it keeps its own copy of each check's prompt on this computer.");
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
});
