import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as KeyEvent, type MouseEvent as MouseEv, type PointerEvent } from 'react';
import type { Step, Workflow } from '@reins/core';
import { Icon } from './icons.js';
import { ContextMenu, type MenuItem } from './ContextMenu.js';
import { NodeFace } from './NodeFace.js';
import { AddMenu } from './AddMenu.js';
import { Wires, anchor } from './Wires.js';
import { itemsFor, type MenuCtx, type MenuTarget } from './menus.js';
import { addLoose, freedBy, park, splitAtEnd } from './arrange.js';
import { capBackward, duplicateSteps, moveStep, placeOf, stackEnd, type Place } from './blocks.js';
import { addAfter, together, wireTo } from './canvasEdit.js';
import { addCheckAfter } from './checkKind.js';
import { flatSteps, removeLinks } from './canvas.js';
import { viewOf } from './canvasKinds.js';
import { forkFamily, menuEntries } from './families.js';
import { StatusCtx } from './StepChips.js';
import type { Layout } from './editorState.js';
import { cx } from './generic.js';
import { NODE_H, NODE_W, graphOf, wrapped, type GNode, type GWire, type PortName } from './graph.js';
import { isTyping, matchKey, type ActName, type On } from './keys.js';
import { neighbour, readingOrder, stepIds, stepKey, type Key } from './selection.js';
import { at as pointer, rect } from './zoom.js';
import { boundsOf,fitBounds, putInside, reveal as revealCam, toWorld, ZOOM, zoomAt, type Cam, type Pt, type Rect } from './surface.js';

// The acts the canvas keeps (plan D27). keys.ts still lists the old ones until A5 removes them; the canvas ignores those.
export const ACTS: readonly ActName[] = ['delete', 'select', 'focusPrev', 'focusNext', 'pan', 'moveUp', 'moveDown', 'undo', 'redo', 'escape', 'zoomIn', 'zoomOut', 'zoomReset', 'fit', 'menu', 'park', 'showInChat', 'editInText', 'duplicate', 'deleteLink', 'addCheck'];
export const keyAct = (e: { key: string; ctrl: boolean; shift: boolean; alt: boolean }, on: On): ActName | undefined => {
  const act = matchKey(e, on);
  return act && ACTS.includes(act) ? act : undefined;
};

// The camera a playbook opens with: 100 %, the first nodes at the left (Start left of centre), the first row in the upper half so what hangs under Start shows.
// A graph that fits in the pane is centred instead (Fit's own camera). 44 px stay clear at the top and 48 at the bottom (the zoom toolbar).
export function openCam(all: Rect, first: Rect[], view: { w: number; h: number }, pad = 32): Cam {
  const f = fitBounds(all, { w: view.w, h: view.h - 92 }, 24);
  if (f.zoom >= 1) return { ...f, y: f.y + 44 };
  const a = boundsOf(first)!;
  return { zoom: 1, x: Math.max(pad, (view.w - a.w) / 2) - a.x, y: view.h * 0.4 - (a.y + a.h / 2) };
}

export type CanvasEdit ={ lay?: (l: Layout) => Layout; then?: (applied: boolean) => void; structural?: true };
// Every gesture of the canvas changes the shape of the playbook, so every edit it sends is structural (plan D14).
export const structural = (o: CanvasEdit = {}): CanvasEdit => ({ ...o, structural: true });

// The place Alt+Up (-1) and Alt+Down (+1) ask moveStep for; none at the end of the list or for a loose block. Down counts one extra: the index is a gap, taken before the step leaves it.
export function stepPlace(w: Workflow, id: string, by: -1 | 1, tail: ReadonlySet<string>): Place | undefined {
  const p = placeOf(w, id);
  if (!p || id.startsWith('l:')) return undefined;
  if (by < 0) return p.index > (tail.has(id) ? stackEnd(w) + 1 : 0) ? { ...p, index: p.index - 1 } : undefined;
  const list = p.parent === undefined ? w.steps : flatSteps(w.steps).find((s) => s.id === p.parent)?.[p.branch];
  return p.index === (list?.length ?? 0) - 1 || (p.parent === undefined && p.index === stackEnd(w) - 1) ? undefined : { ...p, index: p.index + 2 };
}

// "Connect to...": the steps `wireTo` takes a wire to from this port, and no other (a wire that would change nothing is left out too).
export function connectTargets(w: Workflow, from: { key: string; port: PortName }): Array<{ id: string; label: string }> {
  return flatSteps(w.steps).flatMap((s) => {
    const r = wireTo(w, from, s.id);
    return 'refused' in r || r.w === w ? [] : [{ id: s.id, label: s.title || viewOf(s.kind).card?.label || s.id }];
  });
}

// What Delete takes: on a node its selection when it is in it, else the node itself; on the viewport the selection; on Start nothing.
export const deleteKeys = (id: string, sel: ReadonlySet<Key>, on: On): Key[] => {
  const k = keyOf(id);
  return (k ? (sel.has(k) ? [...sel] : [k]) : on === 'view' ? [...sel] : []).filter((x) => x.startsWith('s:') || x.startsWith('l:'));
};

// Tab over the stops of one node (the node, then its ports and + buttons): the next one, or none at either end, where Tab leaves the canvas as it would anywhere.
export const stopAfter = (count: number, at: number, back: boolean): number | undefined => {
  const to = at + (back ? -1 : 1);
  return to >= 0 && to < count ? to : undefined;
};

// The one choice of the offer under a port: the fork family's own menu label.
export const sideLabel = (): string => menuEntries().find((e) => e.family === forkFamily())?.label ?? '';

type Pop =
  | { t: 'add'; key: string; port: PortName; at: Pt; opener: HTMLElement }
  | { t: 'connect'; key: string; port: PortName; at: Pt; opener: HTMLElement; items: Array<{ id: string; label: string }> }
  | { t: 'offer'; key: string; a: string; b: string; at: Pt; opener: HTMLElement };

// A short list of choices under a port (the targets of "Connect to...", the offer to run two steps side by side).
function Choices({ label, items, at, onPick, onClose }: { label: string; items: Array<{ id: string; label: string }>; at: Pt; onPick: (id: string) => void; onClose: (refocus: boolean) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { putInside(el.current!, at); el.current?.querySelector('button')?.focus(); }, []);
  const key = (e: KeyEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const b = [...el.current!.querySelectorAll('button')], i = b.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); onClose(true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length]?.focus(); }
  };
  return (
    <div ref={el} className="sx-menu" role="menu" aria-label={label} style={{ left: at.x, top: at.y }} onKeyDown={key} onPointerDown={(e) => e.stopPropagation()}>
      {items.map((it) => <button key={it.id} role="menuitem" onClick={() => { onClose(false); onPick(it.id); }}><span>{it.label}</span></button>)}
    </div>
  );
}
const ARROW: Record<string, Pt> = { ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 } };
const PAN = 40, DRAG_PX = 4;
const gridPx = (z: number) => { let s = 22 * z; while (s < 12) s *= 2; return s; }; // dots never closer than 12 px
const NATIVE = 'input, textarea, select, option, button, .sx-menu, .sx-zoom';
const NODE = '.blk[data-id], .cv-start';
// A selected wire is the key 'k:<from>/<index>'.
const parseLink = (k: string) => { const i = k.lastIndexOf('/'); return { from: k.slice(2, i), index: Number(k.slice(i + 1)) }; };
// What a node is called in the selection: a step by its key, a loose block by its own, Start by nothing.
const keyOf = (id: string): Key | undefined => (id === '' ? undefined : id.startsWith('l:') ? id : stepKey(id));
const idOf = (el: Element) => (el.matches('.cv-start') ? '' : (el as HTMLElement).dataset.id!);
const NONE: ReadonlyMap<string, Pt> = new Map();

// ponytail: nodes are placed by graphOf alone and measured from the model, not the page; a node taller than its box (the log under a running one) is only brought into view by `bring`.
export function Canvas({ w, lay, sel, primary, cam: saved, reveal, ran, onShowInChat, follow, followTick, went, following, onFollow, onUserCam, onEdit, onSel, onDelete, onCam, onUndo, onRedo, onNote, onEditInText }: {
  w: Workflow; lay: Layout; sel: Set<Key>; primary?: string; cam?: Cam;
  reveal?: { id: string; n: number }; ran?: (id: string) => boolean; onShowInChat?: (id: string) => void;
  follow?: string; followTick?: number; went?: Array<{ from: string; to: string }>; following?: boolean; onFollow?: (on: boolean) => void; onUserCam?: () => void;
  onEdit: (fn: (w: Workflow) => Workflow, o?: CanvasEdit) => boolean; onSel: (keys: Set<Key>, primary?: string) => void; onDelete: (keys: Key[], then?: (applied: boolean) => void) => void; onCam: (c: Cam) => void;
  onUndo: () => boolean; onRedo: () => boolean; onNote: (s: string) => void; onEditInText: (line: number) => void;
}) {
  const view = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<Cam>(saved ?? { x: 0, y: 0, zoom: 1 });
  const camRef = useRef(cam);
  const [panning, setPanning] = useState(false);
  const [menu, setMenu] = useState<{ t: MenuTarget; id: string; at: Pt; opener: HTMLElement }>();
  const [drag, setDrag] = useState<{ shape: string; at: ReadonlyMap<string, Pt> }>({ shape: '', at: NONE }); // where the user dragged nodes; it holds until the nodes or their own places change
  const [pop, setPop] = useState<Pop>();
  const [band, setBand] = useState<{ a: Pt; b: Pt }>();   // the rubber band of a port drag, in world coordinates
  const pressed = useRef<Pt>({ x: 0, y: 0 });             // where the last press landed: a port's drag starts there
  const gesture = useRef<() => void>(undefined);
  useEffect(() => () => gesture.current?.(), []);
  const edit = (fn: (m: Workflow) => Workflow, o?: CanvasEdit) => onEdit(fn, structural(o));
  const set = (c: Cam) => { camRef.current = c; setCam(c); };
  const folded = useRef<number | undefined>(undefined);   // the fold on the page, for the wheel's timer too
  /** Every way to move the camera saves it here, with the fold it was made for. */
  const save = () => { const { x, y, zoom } = camRef.current, cols = folded.current; onCam({ x, y, zoom, ...(cols ? { cols } : {}) }); };
  const commit = (c: Cam) => { set(c); save(); };
  const user = () => onUserCam?.();   // only where the user moves the camera; never in fit / zoom / commit (fit runs on mount)

  const [pane, setPane] = useState({ w: 0, h: 0 });   // the size the playbook is folded for
  const flat = useMemo(() => graphOf(w, lay.loose), [w, lay.loose]);
  const g = useMemo(() => wrapped(flat, pane), [flat, pane]);
  folded.current = g.folds?.cols;
  const shape = useMemo(() => g.nodes.map((n) => `${n.key}@${n.x},${n.y}`).join(' '), [g]);   // not the model object: the same text read again is a new one
  const moved = drag.shape === shape ? drag.at : NONE;
  const at = (n: GNode): Pt => ({ x: n.x + (moved.get(n.key)?.x ?? 0), y: n.y + (moved.get(n.key)?.y ?? 0) });
  const rects = new Map(g.nodes.map((n): [string, Rect] => [n.key, { ...at(n), w: NODE_W, h: NODE_H }]));
  const steps = useMemo(() => new Map<string, Step>([...flatSteps(w.steps).map((s): [string, Step] => [s.id, s]), ...(lay.loose ?? []).map((l): [string, Step] => [`l:${l.key}`, l.step])]), [w, lay.loose]);
  const tail = useMemo(() => new Set(splitAtEnd(w).tail.map((s) => s.id)), [w]);
  const order = useMemo(() => [...g.nodes].sort((a, b) => a.col - b.col || a.row - b.row).map((n) => n.key), [g]);

  const size = () => rect(view.current!);
  const zoom = (f: number) => { const r = size(); commit(zoomAt(camRef.current, { x: r.width / 2, y: r.height / 2 }, f)); };
  const measure = () => { const r = size(), h = r.height - 92; if (r.width > 0) setPane((p) => (p.w === r.width && p.h === h ? p : { w: r.width, h })); };   // a hidden canvas has no size: it keeps its fold
  const fit = () => {
    if (!view.current) return;
    measure();
    const b = boundsOf([...rects.values(), ...(g.folds ? [g.folds.frame] : [])]);
    if (!b) return;
    const r = size(), f = fitBounds(b, { w: r.width, h: r.height - 92 }, g.folds ? 8 : 24);
    commit({ ...f, y: f.y + 44 }); // 44 px clear at the top and 48 at the bottom (the zoom toolbar): no node ends under either
  };
  // The playbook is folded again when its pane changes size, but not while something is selected: the side panel a click opens must not move the node under the pointer.
  const held = useRef(false);
  held.current = sel.size > 0;
  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (!held.current && view.current) measure(); });
    ro.observe(view.current!);
    return () => ro.disconnect();
  }, []);
  // A new fold is a new picture, so a camera of another fold (a saved one too) says nothing about it: show all of it.
  const cols = g.folds?.cols, seen = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!pane.w) return;
    const was = seen.current;
    seen.current = cols ?? 0;
    if (was === undefined ? (saved ? saved.cols !== cols : cols !== undefined) : was !== seen.current) return fit();
    if (was !== undefined || saved) return;
    const b = boundsOf([...rects.values()]);
    if (!b) return;
    const r = size();
    commit(openCam(b, order.slice(0, 4).map((k) => rects.get(k)!), { w: r.width, h: r.height }));
  }, [pane, cols]);
  // A node is a tab stop of its own only for the arrow walk: the canvas is one tab stop.
  useLayoutEffect(() => {
    for (const el of view.current!.querySelectorAll<HTMLElement>(NODE)) if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  }, [g]);

  const elOf = (id: string) => view.current!.querySelector<HTMLElement>(id === '' ? '.cv-start' : `.blk[data-id="${CSS.escape(id)}"]`);
  // The model changes asynchronously (edit -> server print -> new w); focus goes where an operation said, once the new nodes are on the page.
  const refocus = useRef<string | undefined>(undefined);   // a node id, 'primary' or 'view'
  useEffect(() => {
    const k = refocus.current === 'primary' ? primary ?? 'view' : refocus.current;
    refocus.current = undefined;
    if (k !== undefined) (k === 'view' ? view.current : elOf(k) ?? view.current)?.focus({ preventScroll: true });
  }, [w, lay]);
  // Chat's "Blocks" link: the node comes into view (its log with it, when both fit) and takes the focus directly.
  const bring = (id: string) => {
    const el = elOf(id);
    if (!el) return undefined;
    const log = el.nextElementSibling?.matches('.sx-livelog') ? [el.nextElementSibling] : [];
    const vr = size(), own = rect(el), all = [el, ...log].map(rect);   // measured on the page, so read with `cam`, the camera it was drawn with: camRef can be a step ahead
    const l = Math.min(...all.map((r) => r.left)), t = Math.min(...all.map((r) => r.top)), r = Math.max(...all.map((r) => r.right)), bt = Math.max(...all.map((r) => r.bottom));
    const b = r - l <= vr.width - 88 && bt - t <= vr.height - 88 ? new DOMRect(l, t, r - l, bt - t) : own, o = toWorld(cam, { x: b.left - vr.left, y: b.top - vr.top });
    // 20 px clear at the sides (less than `fit` leaves, so a node it shows is not moved again), 44 above and below
    const over = 24 / cam.zoom, next = revealCam(camRef.current, { x: o.x, y: o.y - over, w: b.width / cam.zoom, h: b.height / cam.zoom + 2 * over }, { w: vr.width, h: vr.height }, 20);
    if (next) commit(next);
    return el;
  };
  const ready = pane.w > 0;   // before the pane is measured the nodes are not at their places yet, and a camera set then would pass for a saved one
  useEffect(() => { if (ready && reveal) bring(reveal.id)?.focus({ preventScroll: true }); }, [reveal?.n, ready]);
  const status = useContext(StatusCtx);
  const asking = status.live?.asking;   // its card hangs under the node: the view follows when it comes
  useEffect(() => { if (ready && follow !== undefined) bring(follow); }, [follow, followTick, asking, ready]);

  const focusAfter = (id: string | undefined) => (ok: boolean) => { if (ok && id !== undefined) refocus.current = id; };
  const capNote = (capped: string[]) => `Added max 3 to ${capped.length === 1 ? '1 link that now points' : `${capped.length} links that now point`} back: ${capped.join(', ')}.`;
  // Moving, parking or deleting the top-level end makes the free blocks behind it run; say so.
  const freeNote = (ids: string[]) => { const f = freedBy(w, ids); return f.length ? ` Without the end, the free block${f.length > 1 ? 's' : ''} ${f.map((i) => `\`${i}\``).join(', ')} now run${f.length > 1 ? '' : 's'}.` : ''; };
  // Every move is one edit; a link the move turned backward gets its max, and the note says which.
  const move = (id: string, to: Place) => {
    let capped: string[] = [];
    const free = freeNote([id]);
    edit((m) => { const d = moveStep(m, id, to); if (d === m) return m; const r = capBackward(d); capped = r.capped; return r.w; }, {
      then: (ok) => {
        focusAfter(id)(ok);
        const said = `${capped.length ? capNote(capped) : ''}${ok ? free : ''}`.trim();
        if (ok && said) onNote(said);
      },
    });
  };
  // delete: focus goes to the next node in reading order, else the previous one, else the viewport
  const remove = (keys: Key[]) => {
    const next = neighbour(readingOrder(w, lay.loose), new Set(keys));
    const free = freeNote(stepIds(new Set(keys)));
    onDelete(keys, (ok) => { focusAfter(next === undefined ? 'view' : next.startsWith('s:') ? next.slice(2) : next)(ok); if (ok && free) onNote(free.trim()); });
  };
  const one = (id?: string) => onSel(new Set(id === undefined ? [] : [stepKey(id)]), id);
  const walk = (cur: string, by: number) => order[order.indexOf(cur) + by];

  // Ports. Each gesture ends in one pure edit of canvasEdit.ts; a refusal changes nothing and its words go to the note.
  const add = (at: { key: string; port: PortName }, family: string) => {
    const r = addAfter(w, at, family);
    if ('refused' in r) return onNote(r.refused);
    edit(() => r.w, { then: (ok) => { if (ok) { onSel(new Set([stepKey(r.id)]), r.id); refocus.current = r.id; } } });
  };
  const connect = (from: { key: string; port: PortName }, to: string, opener: HTMLElement) => {
    const r = wireTo(w, from, to);
    if ('refused' in r) {
      onNote(r.refused);
      // the offer names the step the port already goes on to
      const a = r.offer && steps.get(from.key)?.links.find((l) => l.kind === 'next')?.to, vr = size(), b = rect(opener);
      if (a) setPop({ t: 'offer', key: from.key, a, b: to, at: { x: b.left - vr.left, y: b.bottom - vr.top }, opener });
      return;
    }
    if (r.w !== w) edit(() => r.w, { then: focusAfter(from.key) });
  };
  const side = (p: { key: string; a: string; b: string }) => {
    const r = together(w, p.key, p.a, p.b);
    if ('refused' in r) return onNote(r.refused);
    edit(() => r.w, { then: focusAfter(p.key) });
  };
  const rubber = (n: GNode, port: PortName, opener: HTMLElement) => {
    const f = rects.get(n.key), vr = size();
    if (!f) return;
    // `last` and `pressed` stay in window pixels, for elementFromPoint
    const a = anchor(f, port), pt = (c: Pt) => { const p = pointer({ clientX: c.x, clientY: c.y }); return toWorld(camRef.current, { x: p.x - vr.left, y: p.y - vr.top }); };
    let last = pressed.current, went = false;
    setBand({ a, b: pt(last) });
    track((m) => { last = { x: m.clientX, y: m.clientY }; went = went || Math.hypot(last.x - pressed.current.x, last.y - pressed.current.y) >= DRAG_PX; setBand({ a, b: pt(last) }); },
      () => {
        const id = went ? document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>(NODE) : null;
        if (id && idOf(id) !== '') connect({ key: n.key, port }, idOf(id), opener);
      },
      () => setBand(undefined));
  };
  const onPort = (n: GNode) => (port: PortName, how: 'plus' | 'drag' | 'key') => {
    if (port === 'in') return;
    const from = { key: n.key, port }, vr = size();
    const el = elOf(n.key)?.querySelector<HTMLElement>(`.${how === 'plus' ? 'cv-plus' : 'cv-port'}[data-port="${port}"]`) ?? view.current!;
    if (how === 'drag') return rubber(n, port, el);
    const b = rect(el), at = { x: b.left - vr.left, y: b.bottom - vr.top };
    if (how === 'plus') return setPop({ t: 'add', ...from, at, opener: el });
    const items = connectTargets(w, from);
    if (items.length) setPop({ t: 'connect', ...from, at, opener: el, items });
    else onNote('Nothing can be connected from here.');
  };
  const closePop = (back: boolean) => { const o = pop?.opener; setPop(undefined); if (back) (o?.isConnected ? o : view.current)?.focus({ preventScroll: true }); };

  // One place decides what a point or an element is: the context menu and the Shift+F10 key both come here.
  const openMenu = (t: MenuTarget, id: string, p: Pt, opener: HTMLElement) => {
    if (t === 'block' && !sel.has(stepKey(id))) one(id);
    if (t === 'loose' && !sel.has(id)) onSel(new Set([id]));
    if (t === 'link') onSel(new Set([id]));
    setMenu({ t, id, at: p, opener });
  };
  const menuCtx = (m: { id: string }): MenuCtx => ({ count: 1, topLevel: placeOf(w, m.id)?.parent === undefined, free: tail.has(m.id), isEnd: false, clip: false, ran: !!ran?.(m.id) });
  const openOn = (t: Element | null, p: Pt) => {
    const ln = t?.closest<HTMLElement>('[data-link]'), nd = t?.closest<HTMLElement>(NODE);
    if (ln) openMenu('link', `k:${ln.dataset.link}`, p, ln);
    else if (nd && idOf(nd).startsWith('l:')) openMenu('loose', idOf(nd), p, nd);
    else if (nd && idOf(nd) !== '') openMenu('block', idOf(nd), p, nd);
    else openMenu('surface', '', p, view.current!);
  };
  const contextmenu = (e: MouseEv<HTMLDivElement>) => {
    const t = e.target as Element;
    if (t.closest('.sx-menu')) return e.preventDefault(); // the ContextMenu key's event can land on the menu's new focus
    if (t.closest('input, textarea, select, .sx-zoom')) return; // the browser's own menu
    e.preventDefault();
    const r = size(), p = pointer(e);
    openOn(t, { x: p.x - r.left, y: p.y - r.top });
  };

  const act: Partial<Record<ActName, (id: string, ev?: { key: string; cur: string; on: On }) => void>> = {
    delete: (id, ev) => {
      const gone = deleteKeys(id, sel, ev?.on ?? 'block');
      if (gone.length) remove(gone);
    },
    addCheck: (id) => {
      if (id === '' || id.startsWith('l:')) return;
      const r = addCheckAfter(w, id);
      if ('refused' in r) return onNote(r.refused);
      edit(() => r.w, { then: (ok) => { if (ok) { onSel(new Set([stepKey(r.id)]), r.id); refocus.current = r.id; } } });
    },
    focusPrev: (_, ev) => { const k = ev && walk(ev.cur, -1); if (k !== undefined) elOf(k)?.focus({ preventScroll: true }); },
    focusNext: (_, ev) => { const k = ev && walk(ev.cur, 1); if (k !== undefined) elOf(k)?.focus({ preventScroll: true }); },
    pan: (_, ev) => {
      const d = ev && ARROW[ev.key], c = camRef.current;
      if (d) { user(); commit({ ...c, x: c.x - d.x * PAN, y: c.y - d.y * PAN }); }
    },
    select: (id) => {
      if (id.startsWith('k:')) return onSel(new Set([id]));   // a wire, as a click on it
      const k = keyOf(id);
      if (k) onSel(new Set([k]), id.startsWith('l:') ? undefined : id);
    },
    moveUp: (id) => { const to = stepPlace(w, id, -1, tail); if (to) move(id, to); },
    moveDown: (id) => { const to = stepPlace(w, id, 1, tail); if (to) move(id, to); },
    undo: () => { if (onUndo()) refocus.current = 'primary'; },
    redo: () => { if (onRedo()) refocus.current = 'primary'; },
    escape: () => {
      onSel(new Set());
      const a = document.activeElement, n = a?.closest<HTMLElement>(NODE);
      if (n && n !== a) n.focus({ preventScroll: true });   // from a port back to its node
    },
    zoomIn: () => { user(); zoom(ZOOM.step); },
    zoomOut: () => { user(); zoom(1 / ZOOM.step); },
    zoomReset: () => { user(); zoom(1 / camRef.current.zoom); },
    fit: () => { user(); fit(); },
    duplicate: (id) => {
      if (id === '' || id.startsWith('l:')) return;
      let made: string[] = [];
      edit((m) => { const r = duplicateSteps(m, [id]); made = r.ids; return r.w; }, { then: (ok) => { if (ok && made[0] !== undefined) { onSel(new Set(made.map(stepKey)), made.at(-1)); refocus.current = made[0]; } } });
    },
    deleteLink: (id) => {
      const keys = id.startsWith('k:') ? [id] : [...sel].filter((k) => k.startsWith('k:'));
      if (keys.length) edit((m) => removeLinks(m, keys.map(parseLink)), { then: (ok) => { if (ok) { one(); view.current?.focus({ preventScroll: true }); } } });
    },
    menu: (id) => {
      const vr = size();
      const el =id.startsWith('k:') ? view.current!.querySelector<HTMLElement>(`[data-link="${CSS.escape(id.slice(2))}"]`) : elOf(id);
      const b = el && rect(el);
      openOn(el ?? null, b ? { x: b.left - vr.left, y: b.top - vr.top } : { x: vr.width / 2, y: vr.height / 2 });
    },
    // the node leaves the file and becomes a loose block where it stood
    park: (id) => {
      const r = park(w, [id]), n = g.nodes.find((x) => x.key === id);
      if (r.w === w || !n) return;
      const free = freeNote([id]);
      let keys: string[] = [];
      edit(() => r.w, {
        lay: (l) => { const a = addLoose(l, r.steps, r.steps.map(() => at(n))); keys = a.keys; return a.lay; },
        then: (ok) => {
          if (!ok) return;
          onSel(new Set(keys.map((k) => `l:${k}`)));
          refocus.current = `l:${keys[0]}`;
          const lost = r.lost.length;
          onNote(`Parked ${r.steps.map((s) => `\`${s.id}\``).join(', ')}.${lost ? ` Removed ${lost} link${lost > 1 ? 's' : ''}: ${r.lost.join(', ')}.` : ''}${free} Ctrl+Z puts it back.`);
        },
      });
    },
    showInChat: (id) => onShowInChat?.(id),
    editInText: (id) => {
      const l = id.startsWith('k:') ? parseLink(id) : undefined, s = steps.get(l?.from ?? id);
      onEditInText((l && s?.links[l.index]?.pos?.line) || s?.pos?.line || 1);
    },
  };
  const keydown = (e: KeyEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (isTyping(t.tagName)) return;
    const own = e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey ? t.closest<HTMLElement>(NODE) : null;
    if (own) {   // Tab walks the node and its ports and + buttons; the canvas stays one tab stop
      const stops = [own, ...own.querySelectorAll<HTMLElement>('.cv-port, .cv-plus')], to = stopAfter(stops.length, stops.indexOf(t), e.shiftKey);
      if (to !== undefined && stops.includes(t)) { e.preventDefault(); stops[to]!.focus({ preventScroll: true }); }
      return;
    }
    const nd = t.matches(NODE), link = t.closest<HTMLElement>('[data-link]');
    const cur = nd ? idOf(t) : '';
    const on: On = nd ? 'block' : link ? 'link' : t === view.current ? 'view' : 'any';
    const a = keyAct({ key: e.key, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey }, on);
    if (!a) return;
    e.preventDefault(); // also swallows Alt+Left / Alt+Right, the browser's Back / Forward, on a node
    act[a]?.(nd ? cur : link ? `k:${link.dataset.link}` : '', { key: e.key, cur, on });
  };

  useEffect(() => {
    const v = view.current!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('input, textarea, select, .sx-menu, .sx-livelog')) return;
      e.preventDefault();
      user();
      const r = rect(v), p = pointer(e);
      const f =e.ctrlKey ? Math.exp(-e.deltaY / 100) : e.deltaY < 0 ? ZOOM.wheel : 1 / ZOOM.wheel;
      set(zoomAt(camRef.current, { x: p.x - r.left, y: p.y - r.top }, f));
      clearTimeout(timer);
      timer = setTimeout(save, 250);
    };
    v.addEventListener('wheel', wheel, { passive: false });
    return () => { v.removeEventListener('wheel', wheel); clearTimeout(timer); };
  }, []);

  // One window-level gesture at a time; a second press or an unmount drops the first.
  const track = (move: (m: globalThis.PointerEvent) => void, up: () => void, onStop: () => void) => {
    gesture.current?.();
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', stop);
      gesture.current = undefined;
      onStop();
    };
    const end = () => { stop(); up(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', stop);
    gesture.current = stop;
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const t = e.target as Element;
    if (!t.closest('.sx-zoom')) user();   // any press in the view: a drag must never be panned under the pointer
    if (t.closest(NATIVE)) return;
    const from = pointer(e);
    const ln = t.closest<HTMLElement>('[data-link]');
    if (e.button === 0 && ln) return onSel(new Set([`k:${ln.dataset.link}`]));
    const nd = e.button === 0 ? t.closest<HTMLElement>(NODE) : null;
    let go: (m: globalThis.PointerEvent) => void, up = () => {};
    if (nd) {
      // a node follows the pointer; its place holds until the layout changes
      const id = idOf(nd), k = keyOf(id), n = g.nodes.find((x) => x.key === id)!, base = new Map(moved), z = camRef.current.zoom;
      if (k && !sel.has(k)) onSel(new Set([k]), id.startsWith('l:') ? undefined : id);
      go = (m) => {
        const p = pointer(m), dx = p.x - from.x, dy = p.y - from.y;
        if (Math.hypot(dx, dy) >= DRAG_PX) setDrag({ shape, at: new Map(base).set(n.key, { x: (moved.get(n.key)?.x ?? 0) + dx / z, y: (moved.get(n.key)?.y ?? 0) + dy / z }) });
      };
      return track(go, up, () => {});
    }
    if (e.button === 1) e.preventDefault();
    const start = camRef.current;
    let panned = false;
    setPanning(true);
    go = (m) => {
      const p = pointer(m), dx = p.x - from.x, dy = p.y - from.y;
      if (Math.hypot(dx, dy) >= DRAG_PX) panned = true;
      if (panned) set({ ...start, x: start.x + dx, y: start.y + dy });
    };
    up = () => {
      if (panned) save();
      else if (e.button === 0) onSel(new Set());
    };
    track(go, up, () => setPanning(false));
  };

  const pairs = new Set((went ?? []).map((p) => `${p.from}>${p.to}`));
  const taken = new Set(g.wires.filter((x) => pairs.has(`${x.from}>${x.to}`)).map((x) => x.key));
  const flows = (x: GWire) => taken.has(x.key) && !!status.live?.current.includes(x.to);   // a taken wire carries flow while the run is on its target
  const lit = new Set(g.nodes.filter((n) => { const k = keyOf(n.key); return k !== undefined && sel.has(k); }).map((n) => n.key));
  const sw =[...sel].find((k) => k.startsWith('k:'))?.slice(2);

  return (
    <div ref={view} className={cx('sx-view', panning && 'sx-panning')} role="region" aria-label="Workspace" aria-describedby="sx-help" tabIndex={0}
      style={{ backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${gridPx(cam.zoom)}px ${gridPx(cam.zoom)}px` }}
      onKeyDown={keydown} onContextMenu={contextmenu} onPointerDownCapture={(e) => { pressed.current = { x: e.clientX, y: e.clientY }; }} onPointerDown={down} onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}>
      <div className="sx-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})` }}>
        <Wires graph={g} rects={rects} lit={lit} {...(sw !== undefined && { selected: sw })} went={taken} flows={flows} {...(band && { band })} />
        {g.nodes.map((n) => {
          const p = at(n), k = keyOf(n.key), s = steps.get(n.key);
          // NodeFace positions itself (div.cv-node, position: absolute): a wrapper that also offsets it put every node at twice its place
          return <NodeFace key={n.key} n={{ ...n, x: p.x, y: p.y }} sel={!!k && sel.has(k)} {...(s && { step: s })} onPort={onPort(n)} />;
        })}
      </div>
      <p id="sx-help" className="sx-sr">Up and Down move between nodes. Alt with Up and Down moves a node. Arrows pan the view. Delete removes, Shift+F10 opens the menu.</p>
      <div className="sx-zoom" role="group" aria-label="Zoom">
        <button aria-label="Zoom out" onClick={() => act.zoomOut!('')}><Icon name="minus" /></button>
        <button className="pct" aria-label="Reset zoom" onClick={() => act.zoomReset!('')}><output aria-live="polite">{Math.round(cam.zoom * 100)}%</output></button>
        <button aria-label="Zoom in" onClick={() => act.zoomIn!('')}><Icon name="plus" /></button>
        <button aria-label="Fit view" onClick={() => act.fit!('')}><Icon name="fit" /></button>
        {onFollow && <button className="follow" aria-pressed={!!following} aria-label="Follow" title="Keep the running node in view" onClick={() => onFollow(!following)}><Icon name="follow" /></button>}
      </div>
      {pop?.t === 'add' && <AddMenu at={pop.at} onPick={(family) => { closePop(false); add(pop, family); }} onClose={() => closePop(true)} />}
      {pop?.t === 'connect' && <Choices label="Connect to" items={pop.items} at={pop.at} onPick={(id) => connect(pop, id, pop.opener)} onClose={closePop} />}
      {pop?.t === 'offer' && <Choices label="Run side by side" items={[{ id: 'together', label: sideLabel() }]} at={pop.at} onPick={() => side(pop)} onClose={closePop} />}
      {menu && <ContextMenu items={itemsFor(menu.t, menuCtx(menu)).map((it): MenuItem => it === '-' ? it : { label: it.label, go: () => act[it.act]?.(menu.t === 'surface' ? '' : menu.id), ...(it.hint ? { hint: it.hint } : {}) })} at={menu.at}
        onClose={(back) => { setMenu(undefined); if (back) (menu.opener.isConnected ? menu.opener : view.current)?.focus({ preventScroll: true }); }} />}
    </div>
  );
}
