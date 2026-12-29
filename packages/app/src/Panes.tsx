import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Grip } from './Grip.js';
import { dropSide, MAX_AT, MAX_PANES, MIN_AT, move, order, paneOf, rects, split, type Layout, type Node, type Rect, type Side } from './layout.js';
import { at as pointer, rect } from './zoom.js';
import './panes.css';

const MOVED = 6;   // a press that moves less than this is a click
const WORDS: Record<Side, string> = { left: 'Split left', right: 'Split right', top: 'Split up', bottom: 'Split down', center: 'Move here' };

const under = (n: Node): string[] => ('pane' in n ? [n.pane] : [...under(n.a), ...under(n.b)]);
const nodeAt = (n: Node, path: string): Node => (path && !('pane' in n) ? nodeAt(n[path[0] as 'a' | 'b'], path.slice(1)) : n);
/** The half (or the whole) of a pane a drop on `side` would take, in percent. */
const half = (r: Rect, side: Side): Rect =>
  side === 'left' ? { ...r, w: r.w / 2 } : side === 'right' ? { ...r, x: r.x + r.w / 2, w: r.w / 2 }
    : side === 'top' ? { ...r, h: r.h / 2 } : side === 'bottom' ? { ...r, y: r.y + r.h / 2, h: r.h / 2 } : r;
const pct = (r: Rect) => ({ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` });

type Over = { pane: string; side: Side };

/**
 * The chat panes: every pane is one flat child keyed by its id and placed by percent, so a split or a close never remounts a pane that did not move.
 * `render` draws the inside of a pane (its tab strip and its chat); `drag` is the strip's way to start a drag of a tab.
 */
export function Panes({ layout, title, nameOf, onResize, onFocus, onHover, onDrop, onOne, render, dragRef }: {
  layout: Layout;
  /** Whether the window is too small for all panes, so only the focused one shows. */
  onOne: (small: boolean) => void;
  /** Set to `start` while mounted, so the side list and the search hits can start a drag too. */
  dragRef?: MutableRefObject<((id: string, e: PointerEvent) => void) | null>;
  title: (pane: string) => string;
  nameOf: (id: string) => string;
  onResize: (path: string, at: number) => void;
  onFocus: (pane: string) => void;
  /** The mouse moved onto a pane, with no button down, while more than one is on screen. False = not now: the next move asks again. */
  onHover: (pane: string, el: HTMLElement) => boolean;
  /** The layout a drop would give. The caller decides (a refused leave cancels the drop). */
  onDrop: (next: Layout) => void;
  render: (pane: string, n: number, drag: (id: string, e: PointerEvent) => void) => ReactNode;
}) {
  const lay = useRef(layout);
  lay.current = layout;
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => setSize({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over: Over | null } | null>(null);
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);

  const hit = (id: string, x: number, y: number): Over | null => {
    const at = document.elementFromPoint(x, y);
    const el = at?.closest<HTMLElement>('.pane');
    const pane = el?.dataset.pane;
    if (!el || !pane) return null;
    const l = lay.current;
    const from = paneOf(l, id);
    if (from === pane && l.panes[pane]!.tabs.length < 2) return null;   // its own only tab: nothing to do
    const r = rect(el);
    // on the tab strip the chat joins the tabs there; the edges below it split
    const side = at!.closest('.ctabs') ? 'center' : dropSide({ x: r.x, y: r.y, w: r.width, h: r.height }, pointer({ clientX: x, clientY: y }), { x: r.width >= 560, y: r.height >= 400 }, order(l).length >= MAX_PANES);
    return side === 'center' && from === pane ? null : { pane, side };
  };

  const start = (id: string, e: PointerEvent) => {
    stop.current();
    const x0 = e.clientX, y0 = e.clientY;
    let live = false;
    const end = () => {
      window.removeEventListener('pointermove', pm);
      window.removeEventListener('pointerup', pu);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove('pane-dragging');
      stop.current = () => {};
      setDrag(null);
    };
    const pm = (ev: PointerEvent) => {
      if (!live) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < MOVED) return;
        live = true;
        document.body.classList.add('pane-dragging');
      }
      setDrag({ id, ...pointer(ev), over: hit(id, ev.clientX, ev.clientY) });
    };
    const pu = (ev: PointerEvent) => {
      const over = live ? hit(id, ev.clientX, ev.clientY) : null;
      end();
      if (!over) return;
      const l = lay.current;
      const next = over.side === 'center' ? move(l, id, over.pane) : split(l, over.pane, over.side, id);
      if (next !== l) drop.current(next);
    };
    const cancel = () => end();
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') end(); };
    window.addEventListener('pointermove', pm);
    window.addEventListener('pointerup', pu);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    stop.current = end;
  };

  useEffect(() => {
    if (!dragRef) return;
    dragRef.current = start;
    return () => { dragRef.current = null; };
  });
  const r = rects(layout);
  const o = order(layout);
  const many = o.length > 1;
  const small = many && (size.w < 640 || size.h < 440);   // one pane at a time; the others stay mounted, only hidden
  useEffect(() => onOne(small), [small]);
  // The mouse acts only when it really moved: a pane that comes under a resting mouse (the search closing over it) must not take the keyboard.
  // Its last place and the pane that took the mouse, in a ref: nothing is drawn again for a move.
  const mouse = useRef({ x: -1, y: -1, pane: '' });
  const moved = (p: string, e: ReactPointerEvent<HTMLElement>) => {
    const m = mouse.current;
    if (e.pointerType !== 'mouse' || (e.clientX === m.x && e.clientY === m.y)) return;
    m.x = e.clientX;
    m.y = e.clientY;
    if (!many || small || e.buttons || m.pane === p) return;
    if (onHover(p, e.currentTarget)) m.pane = p;
  };
  // A press on another pane asks for the focus once. It also gives that pane's text box the keyboard, and after "Cancel" the
  // focus event would ask again, so it is skipped until the press ends. A dialog may eat the pointerup: a key ends it too.
  const pressed = useRef('');
  const press = (p: string) => {
    if (p === lay.current.focus) return;
    pressed.current = p;
    const ends = ['pointerup', 'pointercancel', 'keydown'];
    const end = () => { pressed.current = ''; for (const t of ends) window.removeEventListener(t, end, true); };
    for (const t of ends) window.addEventListener(t, end, true);
    onFocus(p);
  };
  const over = drag?.over;
  const px = (dir: 'row' | 'col', path: string) => {
    const e = under(nodeAt(layout.root, path)).map((p) => r.panes[p]!);
    const a = dir === 'row' ? Math.max(...e.map((q) => q.x + q.w)) - Math.min(...e.map((q) => q.x)) : Math.max(...e.map((q) => q.y + q.h)) - Math.min(...e.map((q) => q.y));
    return 10000 / (a * (dir === 'row' ? size.w : size.h));   // percent of the split per pixel
  };
  return (
    <div ref={root} className={small ? 'panes many one' : many ? 'panes many' : 'panes'}>
      {Object.keys(layout.panes).map((p) => {
        const n = o.indexOf(p) + 1;
        const on = p === layout.focus;
        return (
          <section key={p} className={on ? 'pane on' : 'pane'} data-pane={p} style={pct(r.panes[p]!)}
            aria-label={`Pane ${n}: ${title(p)}${many && on ? ', focused' : ''}`}
            onPointerMove={(e) => moved(p, e)} onPointerLeave={() => { if (mouse.current.pane === p) mouse.current.pane = ''; }}
            onPointerDown={() => press(p)} onFocus={() => { if (p !== lay.current.focus && pressed.current !== p) onFocus(p); }}>
            {render(p, n, start)}
            {small && on && <p className="pane-one" role="status">Showing this pane only. Make the window bigger to see all {o.length}.</p>}
          </section>
        );
      })}
      {r.bars.map((b) => (
        <Grip key={b.path || 'root'} label="Resize panes" dir={b.dir === 'row' ? 'x' : 'y'} value={Math.round(b.at * 10) / 10} min={MIN_AT} max={MAX_AT} step={5} sign={1}
          scale={px(b.dir, b.path)} reset={50} text={(v) => `${v} percent`} onChange={(v) => onResize(b.path, v)}
          style={{ left: `${b.x}%`, top: `${b.y}%`, ...(b.dir === 'row' ? { height: `${b.h}%` } : { width: `${b.w}%` }) }} />
      ))}
      {over && r.panes[over.pane] && <div className="drop-preview" aria-hidden="true" style={pct(half(r.panes[over.pane]!, over.side))}><span>{WORDS[over.side]}</span></div>}
      {drag && <div className="pane-drag" aria-hidden="true" style={{ left: drag.x + 12, top: drag.y + 12 }}>{nameOf(drag.id)}</div>}
    </div>
  );
}
