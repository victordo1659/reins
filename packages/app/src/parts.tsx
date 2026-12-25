// The parts every page is made of (W53). No page makes its own title, card or row.
import { HEAD, REIN } from './Horse.js';
import './face.css';
import { Children, useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Icon } from './icons.js';

/** The page inside the frame: one centred column that scrolls. `wide` is for lists (Schedule, Agents, Inbox, Mods). */
export function Page({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return <main className={wide ? 'page wide' : 'page'} aria-label={label}><div className="pcol">{children}</div></main>;
}

export interface PageTabs { label: string; items: Array<{ id: string; label: string; count?: number }>; value: string; onPick: (id: string) => void }

/** One tab stop for the row; the arrow keys, Home and End pick. */
function tabKey(e: KeyboardEvent<HTMLElement>, { items, value, onPick }: PageTabs) {
  const i = items.findIndex((t) => t.id === value), last = items.length - 1;
  const to = e.key === 'ArrowRight' ? (i >= last ? 0 : i + 1) : e.key === 'ArrowLeft' ? (i <= 0 ? last : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
  if (to < 0) return;
  e.preventDefault();
  onPick(items[to]!.id);
  e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
}

/** Title, one grey sentence, actions at the right. The first action is the page's one main action (class "primary"). */
export function PageHeader({ title, line, back, actions, tabs }: {
  title: string; line?: string; back?: { label: string; onBack: () => void }; actions?: ReactNode; tabs?: PageTabs;
}) {
  return (
    <header className="phead">
      {back && (
        <div className="pback">
          <button type="button" onClick={back.onBack}>Back</button>
          <span className="pcrumb">{back.label} &gt; {title}</span>
        </div>
      )}
      <div className="ptop">
        <div className="pwords">
          <h1>{title}</h1>
          {line && <p>{line}</p>}
        </div>
        {actions && <div className="pactions">{actions}</div>}
      </div>
      {tabs && (
        <div className="ptabs" role="tablist" aria-label={tabs.label} onKeyDown={(e) => tabKey(e, tabs)}>
          {tabs.items.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tabs.value} tabIndex={t.id === tabs.value ? 0 : -1} onClick={() => tabs.onPick(t.id)}>
              {t.label}{t.count !== undefined && <span className="n">{t.count}</span>}
            </button>
          ))}
        </div>
      )}
    </header>
  );
}

/** A long list draws this many rows, and as many again each time the person comes near its end. `upTo` is the index of a row that must be there: the one the person comes back to. */
export const GROW = 30;
export function Grow({ children, tag: Tag = 'div', upTo = -1 }: { children: ReactNode; tag?: 'li' | 'div'; upTo?: number }) {
  const all = Children.toArray(children), end = useRef<HTMLElement>(null);
  const [grown, setN] = useState(() => Math.max(GROW, upTo + 1)), n = Math.max(grown, upTo + 1);
  const more = all.length > n;
  useEffect(() => {
    if (!more) return;
    // observed again after each step, so a tall window goes on until it is full
    const o = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) setN((k) => k + GROW); }, { root: end.current!.closest('.page'), rootMargin: '800px' });
    o.observe(end.current!);
    return () => o.disconnect();
  }, [more, n]);
  return <>{all.slice(0, n)}{more && <Tag ref={end as never} className="grow-end" aria-hidden="true" />}</>;
}

const opened = new Map<string, boolean>();   // the folded sections the person opened, while the window lives
/** Opens a folded section before it is drawn: something in it is where the person is. */
export const openSection = (title: string) => { opened.set(title, true); };
function Fold({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(() => opened.get(title) ?? false);
  return (
    <section className="psec" aria-label={title}>
      <h2><button type="button" className="pfold" aria-expanded={open} onClick={() => { opened.set(title, !open); setOpen(!open); }}>
        <Icon name="chev" />{title}{count !== undefined && <span className="pcount">{count}</span>}
      </button></h2>
      {open && children}
    </section>
  );
}
/** A section: name on the left, count or small actions on the right. With `fold` it starts as its head alone, and nothing in it is drawn until it is opened. */
export function PageSection({ title, count, actions, fold, children }: { title: string; count?: number; actions?: ReactNode; fold?: boolean; children: ReactNode }) {
  if (fold) return <Fold title={title} {...(count !== undefined ? { count } : {})}>{children}</Fold>;
  return (
    <section className="psec" aria-label={title}>
      <div className="psechead">
        <h2>{title}</h2>
        {count !== undefined && <span className="pcount">{count}</span>}
        {actions && <div className="pactions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** One rounded card. With `list` its children are ListRows with a line between them. */
export function Card({ label, list, upTo, children }: { label?: string; list?: boolean; upTo?: number; children: ReactNode }) {
  if (list) return <ul className="card list" aria-label={label}><Grow tag="li" {...(upTo !== undefined ? { upTo } : {})}>{children}</Grow></ul>;
  return <div className="card" {...(label ? { role: 'group', 'aria-label': label } : {})}>{children}</div>;
}

/**
 * One row: a strong label, a small grey line under it, a chevron when it opens something.
 * It is a list item, so it belongs in a `<Card list>`. The label is the one button that opens it; its click area covers the row (parts.css).
 */
export function ListRow({ label, line, lead, end, actions, onOpen, onMenu, tone, id, children }: {
  label: string; line?: ReactNode; lead?: ReactNode; end?: ReactNode; actions?: ReactNode;
  onOpen?: () => void; onMenu?: (e: MouseEvent<HTMLElement>) => void; tone?: 'need' | 'bad' | 'run'; id?: string; children?: ReactNode;
}) {
  const about = useId();
  return (
    <li className={onOpen ? 'lrow opens' : 'lrow'} data-id={id} data-tone={tone} onContextMenu={onMenu}>
      <div className="rmain">
        {lead && <span className="rlead">{lead}</span>}
        <div className="rtext">
          {onOpen
            ? <button type="button" className="ropen" aria-describedby={line ? about : undefined} onClick={onOpen}>{label}</button>
            : <b className="rlabel">{label}</b>}
          {line && <span className="rline" id={onOpen ? about : undefined}>{line}</span>}
        </div>
        {end && <span className="rend">{end}</span>}
        {actions && <div className="ractions">{actions}</div>}
        {onOpen && <span className="rchev" aria-hidden="true"><Icon name="chev" /></span>}
      </div>
      {children && <div className="rmore">{children}</div>}
    </li>
  );
}

/** Name and value pairs, for the right side of a detail page. */
export function Facts({ items }: { items: Array<[name: string, value: ReactNode]> }) {
  return <dl className="facts">{items.flatMap(([name, value]) => [<dt key={`t-${name}`}>{name}</dt>, <dd key={`d-${name}`}>{value}</dd>])}</dl>;
}

/** An empty page: why it is empty, and at most one button. */
export function Empty({ words, action }: { words: string; action?: { label: string; onGo: () => void } }) {
  return (
    <div className="pempty">
      <svg className="emptyhorse" viewBox="0 0 1024 1024" aria-hidden="true"><path className="fh" fillRule="evenodd" d={HEAD} /><path className="rein" fillRule="evenodd" d={REIN} /></svg>
      <p>{words}</p>
      {action && <button type="button" onClick={action.onGo}>{action.label}</button>}
    </div>
  );
}
