// W65: one line above the text box: how far the AI is in its own task list and what it does now. A press shows the whole list.
import { useState } from 'react';
import { Icon } from './icons.js';
import { doneOf, nowWords, type Task } from './tasks.js';
import './chips.css';

const KEY = 'reins-tasks-open';   // open or folded, the same in every chat
const wasOpen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const WORD: Record<Task['status'], string> = { completed: 'Done', in_progress: 'Now', pending: 'To do' };

export function TaskList({ items, busy }: { items: Task[]; busy: boolean }) {
  const [open, setOpen] = useState(wasOpen);
  if (!items.length) return null;
  const done = doneOf(items), words = nowWords(items, busy);
  const flip = () => { setOpen(!open); try { localStorage.setItem(KEY, open ? '0' : '1'); } catch { /* storage is off: it folds again on a reload */ } };
  return (
    <section className="strip tasks" aria-label="Task list" data-done={done === items.length || undefined}>
      <button type="button" className="tasks-head" aria-expanded={open} onClick={flip}>
        <b>{done} of {items.length} done</b>
        <span className="tasks-now">{words}</span>
        <Icon name="down" />
      </button>
      <span className="tasks-bar" aria-hidden="true"><span style={{ width: `${(done / items.length) * 100}%` }} /></span>
      {open && (
        <ol>
          {items.map((t, i) => <li key={i} data-at={t.status}><span className="tasks-mark" role="img" aria-label={WORD[t.status]}>{t.status === 'completed' && <Icon name="tick" />}</span><span>{t.content}</span></li>)}
        </ol>
      )}
    </section>
  );
}
