// W48: the Resume card above the panes. It lists what park or a sudden stop cut, and the scheduled jobs that came due while Reins was off.
import type { ParkItemView, ParkView } from './api.js';
import './resume-card.css';

/** What each cut item was, in plain words. */
const WHAT: Record<ParkItemView['what'], (i: ParkItemView) => string> = {
  turn: () => 'A reply',
  scheduled: () => 'A scheduled run',
  run: () => 'A playbook run',
  parallel: () => 'A parallel run',
  background: (i) => `A background command: ${i.bg?.command ?? ''}`.trim(),
};
const HOW: Record<ParkItemView['how'], string> = { parked: 'Parked', sudden: 'Stopped suddenly' };

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function ResumeCard({ view, onResume, onDismiss, onDismissAll }: { view: ParkView; onResume(key: string): void; onDismiss(key: string): void; onDismissAll(): void }) {
  const { items, missed } = view;
  if (items.length === 0 && missed.length === 0) return null;
  const at = view.at ?? items[0]?.at;
  const how = (view.how ?? items[0]?.how) === 'sudden' ? 'Reins stopped suddenly' : 'Reins was parked';
  return (
    <section aria-label="Resume work" className="resume-card">
      <div className="rc-head">
        <span className="rc-title">{at === undefined ? how : `${how} at ${clock(at)}`}</span>
        {/* Missed jobs have no Dismiss of their own: Dismiss all clears them (final review non-blocking 7). */}
        {(items.length >= 2 || missed.length > 0) && <button className="rc-all" onClick={() => onDismissAll()}>Dismiss all</button>}
      </div>
      {items.length > 0 && (
        <ul className="rc-list">
          {items.map((i) => (
            <li key={i.key} className="rc-item">
              <span className="rc-name">{i.title || 'Untitled chat'}</span>
              <span className="rc-muted">{WHAT[i.what]?.(i) ?? i.what}</span>
              <span className="rc-muted">{HOW[i.how] ?? i.how}</span>
              <span className="rc-acts">
                <button onClick={() => onResume(i.key)}>Resume</button>
                <button onClick={() => onDismiss(i.key)}>Dismiss</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {missed.length > 0 && (
        <>
          <div className="rc-sub">Scheduled jobs while Reins was off</div>
          <ul className="rc-list">
            {missed.map((m) => (
              <li key={`${m.job}-${m.at}`} className="rc-item">
                <span>{`${m.name}: ${m.done}`}</span>
                <span className="rc-muted">{clock(m.at)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
