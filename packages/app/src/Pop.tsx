import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './icons.js';
import { page, rect } from './zoom.js';

// One anchored popover with its own opener (an icon button, or a text button when 	ext is given). Outside click closes it; Escape closes it and returns the focus to the opener. `children` gets `close`.
export function Pop({ icon, label, title, text, role = 'menu', children }: { icon: IconName; label: string; title?: string; text?: string; role?: 'menu' | 'dialog'; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!(e.target instanceof Node && wrap.current?.contains(e.target))) close(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);
  // Opens upward when there is too little room under the opener, inside the nearest box that clips (or the window).
  useLayoutEffect(() => {
    const pop = open ? wrap.current?.querySelector<HTMLElement>('.pop') : null;
    if (!pop) return;
    let box = wrap.current!.parentElement;
    while (box && getComputedStyle(box).overflowY === 'visible') box = box.parentElement;
    const clip = box && rect(box), at = rect(opener.current!), h = page().h;
    const below = Math.min(clip?.bottom ?? h, h) - at.bottom, above = at.top - Math.max(clip?.top ?? 0, 0);
    pop.classList.toggle('up', below < pop.offsetHeight + 6 && above > below);
  }, [open]);
  useEffect(() => { if (open) wrap.current?.querySelector<HTMLElement>('.pop input, .pop button:not(:disabled)')?.focus(); }, [open]);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); opener.current?.focus(); return; }
    if (role !== 'menu' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const b = [...wrap.current!.querySelectorAll<HTMLElement>('.pop button:not(:disabled)')], i = b.indexOf(document.activeElement as HTMLElement);
    b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length]?.focus();
  };
  return (
    <div className="anchor" ref={wrap} onKeyDown={key}>
      <button ref={opener} className={text ? undefined : 'ibtn'} aria-label={label} title={title ?? label} aria-haspopup={role} aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name={icon} />{text}</button>
      {open && <div className="pop" role={role} aria-label={label}>{children(close)}</div>}
    </div>
  );
}
