// W48: the Resume card above the panes. It lists what park or a sudden stop cut, and the scheduled jobs that came due while Reins was off.
import type { ReactNode } from 'react';
import type { ParkItemView, ParkView } from './api.js';
import './resume-card.css';

/** What each cut item was, in plain words. */
const WHAT: Record<ParkItemView['what'], (i: ParkItemView) => ReactNode> = {
  turn: () => 'A reply',
  scheduled: () => 'A scheduled run',
  run: () => 'A playbook run',
  parallel: () => 'A parallel run',
  background: (i) => (i.bg?.command ? <details><summary>A background command</summary><code>{i.bg.command}</code></details> : 'Background work'),
};
const HOW: Record<ParkItemView['how'], string> = { parked: 'Parked', sudden: 'Stopped suddenly' };

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** W58: "Reins stopped at 17:12: the console window was closed." With no written reason the time is the last one known. */
function stoppedLine({ at, words, about }: NonNullable<ParkView['stopped']>): string {
  const day = new Date(at).toDateString() === new Date().toDateString() ? '' : `on ${new Date(at).toLocaleDateString()} `;
  return `Reins stopped ${day}at ${about ? 'about ' : ''}${clock(at)}: ${words.replace(/\.$/, '')}.`;
}

/** What a chat that is still busy does. `wrapped`: it parked itself (W66), and its turn may still be ending. */
const busyWord = (parked: boolean, i: ParkItemView, waiting: boolean) => (waiting ? 'Needs you' : parked || i.wrapped ? 'Wrapping up' : 'Working again');

/** `name`: the chat's name as the rail shows it. `busy`: the chat works again already, so a Resume would do its work twice. `waiting`: it is busy because it waits for an answer. */
export function ResumeCard({ view, name, busy, waiting, onResume, onDismiss, onDismissAll }: { view: ParkView; name?(chat: string): string | undefined; busy?(chat: string): boolean; waiting?(chat: string): boolean; onResume(key: string): void; onDismiss(key: string): void; onDismissAll(): void }) {
  const { items, missed, stopped } = view;
  if (items.length === 0 && missed.length === 0 && !stopped) return null;
  const at = view.at ?? items[0]?.at;
  const how = (view.how ?? items[0]?.how) === 'sudden' ? 'Reins stopped suddenly' : 'Parked';
  return (
    <section aria-label="Resume work" className="resume-card">
      <div className="rc-head">
        <span className="rc-title">{stopped ? stoppedLine(stopped) : at === undefined ? how : `${how} at ${clock(at)}`}</span>
        {/* Missed jobs have no Dismiss of their own: Dismiss all clears them (final review non-blocking 7). */}
        {(items.length >= 2 || missed.length > 0 || stopped) &&<button className="rc-all" onClick={() => onDismissAll()}>Dismiss all</button>}
      </div>
      {items.length > 0 && (
        <ul className="rc-list">
          {items.map((i) => (
            <li key={i.key} className="rc-item">
              <span className="rc-name">{i.title || name?.(i.sessionId) || 'Untitled chat'}</span>
              <span className="rc-muted">{WHAT[i.what]?.(i) ?? i.what}</span>
              <span className="rc-muted">{busy?.(i.sessionId) ? busyWord(view.parked, i, !!waiting?.(i.sessionId)) : HOW[i.how] ?? i.how}</span>
              <span className="rc-acts">
                {!busy?.(i.sessionId) && <button onClick={() => onResume(i.key)}>Resume</button>}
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
