import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FrontDoor, NETWORK_WORDS, aiLine, newestChatIn, recentFolders, typedPathRefusal } from '../src/FrontDoor.js';
import { statusOf, type ModRow } from '../src/providersStatus.js';

const NOON = new Date(2026, 10, 7, 12).getTime();
const DAY = 86_400_000;
const at = (days: number) => NOON - days * DAY - 3 * 3_600_000;
// What the server serves for each provider: ready, and the words in status. The app only shows them.
const served = (id: string, label: string, words = 'ready') => ({ id, label, ready: words === 'ready', words });

describe('newestChatIn', () => {
  const s = (id: string, cwd: string, lastTs: number, extra: object = {}) => ({ id, cwd, lastTs, ...extra });
  it('the newest live chat of the folder; an archived one only when no live one is left; none for an unknown folder', () => {
    const list = [s('a', '/p', 1), s('b', '/p', 3), s('c', '/p', 9, { archived: true }), s('d', '/q', 5, { archived: true })];
    expect(newestChatIn(list, '/p')?.id).toBe('b');
    expect(newestChatIn(list, '/q')?.id).toBe('d');
    expect(newestChatIn(list, '/zzz')).toBeUndefined();
  });
  it('liveOnly skips archived and closed chats', () => {
    const list = [s('d', '/q', 5, { archived: true }), s('e', '/q', 6, { status: 'closed' }), s('f', '/q', 2, { status: 'idle' })];
    expect(newestChatIn(list, '/q', true)?.id).toBe('f');
    expect(newestChatIn(list.slice(0, 2), '/q', true)).toBeUndefined();
  });
});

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
  const main = served('main', 'Main');
  const other = served('other', 'Other');
  const broken = served('main', 'Main', 'Main is not installed.');
  it('says nothing while the served default is ready', () => {
    expect(aiLine('main', [main, other])).toBeUndefined();
  });
  it('gives the served words, and another provider that is ready', () => {
    expect(aiLine('main', [broken, other])).toEqual({ words: 'Main is not installed.', use: { id: 'other', label: 'Other' } });
  });
  it('reads the default from the server, not from the order of the list', () => {
    expect(aiLine('other', [broken, other])).toBeUndefined();
    expect(aiLine('other', [main, served('other', 'Other', 'Other needs a login.')])).toEqual({ words: 'Other needs a login.', use: { id: 'main', label: 'Main' } });
  });
  it('offers no other provider when none is ready', () => {
    expect(aiLine('main', [broken, served('other', 'Other', 'Other needs a login.')])).toEqual({ words: 'Main is not installed.' });
  });
  it('says nothing when the server names no default', () => {
    expect(aiLine('', [broken, other])).toBeUndefined();
  });
});

// The door and Settings > Providers show the SAME words for the same provider: both read what the server served.
describe('the door and Settings say the same for the same state', () => {
  const row = (id: string): ModRow => ({ id, kind: 'provider', label: id, enabled: true, bundled: true, source: 'bundled', problems: [], manifest: { protocol: 'p', models: [] } });
  const states: Array<[string, string, ReturnType<typeof served>[]]> = [
    ['the program is missing, only API-key providers besides', 'prog', [served('prog', 'Prog', 'The program is not installed.'), served('api', 'Api', 'key missing: set API_KEY or add a key')]],
    ['the program is missing, an API-key provider is ready', 'prog', [served('prog', 'Prog', 'The program is not installed.'), served('api', 'Api')]],
    ['nothing is set up', 'prog', [served('prog', 'Prog', 'The program is not installed.'), served('api', 'Api', 'key missing: add a key')]],
    ['the default was changed to the one that is not ready', 'api', [served('prog', 'Prog'), served('api', 'Api', 'key missing: set API_KEY or add a key')]],
  ];
  it.each(states)('%s', (_name, def, providers) => {
    const line = aiLine(def, providers);
    const mine = providers.find((p) => p.id === def)!;
    expect(line?.words).toBe(statusOf(row(def), mine));
    for (const p of providers) expect(statusOf(row(p.id), p)).toBe(p.words);
  });
  it('the program is ready: no line at the door, and Settings says ready', () => {
    const providers = [served('prog', 'Prog'), served('api', 'Api')];
    expect(aiLine('prog', providers)).toBeUndefined();
    expect(statusOf(row('prog'), providers[0])).toBe('ready');
  });
  it('the offered provider is one that Settings also calls ready', () => {
    const providers = [served('prog', 'Prog', 'The program is not installed.'), served('api', 'Api')];
    expect(statusOf(row(aiLine('prog', providers)!.use!.id), providers[1])).toBe('ready');
  });
});

describe('FrontDoor', () => {
  const base = { recent: [], defaultProvider: 'main', providers: [served('main', 'Main')], onOpen: () => {}, onStart: async () => undefined, onSettings: () => {}, onUse: async () => {} };
  const html = (o: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(FrontDoor, { ...base, ...o } as never));

  it('says what Reins is and offers the folder button and the path box', () => {
    const h = html();
    expect(h).toContain('Let the AI code without fear');
    expect(h).not.toContain('fear.');
    expect(h).toContain('<ul class="fd-proofs"><li>Before each job, Reins saves your project folder. Put it back with one click, even after commands.</li><li>You see the cost as it goes. Give a run a dollar limit and it pauses when the limit is reached.</li><li>It asks you before it runs a command.</li></ul>');
    expect(h).toContain('>Open a project folder</button>');
    expect(h).toContain('aria-label="Folder path"');
    expect(h).not.toContain('Recent folders');
    expect(h).not.toContain('Open Settings');
  });

  it('is made of the page parts: the sentence is the one h1 and the folder button is its main action', () => {
    const h = html();
    expect(h).toContain('<main class="page" aria-label="Front door">');
    expect(h.match(/<h1>/g)).toHaveLength(1);
    expect(h).toContain('<h1>Let the AI code without fear</h1>');
    expect(h).toMatch(/<div class="pactions"><button[^>]*class="primary[^>]*>Open a project folder<\/button><\/div>/);
  });

  it('lists recent folders in one card, a row per folder that opens it, with its path and words', () => {
    const h = html({ recent: [{ cwd: 'D:\\work\\shop', name: 'shop', chats: 2, words: '2 chats . yesterday' }, { cwd: 'D:\\work\\blog', name: 'blog', chats: 1, words: '1 chat . today' }] });
    expect(h.match(/class="card list"/g)).toHaveLength(1);
    expect(h.match(/class="lrow opens"/g)).toHaveLength(2);
    expect(h).toContain('<h2>Recent folders</h2>');
    expect(h).toContain('>shop</button>');
    expect(h).toContain('D:\\work\\shop');
    expect(h).toContain('2 chats . yesterday');
  });

  it('a default provider that is not ready: the served words and Open Settings, with Open still there', () => {
    const h = html({ providers: [served('main', 'Main', 'Main is not installed.')] });
    expect(h).toContain('Main is not installed.');
    expect(h).toContain('>Open Settings</button>');
    expect(h).toContain('>Open a project folder</button>');
    expect(h).not.toContain('Use Other for new chats');
  });

  it('another provider that is ready: Use <label> for new chats', () => {
    const h = html({ providers: [served('main', 'Main', 'Main is not installed.'), served('other', 'Other')] });
    expect(h).toContain('>Use Other for new chats</button>');
  });

  it('the default is the served one, whatever the list order', () => {
    const h = html({ defaultProvider: 'other', providers: [served('main', 'Main', 'Main is not installed.'), served('other', 'Other')] });
    expect(h).not.toContain('Open Settings');
  });

  it('shows the folder-window line it is given', () => {
    expect(html({ line: createElement('p', null, 'A folder window opened') })).toContain('A folder window opened');
  });
});
