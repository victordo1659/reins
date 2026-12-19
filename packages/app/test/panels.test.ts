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

  it('sizes: an unreadable store gives the defaults, and stored sizes are clamped', async () => {
    const { readSizes } = await import('../src/panels.js');
    const sz = (v: string) => ({ getItem: () => v });
    expect(readSizes({ getItem: () => null })).toEqual({});
    expect(readSizes(sz('not json'))).toEqual({});
    expect(readSizes({ getItem: () => { throw new Error('no storage'); } })).toEqual({});
    expect(readSizes(sz('{"side":"wide","insp":null}'))).toEqual({});
    expect(readSizes(sz('{"side":9999,"insp":1}'))).toEqual({ side: 480, insp: 240 });
    expect(readSizes(sz('{"side":300}'))).toEqual({ side: 300 });
  });

  it('setSize clamps, sets the variable and the attribute, and stores it; a write error is said once', async () => {
    const { setSize, readSizes } = await import('../src/panels.js');
    const props: Record<string, string> = {};
    const r = { dataset: {} as Record<string, string | undefined>, style: { setProperty: (k: string, v: string) => { props[k] = v; } } };
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    expect(setSize('side', 300, r, s)).toBe(300);
    expect(props['--w-side']).toBe('300px');
    expect(r.dataset.sideW).toBe('300');
    expect(setSize('side', 5000, r, s)).toBe(480);
    expect(setSize('insp', 380, r, s)).toBe(380);
    expect(props['--w-pb']).toBe('380px');
    expect(readSizes(s)).toEqual({ side: 480, insp: 380 });
    const said: string[] = [];
    vi.stubGlobal('window', { dispatchEvent: (e: CustomEvent<{ text: string }>) => said.push(e.detail.text) });
    const bad = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    setSize('side', 200, r, bad); setSize('side', 210, r, bad);
    expect(said.length).toBe(1);
  });

  it('applies stored sizes at import as the variable and the attribute', async () => {
    const props: Record<string, string> = {};
    const r = { dataset: {} as Record<string, string | undefined>, style: { setProperty: (k: string, v: string) => { props[k] = v; } } };
    const m = new Map([['reins-sizes', '{"side":320,"insp":400}']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: () => undefined });
    vi.stubGlobal('document', { documentElement: r });
    await import('../src/panels.js');
    expect(props['--w-side']).toBe('320px');
    expect(props['--w-pb']).toBe('400px');
    expect(r.dataset.sideW).toBe('320');
  });

  it('sets nothing at import when no size is stored', async () => {
    const props: Record<string, string> = {};
    const r = { dataset: {} as Record<string, string | undefined>, style: { setProperty: (k: string, v: string) => { props[k] = v; } } };
    vi.stubGlobal('localStorage', store());
    vi.stubGlobal('document', { documentElement: r });
    await import('../src/panels.js');
    expect(props).toEqual({});
    expect('sideW' in r.dataset).toBe(false);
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
