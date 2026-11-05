import { useEffect, useLayoutEffect, useRef, type JSX, type KeyboardEvent } from 'react';
import { KINDS, viewOf } from './canvasKinds.js';
import { familyOf, menuEntries } from './families.js';
import { Icon, glyphOf } from './icons.js';
import { putInside, type Pt } from './surface.js';
import './menu.css';

const UNTRUSTED = "This block's code is not trusted yet, so it will not run.";

// The families come from the served data (menuEntries); "More" holds the served kinds that no family menu holds, by their card words.
// `at` is in the offset parent's coordinates. Enter or a click picks; Up and Down walk; Escape or a click away closes.
export function AddMenu({ at, onPick, onClose }: { at: Pt; onPick: (family: string) => void; onClose: () => void }): JSX.Element {
  const el = useRef<HTMLDivElement>(null);
  const buttons = () => [...el.current!.querySelectorAll<HTMLButtonElement>('button')];
  const top = menuEntries();
  const more = Object.values(KINDS).filter((v) => v.card && !top.some((e) => e.family === familyOf(v.kind)));
  useLayoutEffect(() => { putInside(el.current!, at); buttons()[0]?.focus(); }, []);
  useEffect(() => {
    const away = (e: Event) => { if (!(e.target instanceof Node && el.current?.contains(e.target))) onClose(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('wheel', away, true); };
  }, []);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation(); // the canvas keys (Escape, Delete, Ctrl+Z) must not run under an open menu
    const b = buttons(), i = b.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length]?.focus(); }
  };
  const item = (family: string, label: string, hint?: string) => {
    const v = viewOf(family), bad = v.trusted === false;
    return (
      <button key={family} role="menuitem" className="sx-card" data-family={family} data-colour={v.colour} data-icon={v.icon} data-untrusted={bad || undefined} title={bad ? UNTRUSTED : undefined} onClick={() => onPick(family)}>
        <i><Icon name={glyphOf(v)} /></i>{label}{hint !== undefined && <small>{hint}</small>}
      </button>
    );
  };
  return (
    <div ref={el} className="cv-add" role="menu" aria-label="Add a step" style={{ left: at.x, top: at.y }} onKeyDown={key} onPointerDown={(e) => e.stopPropagation()}>
      {top.map((e) => item(e.family, e.label, e.hint))}
      {more.length > 0 && <h4>More</h4>}
      {more.map((v) => item(v.kind, v.card!.label))}
    </div>
  );
}
