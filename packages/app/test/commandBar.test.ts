import { describe, it, expect } from 'vitest';
import { appCommands, matchCommands, type AppCtx, type Cmd } from '../src/commandBar.js';
import type { Side } from '../src/Activity.js';
import type { Sess } from '../src/state.js';

const cmd = (label: string, group = 'Actions'): Cmd => ({ id: label, group, label, run: () => {} });
const labels = (q: string, items: Cmd[]) => matchCommands(q, items).map((c) => c.label);

describe('appCommands', () => {
  const sess = { id: 's1', cwd: 'C:\\work\\reins', status: 'idle', explicitTitle: 'Fix it' } as unknown as Sess;
  const ctx = (over: Partial<AppCtx> = {}) => ({ sessions: [sess], sess, playbooks: [{ path: 'a.reins.md', name: 'bug-fix' }], theme: 'dark' as const, settings: false, side: 'sessions' as Side, newChat: () => {}, open: () => {}, runPlaybook: () => {}, flip: () => {}, goSide: () => {}, ...over });
  it('is the list the app drew before the move: New chat, a chat, a playbook, theme, Views', () => {
    expect(appCommands(ctx()).map((c) => [c.id, c.group, c.label, c.hint])).toEqual([
      ['new', 'Actions', 'New chat', 'Ctrl O'],
      ['s:s1', 'Chats', 'Fix it', 'reins'],
      ['p:a.reins.md', 'Playbooks', 'Run bug-fix', undefined],
      ['theme', 'Actions', 'Use the light theme', undefined],
      ['v:playbooks', 'Views', 'Playbooks', undefined],
      ['v:agents', 'Views', 'Agents', undefined],
    ]);
  });
  it('leaves out what does not apply, and runs through the handlers', () => {
    const calls: string[] = [];
    const list = appCommands(ctx({ sess: { ...sess, status: 'running' }, theme: 'light', settings: true, open: (id: string) => calls.push(`open ${id}`), goSide: (s: Side) => calls.push(`side ${s}`) }));
    expect(list.map((c) => c.id)).toEqual(['new', 's:s1', 'theme', 'v:sessions', 'v:playbooks', 'v:agents']);
    expect(list.find((c) => c.id === 'theme')!.label).toBe('Use the dark theme');
    list.find((c) => c.id === 's:s1')!.run();
    list.find((c) => c.id === 'v:agents')!.run();
    expect(calls).toEqual(['open s1', 'side agents']);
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
