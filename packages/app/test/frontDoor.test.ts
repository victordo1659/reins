import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FrontDoor, NETWORK_WORDS, aiLine, recentFolders, typedPathRefusal } from '../src/FrontDoor.js';
import type { Engines } from '../src/ProviderBanner.js';

const NOON = new Date(2026, 10, 7, 12).getTime();
const DAY = 86_400_000;
const at = (days: number) => NOON - days * DAY - 3 * 3_600_000;
const probe = (id: string, over: Record<string, unknown> = {}) => ({ id, installed: true, loggedIn: true, capabilities: { midTurnSteer: 'none', preToolDeny: false, resume: false }, problems: [], ...over }) as unknown as Engines[number];

describe('recentFolders', () => {
  it('one row per folder, newest first, with the count and the age in words', () => {
    const rows = recentFolders([
      { cwd: 'D:\\work\\bakery', lastTs: at(3) },
      { cwd: 'D:\\work\\shop', lastTs: at(2) },
      { cwd: 'D:\\work\\shop', lastTs: at(1) },
      { cwd: 'D:\\work\\now', lastTs: at(0) },
    ], NOON);
    expect(rows.map((r) => [r.name, r.cwd, r.chats, r.words])).toEqual([
      ['now', 'D:\\work\\now', 1, '1 chat . today'],
      ['shop', 'D:\\work\\shop', 2, '2 chats . yesterday'],
      ['bakery', 'D:\\work\\bakery', 1, '1 chat . 3 days ago'],
    ]);
  });

  it('at most 5 folders, the 5 newest', () => {
    const rows = recentFolders(Array.from({ length: 7 }, (_, i) => ({ cwd: `/p/f${i}`, lastTs: at(i) })), NOON);
    expect(rows.map((r) => r.name)).toEqual(['f0', 'f1', 'f2', 'f3', 'f4']);
    expect(recentFolders([], NOON)).toEqual([]);
  });
});

describe('typedPathRefusal', () => {
  it('refuses every network form with the words of the front door', () => {
    for (const p of ['\\\\srv\\x', '//srv/x', '/\\srv/x', '\\/srv/x']) expect(typedPathRefusal(p)).toBe('Reins does not open network folders typed here. Use Open a project folder.');
    expect(NETWORK_WORDS).toBe('Reins does not open network folders typed here. Use Open a project folder.');
  });
  it('lets a folder path through', () => {
    expect(typedPathRefusal('D:\\work')).toBeUndefined();
    expect(typedPathRefusal('/home/me/work')).toBeUndefined();
  });
});

describe('aiLine', () => {
  const providers = [{ id: 'main', label: 'Main' }, { id: 'other', label: 'Other' }];
  it('says nothing while the first provider is well', () => {
    expect(aiLine([probe('main'), probe('other')], providers)).toBeUndefined();
  });
  it('gives the probe words, and another provider that is well', () => {
    const line = aiLine([probe('main', { installed: false, problems: ['Main is not installed.'] }), probe('other')], providers);
    expect(line).toEqual({ words: 'Main is not installed.', use: { id: 'other', label: 'Other' } });
  });
  it('offers no other provider when none is well', () => {
    expect(aiLine([probe('main', { installed: false, problems: ['Main is not installed.'] }), probe('other', { loggedIn: false, problems: ['Other needs a login.'] })], providers)).toEqual({ words: 'Main is not installed.' });
  });
});

describe('FrontDoor', () => {
  const base = { recent: [], engines: [probe('main')], providers: [{ id: 'main', label: 'Main' }], onOpen: () => {}, onStart: async () => undefined, onSettings: () => {}, onUse: async () => {} };
  const html = (o: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(FrontDoor, { ...base, ...o } as never));

  it('says what Reins is and offers the folder button and the path box', () => {
    const h = html();
    expect(h).toContain('Reins lets an AI work in a folder on your computer.');
    expect(h).toContain('You watch each step, see every change, and can put files back.');
    expect(h).toContain('>Open a project folder</button>');
    expect(h).toContain('aria-label="Folder path"');
    expect(h).not.toContain('Recent folders');
    expect(h).not.toContain('Open Settings');
  });

  it('lists recent folders as buttons with their words', () => {
    const h = html({ recent: [{ cwd: 'D:\\work\\shop', name: 'shop', chats: 2, words: '2 chats . yesterday' }] });
    expect(h).toContain('Recent folders');
    expect(h).toContain('D:\\work\\shop');
    expect(h).toContain('2 chats . yesterday');
  });

  it('a default provider that is not installed: the probe words and Open Settings, with Open still there', () => {
    const h = html({ engines: [probe('main', { installed: false, problems: ['Main is not installed.'] })] });
    expect(h).toContain('Main is not installed.');
    expect(h).toContain('>Open Settings</button>');
    expect(h).toContain('>Open a project folder</button>');
    expect(h).not.toContain('Use Other for new chats');
  });

  it('another provider that is well: Use <label> for new chats', () => {
    const h = html({ engines: [probe('main', { installed: false, problems: ['Main is not installed.'] }), probe('other')], providers: [{ id: 'main', label: 'Main' }, { id: 'other', label: 'Other' }] });
    expect(h).toContain('>Use Other for new chats</button>');
  });

  it('shows the folder-window line it is given', () => {
    expect(html({ line: createElement('p', null, 'A folder window opened') })).toContain('A folder window opened');
  });
});
