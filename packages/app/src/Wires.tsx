import { NODE_H, NODE_W, type GWire, type Graph, type PortName } from './graph.js';
import { cx } from './generic.js';
import type { Pt, Rect } from './surface.js';

// Colours are token names, so a wire follows the theme.
const TOKEN: Record<string, string> = { next: '--t3', yes: '--run', no: '--need', back: '--need', fail: '--bad', against: '--mem', join: '--t3', exit: '--run', disc: '--brand' };
const colour = (x: GWire) => TOKEN[x.kind] ?? '--t3';
const paint = (c: string) => `var(${c})`;
const head = (c: string) => `cv-ah${c.slice(1)}`;
const GAP = 24, UNDER = 28, LANE = 12;

/** Where a port sits on its node's box (world coordinates): in on the left, out and yes and no on the right, fail underneath. */
export function anchor(r: Rect, port: PortName): Pt {
  if (port === 'in') return { x: r.x, y: r.y + r.h / 2 };
  if (port === 'fail') return { x: r.x + r.w / 2, y: r.y + r.h };
  return { x: r.x + r.w, y: r.y + r.h * (port === 'yes' ? 0.36 : port === 'no' ? 0.64 : 0.5) };
}
export const boxOf = (p: Pt): Rect => ({ x: p.x, y: p.y, w: NODE_W, h: NODE_H });

// A wire that goes on to the right is a curve; one that goes back (or round itself) runs under the nodes, one lane lower for each such wire.
export function wirePath(a: Pt, b: Pt, lane: number, bottom: number): { d: string; mid: Pt } {
  if (b.x - a.x > GAP * 2) {
    const c = Math.max(20, (b.x - a.x) / 2);
    return { d: `M ${a.x} ${a.y} C ${a.x + c} ${a.y} ${b.x - c} ${b.y} ${b.x} ${b.y}`, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }
  const y = bottom + UNDER + LANE * lane;
  return { d: `M ${a.x} ${a.y} H ${a.x + GAP} V ${y} H ${b.x - GAP} V ${b.y} H ${b.x}`, mid: { x: (a.x + b.x) / 2, y } };
}

const words = (x: GWire) => [x.label, x.max !== undefined && `max ${x.max}`].filter(Boolean).join(' · ');

// `rects`, `disc` and `band` are in world coordinates. `disc` is where the model disc on Start is; the disc wires leave from it, since Start has no port for them.
export function Wires({ graph, rects, disc, selected, went, flows, band }: {
  graph: Graph; rects: Map<string, Rect>; disc?: Pt; selected?: string; went?: ReadonlySet<string>; flows?: (x: GWire) => boolean; band?: { a: Pt; b: Pt };
}) {
  const drawn = graph.wires.flatMap((x) => {
    const f = rects.get(x.from), t = rects.get(x.to);
    if (!f || !t) return [];
    const a = x.kind === 'disc' ? disc ?? anchor(f, 'out') : anchor(f, x.port), b = anchor(t, 'in');
    return [{ x, a, b, back: x.kind !== 'disc' && b.x - a.x <= GAP * 2, bottom: Math.max(f.y + f.h, t.y + t.h) }];
  });
  let lane = 0;
  const lines = drawn.map((d) => ({ ...d, ...wirePath(d.a, d.b, d.back ? lane++ : 0, d.bottom) }));
  const colours = [...new Set(lines.map((l) => colour(l.x)))];
  return (
    <svg className="sx-links" width="1" height="1">
      <defs>
        {colours.map((c) => (
          <marker key={c} id={head(c)} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" style={{ fill: paint(c) }} /></marker>
        ))}
      </defs>
      <g>
        {lines.map(({ x, d }) => {
          const c = colour(x), taken = went?.has(x.key), cls = cx('cv-wire', taken && 'sx-went', flows?.(x) && 'sx-flow');
          const path = <path className={cls} data-wire={x.key} data-wk={x.kind} d={d} fill="none" style={{ stroke: paint(c) }} strokeWidth={1.5} strokeDasharray={x.kind === 'against' ? '2 4' : undefined} markerEnd={`url(#${head(c)})`} />;
          if (!x.link) return <g key={x.key}>{path}</g>;
          const key = `${x.from}/${x.link.index}`;
          return (
            <g key={x.key} className={cx(selected === key && 'sx-lsel') || undefined} data-link={key} data-lk={x.link.kind} role="button" tabIndex={0} aria-label={`${x.link.kind} link from ${x.from} to ${x.to}${taken ? ', taken by the run' : ''}`}>
              {path}
              <path className="sx-hit" d={d} fill="none" stroke="transparent" strokeWidth={10} />
            </g>
          );
        })}
      </g>
      <g className="sx-labels">
        {lines.map(({ x, mid }) => {
          const t = words(x);
          return t ? <text key={x.key} x={mid.x} y={mid.y - 6} textAnchor="middle" style={{ fill: paint(colour(x)) }}>{t}</text> : null;
        })}
      </g>
      {band && <path className="sx-band" d={`M ${band.a.x} ${band.a.y} L ${band.b.x} ${band.b.y}`} />}
    </svg>
  );
}
