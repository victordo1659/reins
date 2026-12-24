import { describe, it, expect } from 'vitest';
import { appCommands, matchCommands, type AppCtx, type Cmd } from '../src/commandBar.js';
import type { Side } from '../src/Sidebar.js';
import type { Sess } from '../src/state.js';

const cmd = (label: string, group = 'Actions'): Cmd => ({ id: label, group, label, run: () => {} });
const labels = (q: string, items: Cmd[]) => matchCommands(q, items).map((c) => c.label);

describe('appCommands', () => {
  const sess = { id: 's1', cwd: 'C:\\work\\reins', status: 'idle', explicitTitle: 'Fix it' } as unknown as Sess;
  const no = () => {};
  const ctx = (over: Partial<AppCtx> = {}): AppCtx => ({
    sessions: [sess], sess, playbooks: [{ path: 'a.reins.md', name: 'bug-fix' }], theme: 'dark', settings: false, side: 'sessions' as Side, desktop: true, panelOpen: true, tabs: ['s1', 's2'], compressWords: undefined, sections: ['providers', 'roles', 'safety', 'memory', 'mods'].map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1) })),
    panes: 1, paneTabs: 2, others: [], split: no, moveTo: no, nextPane: no, join: no,
    openMods: no, newChat: no, newHere: no, newPlain: no, open: no, runPlaybook: no, flip: no, goSide: no, stop: no, rename: no, archive: no, pin: no, exportChat: no, compress: no, togglePanel: no, closeTab: no, stepTab: no, openShortcuts: no, openSettings: no, ...over,
  });
  const ids = (c: AppCtx) => appCommands(c).map((x) => x.id);
  it('an idle chat: the actions, the chat, the playbook, the theme', () => {
    expect(appCommands(ctx()).filter((c) => ['Actions', 'Chats', 'Playbooks'].includes(c.group)).map((c) => [c.id, c.group, c.label, c.hint])).toEqual([
      ['new', 'Actions', 'New chat', 'Ctrl T'],
      ['new-other', 'Actions', 'New chat in another folder', 'Ctrl O'],
      ['new-plain', 'Actions', 'New chat without a project', undefined],
      ['rename', 'Actions', 'Rename', undefined],
      ['archive', 'Actions', 'Archive', undefined],
      ['pin', 'Actions', 'Pin', undefined],
      ['export','Actions', 'Export', undefined],
      ['compress', 'Actions', 'Compress context', undefined],
      ['s:s1', 'Chats', 'Fix it', 'reins'],
      ['p:a.reins.md', 'Playbooks', 'Run bug-fix', undefined],
      ['theme', 'Actions', 'Use the light theme', undefined],
    ]);
  });
  it('the views, settings, panel, tabs and help lines', () => {
    const list = appCommands(ctx());
    const by = (g: string) => list.filter((c) => c.group === g).map((c) => [c.label, c.hint]);
    expect(by('Views')).toEqual([['Playbooks', undefined], ['Agents', undefined], ['Inbox', undefined], ['Memory', undefined], ['Schedule', undefined], ['Running', undefined], ['Usage', undefined], ['Files', undefined], ['Mods', undefined]]);
    expect(by('Settings').map((x) => x[0])).toEqual(['Settings: Providers', 'Settings: Roles', 'Settings: Safety', 'Settings: Memory', 'Settings: Mods']);
    expect(by('Panels')).toEqual([['Hide side panel', 'Ctrl B']]);
    expect(by('Tabs')).toEqual([['Close tab', undefined], ['Next tab', 'Ctrl Tab'], ['Previous tab', 'Ctrl Shift Tab']]);
    expect(by('Help')).toEqual([['Keyboard shortcuts', '?']]);
  });
  it('a browser shows the Alt keys; a hidden panel offers Show', () => {
    const list = appCommands(ctx({ desktop: false, panelOpen: false }));
    expect(list.find((c) => c.id === 'new')!.hint).toBe('Alt T');
    expect(list.find((c) => c.id === 'panel')).toMatchObject({ label: 'Show side panel', hint: 'Ctrl B' });
    expect(list.find((c) => c.id === 'tab-next')!.hint).toBe('Alt ]');
  });
  it('a busy chat offers Stop with Esc, and Compress says why it cannot', () => {
    const busy = ctx({ sess: { ...sess, status: 'running' }, compressWords: 'Compress when the session is idle.' });
    expect(ids(busy)).toContain('stop');
    expect(appCommands(busy).find((c) => c.id === 'stop')).toMatchObject({ group: 'Actions', label: 'Stop', hint: 'Esc' });
    expect(appCommands(busy).find((c) => c.id === 'compress')!.hint).toBe('Compress when the session is idle.');
    expect(ids(ctx())).not.toContain('stop');
  });
  it('no chat: no chat actions, no tabs, no Close tab; the rest stays', () => {
    const none = ids(ctx({ sess: undefined, sessions: [], tabs: [] }));
    for (const gone of ['stop', 'rename', 'archive', 'export', 'compress', 'tab-close', 'tab-next', 'tab-prev']) expect(none).not.toContain(gone);
    for (const kept of ['new', 'new-other', 'panel', 'help', 'set:roles', 'v:memory']) expect(none).toContain(kept);
  });
  it('an archived chat has no Archive; Next and Previous need two tabs', () => {
    const l = ids(ctx({ sess: { ...sess, archived: true } as Sess, tabs: ['s1'] }));
    expect(l).not.toContain('archive');
    expect(l).not.toContain('tab-next');
    expect(l).toContain('tab-close');
    expect(l).not.toContain('pin');
  });
  it('a pinned chat offers Unpin in place of Pin (W57 T5)', () => {
    const calls: string[] = [];
    const line = appCommands(ctx({ sess: { ...sess, pinned: 5 } as Sess, pin: () => calls.push('pin') })).find((c) => c.id === 'pin')!;
    expect(line.label).toBe('Unpin');
    line.run();
    expect(calls).toEqual(['pin']);
  });
  it('leaves out what does not apply, and runs through the handlers', () => {
    const calls: string[] = [];
    const list = appCommands(ctx({ sess: { ...sess, status: 'running' }, theme: 'light', settings: true, open: (id: string) => calls.push(`open ${id}`), goSide: (s: Side) => calls.push(`side ${s}`), openSettings: (id: string) => calls.push(`set ${id}`), stepTab: (n: 1 | -1) => calls.push(`step ${n}`), openShortcuts: () => calls.push('keys') }));
    expect(list.some((c) => c.id.startsWith('p:'))).toBe(false);
    expect(list.find((c) => c.id === 'theme')!.label).toBe('Use the dark theme');
    expect(list.find((c) => c.id === 'v:sessions')!.label).toBe('Chats');
    for (const id of ['s:s1', 'v:agents', 'set:roles', 'tab-prev', 'help']) list.find((c) => c.id === id)!.run();
    expect(calls).toEqual(['open s1', 'side agents', 'set roles', 'step -1', 'keys']);
  });
  describe('panes', () => {
    const pane = (c: AppCtx) => appCommands(c).filter((x) => x.group === 'Panes').map((x) => x.label);
    it('one pane with one tab offers no Split or Move; with two tabs, Split right and Split down', () => {
      expect(pane(ctx({ paneTabs: 1 }))).toEqual([]);
      expect(pane(ctx())).toEqual(['Split right', 'Split down']);
    });
    it('two panes say "Move to other pane"; three name the others; four offer no Split', () => {
      expect(pane(ctx({ panes: 2, others: [1] }))).toEqual(['Split right', 'Split down', 'Move to other pane', 'Next pane', 'Put all chats in one pane']);
      expect(pane(ctx({ panes: 3, others: [1, 3] }))).toContain('Move to pane 1');
      expect(pane(ctx({ panes: 3, others: [1, 3] }))).toContain('Move to pane 3');
      const four = pane(ctx({ panes: 4, others: [1, 3, 4] }));
      expect(four.some((l) => l.startsWith('Split'))).toBe(false);
      expect(four).toContain('Move to pane 4');
    });
    it('no chat: no Split or Move; the lines run their handlers', () => {
      expect(pane(ctx({ sess: undefined, panes: 2, others: [1] }))).toEqual(['Next pane', 'Put all chats in one pane']);
      const calls: string[] = [];
      const list = appCommands(ctx({ panes: 3, others: [1, 3], split: (s) => calls.push(`split ${s}`), moveTo: (n) => calls.push(`move ${n}`), nextPane: () => calls.push('next'), join: () => calls.push('join') }));
      for (const l of ['Split down', 'Move to pane 3', 'Next pane', 'Put all chats in one pane']) list.find((c) => c.label === l)!.run();
      expect(calls).toEqual(['split bottom', 'move 3', 'next', 'join']);
      expect(list.find((c) => c.label === 'Next pane')!.hint).toBeTruthy();
    });
  });
  it('Mods opens the Mods page through openMods', () => {
    const calls: string[] = [];
    appCommands(ctx({ openMods: () => calls.push('mods') })).find((c) => c.id === 'v:mods')!.run();
    expect(calls).toEqual(['mods']);
  });
});

describe('matchCommands', () => {
  const items = [cmd('New session'), cmd('Refactor the rail', 'Sessions'), cmd('bug-fix', 'Playbooks'), cmd('Use the light theme'), cmd('Agents', 'Views')];

  it('a blank search offers everything, in order', () => {
    expect(labels('', items)).toEqual(items.map((c) => c.label));
    expect(labels('   ', items)).toEqual(items.map((c) => c.label));
  });

  it('matches a subsequence in any case', () => {
    expect(labels('RFR', items)).toEqual(['Refactor the rail']);
    expect(labels('nws', items)).toEqual(['New session']);
    expect(labels('zzz', items)).toEqual([]);
  });

  it('the start of a word comes before the middle of one, before a scattered match', () => {
    expect(labels('ai', [cmd('a x i'), cmd('Rail'), cmd('Aim')])).toEqual(['Aim', 'Rail', 'a x i']);
  });

  it('keeps the given order among equal matches', () => {
    expect(labels('s', [cmd('b s'), cmd('a s')])).toEqual(['b s', 'a s']);
  });
});
