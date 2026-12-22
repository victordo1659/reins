import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { SIZE, setSize, type SizeName } from './panels.js';
import { at as pointer } from './zoom.js';
import './grip.css';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * A bar you drag or step with the arrow keys to change one number (a width, or a split's place).
 * `sign` says which way the number grows: 1 when moving right or down grows it, -1 when it shrinks.
 * `scale` turns pixels into the number's own unit.
 */
export function Grip({ label, dir, value, min, max, step, sign, scale, reset, text, onChange, onDone, className, style }: {
  label: string; dir: 'x' | 'y'; value: number; min: number; max: number; step: number; sign: 1 | -1; scale: number; reset: number;
  text: (v: number) => string; onChange: (v: number) => void; onDone?: () => void; className?: string; style?: React.CSSProperties;
}) {
  const from = useRef<{ at: number; v: number } | null>(null);
  const at = (e: PointerEvent) => pointer(e)[dir];
  const go = (v: number) => { onChange(clamp(v, min, max)); onDone?.(); };
  const key = (e: KeyboardEvent) => {
    const fwd = dir === 'x' ? 'ArrowRight' : 'ArrowDown', back = dir === 'x' ? 'ArrowLeft' : 'ArrowUp';
    const by = e.shiftKey ? 1 : step;
    if (e.key === fwd) go(value + sign * by);
    else if (e.key === back) go(value - sign * by);
    else if (e.key === 'Home') go(min);
    else if (e.key === 'End') go(max);
    else if (e.key === 'Enter') go(reset);
    else return;
    e.preventDefault();
  };
  return (
    <div role="separator" tabIndex={0} className={`grip ${dir}${className ? ` ${className}` : ''}`} style={style}
      aria-label={label} aria-orientation={dir === 'x' ? 'vertical' : 'horizontal'} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} aria-valuetext={text(value)}
      onKeyDown={key}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); from.current = { at: at(e), v: value }; }}
      onPointerMove={(e) => { const f = from.current; if (f) onChange(clamp(f.v + sign * (at(e) - f.at) * scale, min, max)); }}
      onPointerUp={(e) => { if (!from.current) return; from.current = null; e.currentTarget.releasePointerCapture(e.pointerId); onDone?.(); }}
      onPointerCancel={() => { from.current = null; }} />
  );
}

/** The width now in use for a size, as the page has it (a stored width, or the default, or the narrow-window one). */
const used = (n: SizeName) => Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue(SIZE[n].prop))) || SIZE[n].def;

function SizeGrip({ n, label, sign, className }: { n: SizeName; label: string; sign: 1 | -1; className: string }) {
  const [w, setW] = useState(() => used(n));
  useEffect(() => { const f = () => setW(used(n)); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, [n]);
  const { min, max, def } = SIZE[n];
  return <Grip label={label} dir="x" value={w} min={min} max={max} step={16} sign={sign} scale={1} reset={def} className={className}
    text={(v) => `${v} pixels wide`} onChange={(v) => setW(setSize(n, v))} />;
}

/** Between the side panel and the page. It sits at the panel's right edge. */
export const SideGrip = () => <SizeGrip n="side" label="Resize side panel" sign={1} className="sgrip" />;

/** Between a playbook's canvas and its inspector; dragging left widens the inspector. */
export const InspectorGrip = () => <SizeGrip n="insp" label="Resize inspector" sign={-1} className="igrip" />;
