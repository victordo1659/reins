import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { CheckResult, PointChoice, PointRow, RestorePreview } from '@reins/server/safety-types.js';
import type { Actions, Ctx } from '../src/rows.js';
import type { Sess } from '../src/state.js';
import { cardView, clock, foldPoint, render, type } from '../src/rows/point.js';
import { RestoreView } from '../src/RestorePreview.js';
import { drawable, hidden } from '../src/rows/hidden.js';
import { pickedWords } from '../src/Chat.js';

const at = (h: number, m: number, s = 0) => new Date(2026, 10, 6, h, m, s).getTime();
const sess = { id: 's', cwd: '/w', rows: [] as LogRow[] } as unknown as Sess;
const plain: Actions = { answer: () => Promise.resolve(), resume: () => undefined };
const ctxOf = (rows: LogRow[] = [], act: Actions = plain): Ctx => ({ sess: { ...sess, rows } as Sess, act });
const row = (kind: string, data: unknown, seq = 3): LogRow => ({ sessionId: 's', seq, ts: 1, type: kind, data });
const passed: CheckResult = { command: 'npm test', exitCode: 0, passed: true, ms: 3000, tail: '' };
const point = (extra: Partial<PointRow> = {}): PointRow => ({
  id: 'r_00000001', at: at(14, 1), ms: 20, ended: at(14, 2, 20), before: 'b1', after: 'a1', check: passed,
  files: [{ path: 'cart.js', add: 1, del: 1, was: 'changed' }, { path: 'cart.test.js', add: 4, del: 0, was: 'added' }], ...extra,
});
const pointRow = (extra: Partial<PointRow> = {}) => row('point', point(extra));
const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const card = (rows: LogRow[], act: Actions = plain) => cardView(rows[0]!, ctxOf(rows, act));

type Btn = { props: { onClick?: () => void; children?: ReactNode } };
const buttons = (node: ReactNode): Btn[] => {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement(node)) return [];
  const p = node.props as { children?: ReactNode };
  return [...(node.type === 'button' ? [node as unknown as Btn] : []), ...buttons(p.children)];
};
const labels = (node: ReactNode) => buttons(node).map((b) => html(b.props.children));
const choice = (to: PointChoice['to'], extra: Partial<PointChoice> = {}): LogRow => row('point_choice', { id: 'r_00000001', to, at: at(14, to === 'restored' ? 6 : 5), ...extra }, 4);

describe('foldPoint', () => {
  it('the last point_choice wins and the last check_ran replaces the check', () => {
    const failed: CheckResult = { ...passed, exitCode: 1, passed: false };
    const rows = [pointRow(), choice('revised'), choice('kept'), row('check_ran', { id: 'r_00000001', check: failed }, 5), row('check_ran', { id: 'r_other', check: passed }, 6)];
    const f = foldPoint(rows, 'r_00000001')!;
    expect(f.choice?.to).toBe('kept');
    expect(f.check?.passed).toBe(false);
    expect(foldPoint([pointRow(), row('check_ran', { id: 'r_other', check: failed })], 'r_00000001')!.check?.passed).toBe(true);
  });
  it('no choice stays undecided; an unknown point is undefined', () => {
    expect(foldPoint([pointRow()], 'r_00000001')!.choice).toBeUndefined();
    expect(foldPoint([pointRow()], 'r_nothing')).toBeUndefined();
  });
});

describe('card', () => {
  it('a job with files and a passed check', () => {
    expect(type).toBe('point');
    const h = html(render(pointRow(), ctxOf([pointRow()])));
    expect(h).toContain('Job 14:01 to 14:02 · 1m 20s');
    expect(h.replace(/<[^>]+>/g, '')).toContain('Changed 2 files: cart.js +1 -1, cart.test.js new');
    expect(h).toContain('<span class="cnt-add">+1</span>');
    expect(h).toContain('Check passed: npm test · 3 s');
    expect(labels(card([pointRow()]))).toEqual(['Keep', 'Revise', 'Restore', 'See changes']);
  });
  it('a failed check shows its exit code and Show output', () => {
    const h = html(card([pointRow({ check: { ...passed, exitCode: 1, passed: false, ms: 4000, tail: 'boom' } })]));
    expect(h).toContain('Check failed: npm test · exit 1 · 4 s');
    expect(h).toContain('Show output');
    expect(h).not.toContain('Check passed');
  });
  it('a moved check says why and offers Run it; no check offers Set one', () => {
    const moved = html(card([pointRow({ check: { ...passed, moved: true, skipped: 'package.json changed, so the check was not run.' } })]));
    expect(moved).toContain('package.json changed, so the check was not run.');
    expect(moved).toContain('Run it');
    const none = html(card([pointRow({ check: undefined })]));
    expect(none).toContain('No check is set for this project.');
    expect(none).toContain('Set one');
    expect(html(card([pointRow()]))).not.toContain('Set one');
    expect(html(card([pointRow()]))).not.toContain('Run it');
  });
  it('shared words show only when shared', () => {
    expect(html(card([pointRow({ shared: true })]))).toContain('Another chat worked in this folder at the same time; its changes may be in this list.');
    expect(html(card([pointRow()]))).not.toContain('Another chat worked');
  });
  it('why with no before: the words and no Restore; why WITH before: the words and Restore', () => {
    const none = card([pointRow({ before: undefined, after: undefined, why: 'This folder has too many files for a restore point.' })]);
    expect(html(none)).toContain('This folder has too many files for a restore point.');
    expect(labels(none)).not.toContain('Restore');
    const partial = card([pointRow({ why: 'Some files could not be read when this point was taken. Restore leaves them as they are.' })]);
    expect(html(partial)).toContain('Some files could not be read');
    expect(labels(partial)).toContain('Restore');
  });
});

describe('a job that changed no file (W67)', () => {
  it('draws no card, kept or not; one with something to tell still does', () => {
    expect(card([pointRow({ files: [] })])).toBeNull();
    expect(card([pointRow({ files: [], check: undefined }), choice('kept')])).toBeNull();
    expect(html(card([pointRow({ files: [], why: 'Too many files.' })]))).toContain('Too many files.');
    expect(html(card([pointRow({ files: [], check: { ...passed, exitCode: 1, passed: false } })]))).toContain('Check failed');
  });
});

describe('folded card', () => {
  it('kept', () => {
    const rows = [pointRow(), choice('kept')];
    const v = card(rows);
    expect(html(v)).toContain('Kept 14:05');
    expect(labels(v)).toEqual(expect.arrayContaining(['Save as playbook', 'See changes']));
    expect(labels(v)).not.toContain('Remember something');
    expect(labels(v)).not.toContain('Keep');
  });
  it('revised', () => {
    expect(html(card([pointRow(), choice('revised')]))).toContain('Revising 14:05');
  });
  it('restored, with Undo restore and the paths left', () => {
    const v = card([pointRow(), choice('restored', { undo: 'u1', undoAt: at(14, 6), left: ['a.txt'] })]);
    expect(html(v)).toContain('Restored 14:06');
    expect(html(v)).toContain('Not put back: a.txt');
    expect(labels(v)).toContain('Undo restore');
  });
});

describe('clicks', () => {
  it('Keep calls act.choose with the point id and kept; Revise with revised', () => {
    const calls: Array<[string, string]> = [];
    const act: Actions = { ...plain, choose: (p, to) => { calls.push([p, to]); } };
    const v = card([pointRow()], act);
    buttons(v).find((b) => html(b.props.children) === 'Keep')!.props.onClick!();
    buttons(v).find((b) => html(b.props.children) === 'Revise')!.props.onClick!();
    expect(calls).toEqual([['r_00000001', 'kept'], ['r_00000001', 'revised']]);
  });
  it('Restore, See changes, Save as playbook, Undo restore call their Actions', () => {
    const calls: string[] = [];
    const act: Actions = {
      ...plain, restore: (p, to) => { calls.push(`restore ${p} ${to}`); }, changesOf: (p) => { calls.push(`changes ${p}`); },
      saveChat: (n) => { calls.push(`save ${n}`); }, checkNow: (p) => { calls.push(`check ${p}`); },
    };
    const click = (v: ReactNode, name: string) => buttons(v).find((b) => html(b.props.children) === name)!.props.onClick!();
    const fresh = card([pointRow()], act);
    click(fresh, 'Restore');
    click(fresh, 'See changes');
    const kept = card([pointRow(), choice('kept')], act);
    click(kept, 'Save as playbook');
    click(card([pointRow(), choice('restored', { undo: 'u1' })], act), 'Undo restore');
    click(card([pointRow({ check: { ...passed, moved: true, skipped: 'moved' } })], act), 'Run it');
    expect(calls).toEqual(['restore r_00000001 before', 'changes r_00000001', 'save 3', 'restore r_00000001 undo', 'check r_00000001']);
  });
  it('with no member of Actions a click does not throw', () => {
    const v = card([pointRow()]);
    for (const b of buttons(v)) expect(() => b.props.onClick?.()).not.toThrow();
  });
});

describe('RestoreView', () => {
  const preview = (extra: Partial<RestorePreview> = {}): RestorePreview => ({
    point: 'r_00000001', to: 'before', at: at(14, 1), current: 't1', later: 1, kept: ['.env'],
    files: [
      { path: 'cart.js', add: 1, del: 1, was: 'changed' },
      { path: 'notes.txt', add: 2, del: 0, was: 'added' },
      { path: 'old.css', add: 0, del: 3, was: 'removed' },
      { path: '.env', add: 1, del: 0, was: 'added' },
    ], ...extra,
  });
  const view = (p: RestorePreview, extra: object = {}) => html(RestoreView({ p, onApply: () => undefined, onCancel: () => undefined, ...extra }));
  it('the example of the spec', () => {
    const h = view(preview());
    expect(h).toContain('Put files back to how they were at 14:01, before this job.');
    expect(h).toContain('This also undoes 1 later job of this chat.');
    expect(h).toContain('cart.js');
    expect(h).toContain('goes back (+1 -1)');
    expect(h).toContain('is removed (made after 14:01)');
    expect(h).toContain('comes back (deleted since then)');
    expect(h).toContain('stays (it was there before 14:01; git ignored it then)');
    expect(h).toContain('Files git ignores (like node_modules) are not in restore points and are left as they are.');
    expect(h).toContain('Put files back');
    expect(h).toContain('Cancel');
    expect(h).not.toContain('disabled');
  });
  it('no later jobs: no later line; later 2 is plural', () => {
    expect(view(preview({ later: 0 }))).not.toContain('later job');
    expect(view(preview({ later: 2 }))).toContain('This also undoes 2 later jobs of this chat.');
  });
  it('while it applies it says so in a status line; otherwise it does not', () => {
    const h = view(preview(), { applying: true });
    expect(h).toContain('role="status"');
    expect(h).toContain('Putting files back...');
    expect(h).toContain('disabled');
    expect(view(preview())).not.toContain('role="status"');
    expect(view(preview())).not.toContain('Putting files back...');
  });
  it('busy shows the words and disables Put files back', () => {
    const h = view(preview({ busy: 'Another chat is working in this folder.' }));
    expect(h).toContain('Another chat is working in this folder.');
    expect(h).toContain('disabled');
  });
  it('a patch is labelled as the change since then', () => {
    const h = view(preview(), { patches: { 'cart.js': '@@ -1 +1 @@\n-a\n+b\n' } });
    expect(h).toContain('+b');
    expect(h).toContain('Restore reverses this');
  });
  it('apply words show', () => {
    expect(view(preview(), { words: 'Put back 3 of 4 files. Not put back: a.txt (in use by another program?).' })).toContain('Put back 3 of 4 files.');
  });
});

describe('hidden rows', () => {
  it('point_choice, check_started and check_ran draw nothing; point draws', () => {
    for (const t of ['point_choice', 'check_started', 'check_ran']) {
      expect(hidden.has(t)).toBe(true);
      expect(drawable(row(t, {}))).toBe(false);
    }
    expect(hidden.has('point')).toBe(false);
    expect(drawable(pointRow())).toBe(true);
  });
});

describe('pickedWords', () => {
  it('the chat size against the model window, short', () => {
    expect(pickedWords({ id: 'm', label: 'M', window: 1000000 }, 512000)).toBe('512k / 1M context');
    expect(pickedWords({ id: 'm', label: 'M', window: 200000 }, 900)).toBe('900 / 200k context');
  });
  it('before the first reply only the window; nothing with no window; never the price, hint or effort', () => {
    expect(pickedWords({ id: 'm', label: 'M', hint: 'Fast', window: 1000000, price: { input: 1 } }, undefined)).toBe('1M context');
    expect(pickedWords({ id: 'm', label: 'M', price: { input: 0.1 } }, 10)).toBeUndefined();
    expect(pickedWords(undefined, 10)).toBeUndefined();
  });
});

describe('clock', () => {
  it('two digits, local time', () => {
    expect(clock(at(9, 5))).toBe('09:05');
  });
});
