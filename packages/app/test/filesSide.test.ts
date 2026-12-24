// The Files side shows the folder of the chat on screen, also when a listing asked for another chat, or before Refresh, comes late.
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { say } from '../src/appEvents.js';
import { FilesSide } from '../src/FilesSide.js';
import { listFiles, type Listing } from '../src/find.js';
import type { Sess } from '../src/state.js';

// A tiny hook store: state, refs and dependency lists live between draws; an effect runs at once when its list changed.
const h = vi.hoisted(() => ({ slots: [] as any[], i: 0 }));
vi.mock('react', async (orig) => {
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  return {
    ...(await orig<typeof import('react')>()),
    useState: (init: unknown) => {
      const s = (h.slots[h.i++] ??= { v: typeof init === 'function' ? (init as () => unknown)() : init });
      return [s.v, (v: unknown) => { s.v = typeof v === 'function' ? (v as (o: unknown) => unknown)(s.v) : v; }];
    },
    useRef: (v: unknown) => (h.slots[h.i++] ??= { current: v }),
    useCallback: (f: unknown, deps: unknown[]) => { const s = (h.slots[h.i++] ??= {}); if (!same(s.deps, deps)) Object.assign(s, { deps, f }); return s.f; },
    useEffect: (f: () => void, deps: unknown[]) => { const s = (h.slots[h.i++] ??= {}); if (!same(s.deps, deps)) { s.deps = deps; f(); } },
  };
});
vi.mock('../src/find.js', async (orig) => ({ ...(await orig<typeof import('../src/find.js')>()), listFiles: vi.fn() }));
vi.mock('../src/appEvents.js', async (orig) => ({ ...(await orig<typeof import('../src/appEvents.js')>()), say: vi.fn() }));

type El = { type: unknown; props: Record<string, any> };
const flat = (n: ReactNode): El[] => {
  if (Array.isArray(n)) return n.flatMap(flat);
  if (!isValidElement(n)) return [];
  const el = n as unknown as El;
  return [el, ...flat(el.props.children as ReactNode)];
};
const settle = () => new Promise((r) => setTimeout(r, 0));
const chat = (id: string) => ({ id, cwd: `/w/${id}` }) as Sess;
const draw = (id: string) => { const once = () => { h.i = 0; return FilesSide({ sess: chat(id), onOpen: () => {} }); }; once(); return flat(once()); };
const names = (id: string) => draw(id).filter((e) => e.props.className === 'fname').map((e) => e.props.children);
const click = (id: string, name: string) => draw(id).find((e) => e.type === 'button' && flat(e.props.children).some((c) => c.props.children === name) || (e.type === 'button' && e.props.children === name))!.props.onClick();
const list = (...n: string[]): Listing => ({ entries: n.map((name) => ({ name, type: name.includes('.') ? 'file' : 'dir' })) }) as Listing;

let asked: Array<{ id: string; dir: string; ok: (l: Listing) => void; no: (e: Error) => void }>;
beforeEach(() => {
  h.slots = [];
  asked = [];
  vi.mocked(say).mockReset();
  vi.mocked(listFiles).mockReset().mockImplementation((id, dir) => new Promise((ok, no) => { asked.push({ id, dir, ok, no }); }));
});

describe('FilesSide', () => {
  it('a listing of the chat before that comes late is not shown', async () => {
    draw('a');
    draw('b');
    expect(asked.map((x) => x.id)).toEqual(['a', 'b']);
    asked[0]!.ok(list('old.txt'));
    await settle();
    expect(names('b')).toEqual([]);
    asked[1]!.ok(list('new.txt'));
    await settle();
    expect(names('b')).toEqual(['new.txt']);
  });

  it('nor when it comes after the right one, or from before Refresh', async () => {
    draw('a');
    draw('b');
    asked[1]!.ok(list('new.txt'));
    asked[0]!.ok(list('old.txt'));
    await settle();
    expect(names('b')).toEqual(['new.txt']);
    click('b', 'Refresh');
    click('b', 'Refresh');
    asked[3]!.ok(list('newest.txt'));
    asked[2]!.ok(list('new.txt'));
    await settle();
    expect(names('b')).toEqual(['newest.txt']);
  });

  it('a late failure of the chat before says nothing; one of this chat does, and can be asked again', async () => {
    draw('a');
    draw('b');
    asked[0]!.no(new Error('gone'));
    asked[1]!.ok(list('src'));
    await settle();
    expect(say).not.toHaveBeenCalled();
    click('b', 'src');
    expect(asked[2]).toMatchObject({ id: 'b', dir: 'src' });
    asked[2]!.no(new Error('no'));
    await settle();
    expect(say).toHaveBeenCalledWith('Could not list src: no');
    click('b', 'src');
    asked[3]!.ok(list('in.txt'));
    await settle();
    expect(names('b')).toEqual(['src', 'in.txt']);
  });
});
