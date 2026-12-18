import { describe, it, expect, vi, afterEach } from 'vitest';

const store = (init?: string) => {
  const m = new Map<string, string>(init === undefined ? [] : [['reins-panels', init]]);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
};
const root = () => ({ dataset: {} as Record<string, string | undefined> });

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('panels', () => {
  it('both panels are open when nothing is stored, or the store is broken', async () => {
    const { readPanels } = await import('../src/panels.js');
    expect(readPanels(store())).toEqual({ side: true, inspector: true });
    expect(readPanels(store('not json'))).toEqual({ side: true, inspector: true });
    expect(readPanels({ getItem: () => { throw new Error('no storage'); } })).toEqual({ side: true, inspector: true });
  });

  it('sets a panel, reads it back, and sets or removes the attribute', async () => {
    const { readPanels, setPanel } = await import('../src/panels.js');
    const s = store(), r = root();
    setPanel('side', false, r, s);
    expect(r.dataset.side).toBe('hidden');
    expect(readPanels(s)).toEqual({ side: false, inspector: true });
    setPanel('inspector', false, r, s);
    expect(r.dataset.inspector).toBe('hidden');
    expect(readPanels(s)).toEqual({ side: false, inspector: false });
    setPanel('side', true, r, s);
    expect('side' in r.dataset).toBe(false);
    expect(r.dataset.inspector).toBe('hidden');
    expect(readPanels(s)).toEqual({ side: true, inspector: false });
  });

  it('applies the stored state when it is first imported', async () => {
    const r = root();
    vi.stubGlobal('localStorage', store('{"side":false,"inspector":false}'));
    vi.stubGlobal('document', { documentElement: r });
    await import('../src/panels.js');
    expect(r.dataset.side).toBe('hidden');
    expect(r.dataset.inspector).toBe('hidden');
  });

  it('leaves the attributes off at import when a panel is open', async () => {
    const r = root();
    vi.stubGlobal('localStorage', store('{"side":true}'));
    vi.stubGlobal('document', { documentElement: r });
    await import('../src/panels.js');
    expect('side' in r.dataset).toBe(false);
    expect('inspector' in r.dataset).toBe(false);
  });
});
