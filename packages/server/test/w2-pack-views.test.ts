// W2 A1: the default pack names where each kind sits on the canvas (`view.node`) and what the add menu says of a condition (`menu`, `gateOnly`).
import { afterEach, describe, expect, it } from 'vitest';
import { loadMods } from '../src/mods/loader.js';
import { startMods } from '../src/engines.js';
import { servedKinds } from '../src/mods/kinds-view.js';
import type { Mods } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

const homes: Array<ReturnType<typeof tempHome>> = [];
const loaded: Mods[] = [];
afterEach(() => {
  for (const m of loaded.splice(0).reverse()) m.dispose();
  for (const h of homes.splice(0)) h.cleanup();
});

const boot = async () => {
  const h = tempHome();
  homes.push(h);
  const mods = await startMods({ dir: h.home, env: {} });
  loaded.push(mods);
  return mods;
};

describe('the default pack on the canvas', () => {
  it('every manifest loads with no problem and every view is served', async () => {
    const mods = await boot();
    expect(mods.mods.flatMap((m) => m.problems)).toEqual([]);
    expect(servedKinds(mods).problems).toEqual([]);
  });

  it('every family has exactly one menu entry, on the kind named like the family', async () => {
    const { kinds } = servedKinds(await boot());
    const families = new Set(kinds.flatMap((k) => (k.node ? [k.node.family] : [])));
    expect([...families].sort()).toEqual(['fork', 'gate', 'phase', 'playbook', 'run']);
    for (const f of families) {
      const menus = kinds.filter((k) => k.node?.family === f && k.node.menu);
      expect(menus.map((k) => k.kind)).toEqual([f]);
    }
    expect(kinds.filter((k) => k.node?.menu).map((k) => k.node!.menu!.label)).toEqual(['Ask AI', 'Run command', 'Check', 'At the same time', 'Playbook']);
  });

  it('the shapes of the plan are served', async () => {
    const { kinds } = servedKinds(await boot());
    const node = (k: string) => kinds.find((v) => v.kind === k)?.node;
    expect(node('run')).toEqual({ family: 'run', menu: { label: 'Run command', hint: 'Tests, a build, any command' }, ports: { fail: 'If it fails' }, leavesLoop: true });
    expect(node('repeat')).toEqual({ family: 'gate', ports: { yes: 'yes', back: 'not yet: try again' } });
    expect(node('say')).toEqual({ family: 'phase', disc: true });
    expect(node('subagent')).toEqual({ family: 'phase', variant: 'Another model' });
    expect(node('verify')).toBeUndefined();
  });

  it('the conditions carry their menu entries; approve is for a gate only', async () => {
    const { conds } = servedKinds(await boot());
    const by = (t: string) => conds.find((c) => c.t === t)!;
    expect(by('approve').gateOnly).toBe(true);
    expect(by('approve').menu).toEqual({ label: 'You approve', hint: 'It pauses and shows you the result', top: true });
    for (const t of ['cmd', 'tests', 'llm', 'diff', 'touches']) expect(by(t).menu?.top).toBe(true);
    expect(by('cmd').gateOnly).toBeUndefined();
    expect(by('done').menu).toBeUndefined();
  });

  it('a condition menu with no hint is refused with words', async () => {
    const h = tempHome();
    homes.push(h);
    h.writeMod('bad-cond', { reins: 1, id: 'bad-cond', kind: 'condition', version: '1.0.0', label: 'bad', main: 'index.js', order: 140, provides: { conditions: ['zz'] }, view: { zz: { label: 'zz', fresh: { t: 'zz' }, menu: { label: 'x' } } } }, { 'index.js': 'export default function activate() {}\n' });
    const mods = await loadMods({ bundledDir: h.home + '/no-bundled', userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
    loaded.push(mods);
    const problems = mods.mods.find((m) => m.id === 'bad-cond')!.problems.join('\n');
    expect(problems).toContain('menu');
    expect(problems).toContain('hint');
  });
});
