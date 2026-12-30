// W5 D4 (W22: the Marketplace list instead of the chooser): restore settings, the chat draft header, the tidy words, the memory folder question, the New playbook templates.
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TemplateInfo } from '@reins/server/safety-types.js';
import type { WorkflowDraft } from '@reins/server/growth-types.js';
import { ModsView } from '../src/ModsPage.js';
import { ModStore } from '../src/ModStore.js';
import type { KindRow } from '../src/Providers.js';
import type { ModsData } from '../src/settings/index.js';
import type { ChooserEntry } from '../src/store.js';
import { RestoreSettingsView, msFromSeconds, restorePlace, skipFrom } from '../src/RestoreSettings.js';
import { chatHeading } from '../src/DraftPlaybook.js';
import { FolderQuestion, MemoryPage, PAGE_LINE, tidyLine } from '../src/MemoryPage.js';
import { templateChoices, templateUrl } from '../src/TextTab.js';

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const card = (id: string): ChooserEntry => ({ id, label: id.toUpperCase(), description: `About ${id}`, protocol: 'p', host: 'h.test', keyEnv: [], untested: false, kind: 'provider', version: '1.0.0', requires: [], installed: false, source: 'catalog' });

describe('ModStore (the Marketplace list)', () => {
  const rows: KindRow[] = [
    { id: 'one', kind: 'provider', label: 'One', enabled: true, bundled: true, source: 'bundled', problems: [], description: 'The first.', requires: [], icon: 'logo.svg' },
    { id: 'gone', kind: 'provider', label: 'Gone', enabled: false, bundled: true, source: 'bundled', problems: [], description: 'Taken out.', requires: [] },
    { id: 'beep', kind: 'block', label: 'Beep', enabled: true, bundled: true, source: 'bundled', problems: [], description: 'A block.', requires: [], icon: '\u{1F514}' },
    { id: 'plain', kind: 'check', label: 'Plain', enabled: true, bundled: true, source: 'bundled', problems: [], description: 'A check.', requires: [] },
  ];
  const kinds = [{ id: 'provider', label: 'Providers', glyph: 'M1 1h2', group: 'models' }, { id: 'block', label: 'Blocks', glyph: 'M2 2h3', group: 'playbooks' }, { id: 'check' as string, label: 'Checks', group: 'playbooks' }];
  const mods = (over: Partial<ModsData> = {}): ModsData => ({ rows, kinds, secretsPath: '', chooser: [card('a')], served: {}, defaultProvider: 'one', loaded: true, reload: async () => undefined, ...over });
  const store = (m: ModsData) => html(createElement(ModStore, { mods: m, welcome: true }));

  const page = (m: ModsData, detail: string | null = null) => html(createElement(ModsView, { mods: m, detail, onDetail: () => undefined }));

  it('the Mods page opens on Installed with all kinds: a row per mod, a switch, a built-in that is off still there', () => {
    const out = page(mods());
    expect(out).toContain('<h1>Mods</h1>');
    expect(out).toContain('aria-label="Search mods"');
    expect(out).toMatch(/aria-selected="true"[^>]*>Installed<span class="n">4<\/span>/);
    expect(out).toMatch(/>Browse<span class="n">1<\/span>/);
    for (const id of ['one', 'gone', 'beep', 'plain']) expect(out).toContain(`data-id="${id}"`);
    expect(out).not.toContain('data-id="a"');
    expect(out).toContain('The first.');
    expect(out.match(/role="switch"/g)).toHaveLength(4);
    expect(out).toMatch(/role="switch"[^>]*aria-label="Gone"(?![^>]*checked)/);
    expect(out).not.toContain('>Add<');
    expect(out).not.toContain('<nav');
    expect(out).not.toContain('<aside');
  });
  it('the detail of a built-in mod: Back, the big tile, what it is, the switch and neither Remove nor Add', () => {
    for (const [id, name, on] of [['one', 'One', true], ['gone', 'Gone', false]] as const) {
      const out = page(mods(), id);
      expect(out).toContain('>Back<');
      expect(out).toContain(`<h1>${name}</h1>`);
      const pane = out.slice(out.indexOf('<aside'));
      expect(pane).toContain('Providers · Ships with Reins');
      expect(out.match(/role="switch"/g)).toHaveLength(1);
      expect(/role="switch"[^>]*checked/.test(out)).toBe(on);
      expect(out).not.toContain('>Remove<');
      expect(out).not.toContain('>Add<');
      expect(out).not.toContain('class="lrow');
    }
    expect(page(mods(), 'one')).toContain('class="tile big logo"');
  });
  it('the detail of a catalog mod has Add and no Remove or switch, and shows its address and key', () => {
    const cat = page(mods(), 'a');
    expect(cat).not.toContain('role="switch"');
    const box = cat.slice(cat.indexOf('<aside'));
    expect(box).toContain('>Add<');
    expect(box).toContain('h.test');
    expect(box).toContain('none needed');
  });
  it('the welcome: no tabs and no kind list, providers only, the installed first and marked Added, the others with Add', () => {
    const out = store(mods({ rows: rows.map((r) => (r.id === 'gone' ? { ...r, enabled: true } : r)) }));
    expect(out).not.toContain('role="tablist"');
    expect(out).not.toContain('<nav');
    expect(out).not.toContain('data-id="beep"');
    expect(out.indexOf('data-id="one"')).toBeLessThan(out.indexOf('data-id="a"'));
    expect(out).toContain('>Added<');
    expect(out.slice(out.indexOf('data-id="a"')).match(/>Add</g)).toHaveLength(1);
  });
  it('a tile is a logo plate for a logo file, the code point of the mod, the line icon of its kind, or the first letter', () => {
    const all = (r: KindRow[]) => store(mods({ rows: r, chooser: [] }));
    expect(all([rows[0]!])).toMatch(/class="tile logo"/);
    expect(all([{ ...rows[0]!, icon: '\u{1F680}' }])).toMatch(/class="tile code"[^>]*><span>\u{1F680}<\/span>/u);
    expect(all([{ ...rows[0]!, icon: undefined }])).toMatch(/class="tile g"[^>]*><svg[^>]*><path d="M1 1h2"><\/path>/);
    expect(store(mods({ rows: [{ ...rows[3]!, kind: 'provider', icon: undefined }], chooser: [], kinds: [] }))).toMatch(/class="tile"[^>]*><b>P<\/b>/);
  });
});
describe('RestoreSettings', () => {
  const values = { 'restore.on': true, 'restore.keepDays': 14, 'restore.maxFiles': 20000, 'restore.maxFileMB': 20, 'restore.waitMs': 30000, 'restore.skip': ['node_modules/', 'dist/'], 'check.afterJob': true, 'check.timeoutMs': 600000 };
  const out = html(createElement(RestoreSettingsView, { values, home: 'C:\\Users\\me\\.reins', save: () => undefined }));
  const view = (saved?: boolean) => html(createElement(RestoreSettingsView, { values, home: 'C:\\Users\\me\\.reins', save: () => undefined, saved }));
  it('shows Saved. in a status element while saved is true', () => {
    expect(view(true)).toMatch(/<p[^>]*class="[^"]*ssaved[^"]*"[^>]*role="status"[^>]*>Saved\.<\/p>|<p[^>]*role="status"[^>]*class="[^"]*ssaved[^"]*"[^>]*>Saved\.<\/p>/);
  });
  it('keeps the status element, empty, when saved is false', () => {
    expect(view(false)).toMatch(/<p[^>]*ssaved[^>]*><\/p>/);
    expect(view(false)).not.toContain('Saved.');
  });
  it('draws no ssaved element without the prop', () => {
    expect(view()).not.toContain('ssaved');
  });
  it('shows the 8 controls with their values', () => {
    for (const label of ['Take a restore point before each job', 'Keep points for (days)', 'Most files in a folder', 'Largest file to copy (MB)', 'Most time for a copy (seconds)', 'Leave these out (one per line)', 'Run the check after a job that changed files', 'Most time for the check (seconds)']) expect(out).toContain(label);
    expect(out).toContain('value="14"');
    expect(out).toContain('value="30"');   // 30000 ms
    expect(out).toContain('value="600"');   // 600000 ms
    expect(out).not.toContain('value="30000"');
    expect(out).not.toContain('(ms)');
    expect(out).toContain('node_modules/\ndist/');
    expect(out).toContain('aria-label="Safety"');   // the Settings page draws the heading
  });
  it('the numbers and the skip box sit under More, the restore words under Details', () => {
    const d = out.indexOf('<details class="sdetails"');
    const m = out.indexOf('<details class="smore"');
    expect(d).toBeGreaterThan(-1);
    expect(m).toBeGreaterThan(d);
    const head = out.slice(0, d), details = out.slice(d, m), more = out.slice(m);
    expect(head).toContain('Take a restore point before each job');
    expect(head).toContain('Run the check after a job that changed files');
    expect(head).not.toContain('type="number"');
    expect(head).not.toContain('Reins keeps a copy');
    expect(details).toContain('Reins keeps a copy');
    for (const label of ['Keep points for (days)', 'Most files in a folder', 'Most time for a copy (seconds)', 'Most time for the check (seconds)', 'Leave these out (one per line)']) {
      expect(more).toContain(label);
      expect(head + details).not.toContain(label);
    }
  });
  it('the Windows shell: drawn only where the server says so, and it says when Git Bash is not there', () => {
    const shell = (more: Record<string, unknown>) => html(createElement(RestoreSettingsView, { values: { ...values, ...more }, home: '', save: () => undefined }));
    expect(out).not.toContain('Shell the agent uses');
    const here = shell({ 'shell.windows': 'powershell', gitBash: true });
    expect(here).toContain('Shell the agent uses on Windows');
    expect(here).toContain('Windows PowerShell');
    expect(here).toContain('a change shows in new chats');
    expect(shell({ 'shell.windows': 'bash', gitBash: true })).toContain('>Git Bash<');
    expect(shell({ 'shell.windows': 'bash', gitBash: false })).toContain('Git Bash (not found on this computer)');
    expect(shell({ 'shell.windows': 'bash', gitBash: false })).toContain('the agent cannot run commands');
  });
  it('says what is copied, with the real folder', () => {
    expect(out).toContain('Reins keeps a copy of every file git does not ignore, including files like .env, in C:\\Users\\me\\.reins\\restore. A file over the size limit under More is not copied: Restore leaves it alone. Git projects inside the folder are kept as a link only, not their files. A chat in a subfolder of another chat&#x27;s folder has its own restore points.');
    expect(restorePlace('/home/me/.reins')).toBe('/home/me/.reins/restore');
    expect(restorePlace('')).toBe('the Reins folder\\restore');
  });
  it('seconds typed become the milliseconds the server stores, clamped as the server clamps; text that is not a number saves nothing', () => {
    expect(msFromSeconds('restore.waitMs', '45')).toBe(45000);
    expect(msFromSeconds('restore.waitMs', '1')).toBe(2000);
    expect(msFromSeconds('restore.waitMs', '9999')).toBe(300000);
    expect(msFromSeconds('check.timeoutMs', '1')).toBe(10000);
    expect(msFromSeconds('check.timeoutMs', '5000')).toBe(3600000);
    expect(msFromSeconds('check.timeoutMs', '90')).toBe(90000);
    expect(msFromSeconds('check.timeoutMs', '')).toBeUndefined();
    expect(msFromSeconds('check.timeoutMs', 'abc')).toBeUndefined();
  });
  it('skipFrom reads one entry per line', () => {
    expect(skipFrom('a/\n\n  b  \r\nc')).toEqual(['a/', 'b', 'c']);
  });
});

describe('the chat draft header', () => {
  const from = (o: Record<string, unknown> = {}) => ({ from: { sessionId: 's', chat: true, seqs: [1, 2, 3], upTo: 9, files: ['a.js', 'b.js'], checks: [{ command: 'npm test', exitCode: 0, passed: true, ms: 3, tail: '' }], ...o } }) as unknown as WorkflowDraft;
  it('names messages, files and the check', () => {
    expect(chatHeading(from())).toBe('Draft playbook . from a chat . 3 messages . 2 files changed . check passed');
  });
  it('singular words, a failed check, and no check', () => {
    expect(chatHeading(from({ seqs: [1], files: ['a.js'], checks: [{ command: 'x', exitCode: 1, passed: false, ms: 1, tail: '' }] }))).toBe('Draft playbook . from a chat . 1 message . 1 file changed . check failed');
    expect(chatHeading(from({ files: [], checks: [] }))).toBe('Draft playbook . from a chat . 3 messages');
  });
});

describe('the tidy words', () => {
  const at = new Date(2026, 10, 6, 17, 31).getTime();
  it('says what was looked at and what was hidden', () => {
    expect(tidyLine({ at, ms: 1200, checked: 3, stale: 3, proposed: 3 }, 3, 14)).toBe('Last tidy 17:31: looked at 3 notes; hid 3 notes not used for 14 days.');
    expect(tidyLine({ at, ms: 10, checked: 1, stale: 1, proposed: 1 }, 1)).toBe('Last tidy 17:31: looked at 1 note; hid 1 note not used lately.');
  });
  it('a hide that failed is not counted: hid is what the ledger holds', () => {
    expect(tidyLine({ at, ms: 10, checked: 5, stale: 3, proposed: 3 }, 2, 14)).toContain('hid 2 notes not used for 14 days.');
  });
  it('says there is nothing to hide, and a skipped pass', () => {
    expect(tidyLine({ at, ms: 10, checked: 0, stale: 0, proposed: 0 }, 0, 14)).toBe('Last tidy 17:31: looked at 0 notes; nothing to hide.');
    expect(tidyLine({ at, ms: 0, checked: 0, stale: 0, proposed: 0, skipped: 'Memory is off.' }, 0)).toBe('Last tidy 17:31 did not run: Memory is off.');
  });
});

describe('the Memory page', () => {
  it('has no tab row, and the one line under the head', () => {
    const out = html(createElement(MemoryPage, { sessions: [{ id: 's', cwd: '/a' }], onSettings: () => undefined, onOpen: () => undefined, detail: null, onDetail: () => undefined }));
    expect(out).not.toContain('role="tablist"');
    expect(out).not.toContain('role="tab"');
    expect(out).toContain(PAGE_LINE);
  });
  it('the header and the folder dropdown are there before any data, with the words in a card', () => {
    const out = html(createElement(MemoryPage, { sessions: [{ id: 's', cwd: '/a' }], onSettings: () => undefined, onOpen: () => undefined, detail: null, onDetail: () => undefined }));
    expect(out).toContain('<h1>Memory</h1>');
    expect(out).toContain('aria-label="Folder"');
    expect(out).toMatch(/class="card memp-state"[^]*Loading memory\.\.\./);
  });
  it('PAGE_LINE is the pinned string', () => {
    expect(PAGE_LINE).toBe('Notes the memory program keeps for this project. Reins recalls them when they are relevant.');
  });
});

describe('the memory folder question', () => {
  type Btn = { props: { onClick?: () => void; children?: ReactNode } };
  const buttons = (node: ReactNode): Btn[] => {
    if (Array.isArray(node)) return node.flatMap(buttons);
    if (!isValidElement(node)) return [];
    const p = node.props as { children?: ReactNode };
    return [...(node.type === 'button' ? [node as unknown as Btn] : []), ...buttons(p.children)];
  };
  it('unanswered: the question with both buttons, each sends its answer', () => {
    const got: string[] = [];
    const el = FolderQuestion({ folder: { creates: 'D:\\p\\.knowl' }, setFolder: (a) => got.push(a) }) as ReactNode;
    const out = html(el);
    expect(out).toContain('Memory keeps notes in a new folder D:\\p\\.knowl. Git ignores it.');
    const b = buttons(el);
    expect(b.length).toBe(2);
    b[0]!.props.onClick?.();
    b[1]!.props.onClick?.();
    expect(got).toEqual(['yes', 'no']);
  });
  it('answered no: off, with Use memory here (pair)', () => {
    const got: string[] = [];
    const el = FolderQuestion({ folder: { creates: 'x', answer: 'no' }, setFolder: (a) => got.push(a) }) as ReactNode;
    expect(html(el)).toContain('Memory is off for this project.');
    expect(html(el)).not.toContain('Keep notes here');
    buttons(el)[0]!.props.onClick?.();
    expect(got).toEqual(['yes']);
    expect(html(el)).toContain('Use memory here');
  });
});

describe('New playbook templates', () => {
  const t = (id: string, order: number, extra: Partial<TemplateInfo> = {}): TemplateInfo => ({ id, label: id, description: 'd', order, bundled: true, ...extra });
  it('lists every template, Blank first, a broken one disabled', () => {
    const got = templateChoices([t('template-explain', 40), t('template-blank', 0), t('template-bad', 10, { broken: 'This template has errors: x' })]);
    expect(got.map((c) => c.id)).toEqual(['template-blank', 'template-bad', 'template-explain']);
    expect(got.map((c) => c.disabled)).toEqual([false, true, false]);
  });
  it('asks the route for the text with the name set', () => {
    expect(templateUrl('template-fix-tests', 'my-job')).toBe('/api/templates/template-fix-tests?name=my-job');
  });
});
