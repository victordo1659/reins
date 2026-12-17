import type { LogRow } from '@reins/server/store.js';
import type { Ctx } from '../rows.js';
import { LearnLine } from '../LearnLine.js';
import { SkillLine } from '../SkillLine.js';
import { coveredBy, skillNote } from '../skillSaves.js';

export const type = 'note';
export const render = (row: LogRow, ctx: Ctx) => {
  const d = row.data as { text: string; review?: boolean; learn?: string };
  const s = skillNote(row);
  if (s?.by === 'review') return null;   // the review's own line shows it
  if (s) return <SkillLine row={row} sess={ctx.sess} {...(s.by === 'learn' ? { lead: 'Learned: ' } : {})} />;
  if (d.learn) return <LearnLine row={row} sess={ctx.sess} />;
  const saves = d.review ? coveredBy(ctx.sess.rows, row) : [];
  return (
    <>
      <div className={`row muted italic${d.review ? ' sx-review' : ''}`}>{d.text}</div>
      {saves.map((r) => <SkillLine key={r.seq} row={r} sess={ctx.sess} />)}
    </>
  );
};
