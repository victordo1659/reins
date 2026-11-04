import { NODE_H, NODE_W, type GWire, type Graph, type PortName } from './graph.js';
import { cx } from './generic.js';
import type { Pt, Rect } from './surface.js';

// Colours are token names, so a wire follows the theme.
const TOKEN: Record<string, string> = { next: '--t3', yes: '--run', no: '--need', back: '--need', fail: '--bad', against: '--mem', join: '--t3', exit: '--run', disc: '--t3' };
const colour = (x: GWire) => TOKEN[x.kind] ?? '--t3';
const paint = (c: string) => `var(${c})`;
const head = (c: string) => `cv-ah${c.slice(1)}`;
const GAP = 24, UNDER = 40, LANE = 14;

/** Where a port sits on its node's box (world coordinates): in on the left, out and yes and no on the right, fail underneath. */
export function anchor(r: Rect, port: PortName): Pt {
  if (port === 'in') return { x: r.x, y: r.y + r.h / 2 };
  if (port === 'fail') return { x: r.x + r.w / 2, y: r.y + r.h };
  return { x: r.x + r.w, y: r.y + r.h * (port === 'yes' ? 0.36 : port === 'no' ? 0.64 : 0.5) };
}
export const boxOf = (p: Pt): Rect => ({ x: p.x, y: p.y, w: NODE_W, h: NODE_H });

/** Where the model disc's top diamond sits, from Start's corner (the .cv-disc rule in canvas.css has the same place). */
export const DISC: Pt = { x: 126, y: 141 };

type Seg = [Pt, Pt, Pt, Pt];
const at = ([p, c, e, q]: Seg, t: number): Pt => {
  const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: k[0]! * p.x + k[1]! * c.x + k[2]! * e.x + k[3]! * q.x, y: k[0]! * p.y + k[1]! * c.y + k[2]! * e.y + k[3]! * q.y };
};
const draw = ([p, c, e, q]: Seg) => `M ${p.x} ${p.y} C ${c.x} ${c.y} ${e.x} ${e.y} ${q.x} ${q.y}`;
const across = (s: Seg, boxes: Rect[]) => Array.from({ length: 23 }, (_, i) => at(s, (i + 1) / 24)).some((p) => boxes.some((r) => p.x > r.x - 6 && p.x < r.x + r.w + 6 && p.y > r.y - 6 && p.y < r.y + r.h + 6));

// A wire that goes on to the right is a short curve port to port, unless it would cross a box: then it runs under, like a wire that goes back (or round its own node).
// `floor` is how low the under-run goes (its lowest point); `low` says whether this wire took it, so the next one takes a lane lower.
export function wirePath(a: Pt, b: Pt, floor: number, boxes: Rect[] = []): { d: string; mid: Pt; low: boolean } {
  if (b.x - a.x > GAP * 2) {
    const c = Math.max(70, (b.x - a.x) / 2), s: Seg = [a, { x: a.x + c, y: a.y }, { x: b.x - c, y: b.y }, b];
    if (!across(s, boxes)) return { d: draw(s), mid: at(s, 0.5), low: false };
  }
  const y = (floor - (a.y + b.y) / 8) / 0.75;   // the curve's lowest point is (a.y + b.y) / 8 + 0.75 y
  return { d: draw([a, { x: a.x + 70, y }, { x: b.x - 70, y }, b]), mid: { x: (a.x + b.x) / 2, y: floor + 18 }, low: true };
}
// The model wire: up out of the disc, into the bottom of the step.
const modelPath = (a: Pt, b: Pt) => draw([a, { x: a.x, y: a.y - 60 }, { x: b.x, y: b.y + 70 }, b]);

const words = (x: GWire) => [x.label, x.max !== undefined && `max ${x.max}`].filter(Boolean).join(' · ');

// `rects` and `band` are in world coordinates. The model wires leave from the disc under Start (Start has no port for them) and end under a step; they are faint until Start or their step is `lit`.
export function Wires({ graph, rects, selected, lit, went, flows, band }: {
  graph: Graph; rects: Map<string, Rect>; selected?: string; lit?: ReadonlySet<string>; went?: ReadonlySet<string>; flows?: (x: GWire) => boolean; band?: { a: Pt; b: Pt };
}) {
  const all = [...rects.values()];
  let lane = 0;   // one lane lower for each wire that runs under
  const lines = graph.wires.flatMap((x) => {
    const f = rects.get(x.from), t = rects.get(x.to);
    if (!f || !t) return [];
    if (x.kind === 'disc') return [{ x, d: modelPath({ x: f.x + DISC.x, y: f.y + DISC.y }, { x: t.x + t.w / 2, y: t.y + t.h + 7 }), mid: { x: 0, y: 0 } }];
    const a = anchor(f, x.port), b = anchor(t, 'in'), x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
    const floor = Math.max(...all.filter((r) => r.x < x1 && r.x + r.w > x0).map((r) => r.y + r.h), f.y + f.h, t.y + t.h) + UNDER;
    const p = wirePath(a, b, floor + LANE * lane, all.filter((r) => r !== f && r !== t));
    if (p.low) lane++;
    return [{ x, d: p.d, mid: p.mid }];
  });
  const colours = [...new Set(lines.filter((l) => l.x.kind !== 'disc').map((l) => colour(l.x)))];
  return (
    <svg className="sx-links" width="1" height="1">
      <defs>
        {colours.map((c) => (
          <marker key={c} id={head(c)} viewBox="0 0 10 10" refX="16" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L10 5L0 10z" style={{ fill: paint(c) }} /></marker>
        ))}
      </defs>
      <g>
        {lines.map(({ x, d }) => {
          const c = colour(x), model = x.kind === 'disc', taken = went?.has(x.key), cls = cx('cv-wire', taken && 'sx-went', flows?.(x) && 'sx-flow', model && (lit?.has(x.to) || lit?.has('')) && 'sx-on');
          const path = <path className={cls} data-wire={x.key} data-wk={x.kind} d={d} fill="none" style={{ stroke: paint(c) }} strokeWidth={1.5} strokeDasharray={x.kind === 'against' ? '2 4' : model ? '5 5' : undefined} markerEnd={model ? undefined : `url(#${head(c)})`} />;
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
