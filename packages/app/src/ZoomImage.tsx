import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { at, rect } from './zoom.js';

const MAX = 8;
export const clampZoom = (z: number): number => Math.min(MAX, Math.max(1, z));
/** The scroll offset that keeps the point `at` (in the window, from its edge) over the same spot of a picture that grew `k` times. */
export const keepPoint = (scroll: number, at: number, k: number): number => Math.max(0, (scroll + at) * k - at);

/** A picture that fits its window: the wheel, the buttons or a click zoom it (to the point under the pointer), a drag moves it. */
export function ZoomImage({ src, alt }: { src: string; alt: string }) {
  const win = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const was = useRef(1);
  const point = useRef<{ x: number; y: number }>(undefined);   // where the last zoom was asked, as a fraction of the window; none = its middle
  const drag = useRef<{ x: number; y: number; moved: boolean }>(undefined);

  const aim = (e: { clientX: number; clientY: number }) => {
    const r = rect(win.current!), p = at(e);
    point.current = { x: (p.x - r.left) / r.width, y: (p.y - r.top) / r.height };
  };
  useLayoutEffect(() => {
    const w = win.current!;
    const k = zoom / was.current;
    was.current = zoom;
    if (k === 1) return;
    const p = point.current ?? { x: 0.5, y: 0.5 };
    w.scrollTo(keepPoint(w.scrollLeft, p.x * w.clientWidth, k), keepPoint(w.scrollTop, p.y * w.clientHeight, k));
  }, [zoom]);
  // not React's onWheel: that one is passive and cannot stop the scroll
  useEffect(() => {
    const w = win.current!;
    const on = (e: WheelEvent) => { e.preventDefault(); aim(e); setZoom((z) => clampZoom(z * Math.exp(-e.deltaY / 400))); };
    w.addEventListener('wheel', on, { passive: false });
    return () => w.removeEventListener('wheel', on);
  }, []);

  const step = (k: number) => { point.current = undefined; setZoom((z) => clampZoom(z * k)); };
  return (
    <div className="mzoom">
      <div ref={win} className={`mzoom-win${zoom > 1 ? ' in' : ''}`}
        onPointerDown={(e) => { if (e.button !== 0 || e.pointerType === 'touch') return; drag.current = { ...at(e), moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          const d = drag.current, p = at(e);
          if (!d || (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4)) return;
          e.currentTarget.scrollBy(d.x - p.x, d.y - p.y);
          drag.current = { ...p, moved: true };
        }}
        onPointerCancel={() => { drag.current = undefined; }}
        onClick={(e) => { const moved = drag.current?.moved; drag.current = undefined; if (moved) return; aim(e); setZoom((z) => (z > 1 ? 1 : 2.5)); }}>
        <img src={src} alt={alt} draggable={false} style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }} />
      </div>
      <div className="mzoom-bar">
        <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => step(1 / 1.5)}>-</button>
        <button aria-label="Fit to the window" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button aria-label="Zoom in" disabled={zoom >= MAX} onClick={() => step(1.5)}>+</button>
      </div>
    </div>
  );
}
