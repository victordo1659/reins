// W48: the "Where we are" row park writes in a chat. Resume shows while one of its items is still open on the Resume card.
import type { LogRow } from '@reins/server/store.js';
import type { Ctx } from '../rows.js';
import { resumeItem, usePark } from '../parkState.js';
import '../resume-card.css';

export interface ParkNoteData { doing: string; done: string; next: string; running: string; keys: string[] }

const LINES: [keyof Omit<ParkNoteData, 'keys'>, string][] = [['doing', 'Doing: '], ['done', 'Done: '], ['next', 'Next: '], ['running', 'Running when parked: ']];

/** The row itself, with no hook: `open` is the keys of the open park items. */
export function ParkNoteView({ d, open }: { d: Partial<ParkNoteData>; open: Set<string> }) {
  const key = (d.keys ?? []).find((k) => open.has(k));
  return (
    <div className="row park-note">
      <div className="pn-head">Where we are</div>
      {LINES.filter(([k]) => (d[k] ?? '') !== '').map(([k, label]) => (
        <div key={k} className="pn-line"><span className="pn-label">{label}</span>{d[k]}</div>
      ))}
      {key !== undefined && <button onClick={() => resumeItem(key)}>Resume</button>}
    </div>
  );
}

// render is a plain function, so the park state hook lives in this small component.
function ParkNote({ d }: { d: Partial<ParkNoteData> }) {
  const park = usePark();
  return ParkNoteView({ d, open: new Set(park.items.map((i) => i.key)) });
}

export const type = 'park_note';
export const render = (row: LogRow, _ctx: Ctx) => <ParkNote d={(row.data ?? {}) as Partial<ParkNoteData>} />;
