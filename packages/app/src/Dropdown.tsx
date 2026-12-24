import { useEffect, useId, useRef, useState } from 'react';
import { page, rect } from './zoom.js';
import './dropdown.css';

/** `short`: the button's words when the list's are longer (a model's price shows only in the list). */
export type DropOption = { value: string; label: string; short?: string; group?: string; disabled?: boolean };

type Props = {
  options: DropOption[]; value: string; onChange: (v: string) => void; label: string;
  placeholder?: string; className?: string; disabled?: boolean; title?: string;
  startOpen?: boolean;   // drawn open at first (tests read the entries of the list from the markup)
};

/** The next enabled entry from `at` in `dir`; the ends hold (no wrap). */
export function stepIndex(options: DropOption[], at: number, dir: 1 | -1): number {
  for (let i = at + dir; i >= 0 && i < options.length; i += dir) if (!options[i]!.disabled) return i;
  return at;
}

/** Type-ahead: the first enabled entry whose label starts with `typed` (one letter looks after `at`, longer text from `at`), wrapping; -1 for none. */
export function aheadIndex(options: DropOption[], at: number, typed: string): number {
  const t = typed.toLowerCase();
  const from = t.length === 1 ? at + 1 : at;
  for (let n = 0; n < options.length; n++) {
    const i = (from + n) % options.length;
    if (!options[i]!.disabled && options[i]!.label.toLowerCase().startsWith(t)) return i;
  }
  return -1;
}

const TALL = 320;   // .dd-menu's max-height in dropdown.css
/** Where the list goes in a window `h` high: under the button when a whole list fits there, else on the side with more room, never past the window's edge. */
export function placeMenu(r: { top: number; bottom: number }, h: number): { top?: number; bottom?: number; maxHeight: number } {
  const below = h - r.bottom - 12, above = r.top - 12;   // 4 to the button, 8 to the edge
  const up = below < TALL && above > below;
  return { ...(up ? { bottom: h - r.top + 4 } : { top: r.bottom + 4 }), maxHeight: Math.max(0, Math.min(TALL, up ? above : below)) };
}

/** The one dropdown of the app: a button and a popup list, in place of every native select. The popup is fixed to the screen so no clipped parent hides it. */
export function Dropdown({ options, value, onChange, label, placeholder, className, disabled, title, startOpen }: Props) {
  const id = useId();
  const [open, setOpen] = useState(!!startOpen);
  const [cur, setCur] = useState(-1);
  const [at, setAt] = useState<{ top?: number; bottom?: number; maxHeight?: number; left: number; minWidth: number } | null>(startOpen ? { left: 0, minWidth: 0 } : null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const chosen = options.findIndex((o) => o.value === value);

  const show = () => {
    const r = rect(btn.current!), win = page();
    setAt({ left: Math.max(8, Math.min(r.left, win.w - 208)), minWidth: Math.max(r.width, 200), ...placeMenu(r, win.h) });
    setCur(chosen >= 0 && !options[chosen]!.disabled ? chosen : stepIndex(options, -1, 1));
    setOpen(true);
  };
  const close = () => setOpen(false);
  const pick = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    close();
    if (o.value !== value) onChange(o.value);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!btn.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('resize', close); };
  }, [open]);
  useEffect(() => { if (open) menu.current?.querySelector('[data-cur="true"]')?.scrollIntoView({ block: 'nearest' }); }, [open, cur]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { if (open) { e.preventDefault(); e.stopPropagation(); close(); } return; }
    if (e.key === 'Tab') { close(); return; }
    const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (dir) { e.preventDefault(); if (open) setCur(stepIndex(options, cur, dir)); else show(); return; }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) show(); else pick(cur);
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      if (!open) return;
      e.preventDefault();
      setCur(e.key === 'Home' ? stepIndex(options, -1, 1) : stepIndex(options, options.length, -1));
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed.current = { text: now - typed.current.at < 700 ? typed.current.text + e.key : e.key, at: now };
      const i = aheadIndex(options, open ? cur : chosen, typed.current.text);
      if (i < 0) return;
      if (open) setCur(i); else if (options[i]!.value !== value) onChange(options[i]!.value);
    }
  };

  const shown = chosen >= 0 ? options[chosen]!.short ?? options[chosen]!.label : placeholder ?? '';
  // an option's click is cancelled (preventDefault): inside a <label>, the browser would otherwise click the button again and reopen the list
  const row = (o: DropOption, i: number) => (
    <div key={o.value} id={`${id}-${i}`} role="option" aria-selected={i === chosen} aria-disabled={o.disabled || undefined} data-value={o.value} data-cur={i === cur}
      className={`dd-opt${i === chosen ? ' on' : ''}${i === cur ? ' cur' : ''}${o.disabled ? ' off' : ''}`}
      onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (!o.disabled && cur !== i) setCur(i); }} onClick={(e) => { e.preventDefault(); pick(i); }}>
      <span>{o.label}</span>
    </div>
  );
  const groups: string[] = [];
  for (const o of options) if (o.group !== undefined && !groups.includes(o.group)) groups.push(o.group);
  return (
    <span className={`dd${open ? ' open' : ''}${className ? ` ${className}` : ''}`}>
      <button type="button" ref={btn} className="dd-btn" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open && cur >= 0 ? `${id}-${cur}` : undefined} data-value={value} disabled={disabled} title={title}
        onClick={() => (open ? close() : show())} onKeyDown={onKey} onBlur={close}>
        <span className="dd-text">{shown}</span>
      </button>
      {open && at && (
        <div ref={menu} id={`${id}-list`} role="listbox" aria-label={label} className="dd-menu" style={at}>
          {options.map((o, i) => (o.group === undefined ? row(o, i) : null))}
          {groups.map((g) => (
            <div key={g} role="group" aria-label={g}>
              <div className="dd-group" aria-hidden="true">{g}</div>
              {options.map((o, i) => (o.group === g ? row(o, i) : null))}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
