import { useContext } from 'react';
import { StatusCtx } from './StepChips.js';
import { arrowPath, labelAt, labelW, placeLabels, type LinkArrow } from './arrows.js';
import { cx } from './generic.js';
import type { Pt, Rect } from './surface.js';

// Colours are token names, so a wire follows the theme.
const WIRES: Record<string, string> = { next: '--t3', 'on-fail': '--bad', against: '--mem' };
const OTHER = '--t3', BAD = '--bad', WARN = '--need';
const colour = (a: LinkArrow) => (a.mark === 'error' ? BAD : a.mark === 'warning' ? WARN : WIRES[a.kind] ?? OTHER);
const text = (a: LinkArrow) => (a.kind === 'on-fail' ? 'on fail' : a.kind);
const head = (c: string) => `sx-ah${c.slice(2)}`;
const paint = (c: string) => `var(${c})`;
// two ends on one row (both in one fold, or a child linked to its own folded parent): nothing to draw
const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
// where the wire starts and ends, as arrowPath routes it: a curve meets the target's left edge, a bracket its right
const ends = (f: Rect, t: Rect): [Pt, Pt] => { const x1 = f.x + f.w; return [{ x: x1, y: f.y + f.h / 2 }, { x: t.x - x1 > 40 ? t.x : t.x + t.w, y: t.y + t.h / 2 }]; };

// `rects` and `band` are in world coordinates. `then` is the fall-through from a free block to the one under it.
export function LinkLayer({ arrows: all, then: allThen, rects, lanes, selected, band, went }: { arrows: LinkArrow[]; then: Array<{ from: string; to: string }>; rects: Map<string, Rect>; lanes: Map<string, number>; selected?: string; band?: { a: Pt; b: Pt }; went?: Set<string> }) {
  const { live } = useContext(StatusCtx);
  const flows = (key: string, to: string) => went?.has(key) && live?.current.includes(to); // a taken wire carries flow while the run is on its target
  const apart = (a: { from: string; to: string }) => { const f = rects.get(a.from), t = rects.get(a.to); return !f || !t || !same(f, t); };
  const arrows = all.filter(apart), then = allThen.filter(apart);
  const colours = [...new Set(arrows.map(colour))];
  const spots = placeLabels(arrows.flatMap((a) => {
    const f = rects.get(a.from), t = rects.get(a.to);
    return f && t && a.kind !== 'next' ? [{ key: `${a.from}/${a.index}`, at: labelAt(f, t, lanes.get(`${a.from}/${a.index}`) ?? 0), text: text(a) }] : [];
  }));
  return (
    <svg className="sx-links" width="1" height="1">
      <defs>
        <marker id="sx-ah-then" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" className="sx-then-head" /></marker>
        {colours.map((c) => (
          <marker key={c} id={head(c)} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" style={{ fill: paint(c) }} /></marker>
        ))}
      </defs>
      <g>
        {then.map((t) => {
          const f = rects.get(t.from), r = rects.get(t.to);
          const key = `${t.from}>${t.to}`;
          return f && r && <path key={key} className={cx('sx-then', went?.has(key) && 'sx-went', flows(key, t.to) && 'sx-flow')} d={arrowPath(f, r, 0)} markerEnd="url(#sx-ah-then)" />;
        })}
        {arrows.map((a) => {
          const f = rects.get(a.from), t = rects.get(a.to), key = `${a.from}/${a.index}`;
          if (!f || !t) return null;
          const d = arrowPath(f, t, lanes.get(key) ?? 0), c = colour(a);
          return (
            <g key={key} className={cx(selected === key && 'sx-lsel', went?.has(key) && 'sx-went', flows(key, a.to) && 'sx-flow')} data-link={key} data-lk={a.kind} role="button" tabIndex={0} aria-label={`${a.kind} link from ${a.from} to ${a.to}${went?.has(key) ? ', taken by the run' : ''}`}>
              <path d={d} fill="none" style={{ stroke: paint(c) }} strokeWidth={1.5} strokeDasharray={a.mark === 'warning' ? '5 4' : WIRES[a.kind] ? undefined : '2 4'} markerEnd={`url(#${head(c)})`} />
              <path className="sx-hit" d={d} fill="none" stroke="transparent" strokeWidth={10} />
              {ends(f, t).map((e, i) => <circle key={i} className="sx-end" cx={e.x} cy={e.y} r={3.5} style={{ stroke: paint(c) }} />)}
            </g>
          );
        })}
      </g>
      <g className="sx-labels">
        {arrows.map((a) => {
          const key = `${a.from}/${a.index}`, p = spots.get(key);
          return p && (
            <g key={key}>
              <rect className="sx-lback" x={p.x - 5} y={p.y - 11} width={labelW(text(a)) + 6} height={15} rx={7.5} style={{ stroke: paint(colour(a)) }} />
              <text {...p} style={{ fill: paint(colour(a)) }}>{text(a)}</text>
            </g>
          );
        })}
      </g>
      {band && <path className="sx-band" d={`M ${band.a.x} ${band.a.y} L ${band.b.x} ${band.b.y}`} />}
    </svg>
  );
}
