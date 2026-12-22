import type { LogRow } from '@reins/server/store.js';
import type { Ctx } from '../rows.js';
import { LearnLine } from '../LearnLine.js';
import { SkillLine } from '../SkillLine.js';
import { coveredBy, skillNote } from '../skillSaves.js';

export const type = 'note';

/** A kind whose inside word is not one a person knows. */
const KIND_WORDS: Record<string, string> = { mcp: 'tool' };
/** "Suggested: playbook:upload-retry." names a thing by its inside id; a person reads the kind and the name. */
export function noteWords(text: string): string {
  const list = /^Suggested: (.+)\.$/.exec(text)?.[1];
  if (!list) return text;
  const items = list.split(', ').map((id) => id.replace(/^([a-z-]+):/, (_, k: string) => `${KIND_WORDS[k] ?? k} `));
  return items.length === 1 ? `Suggested ${items[0]!.replace(' ', ': ')}.` : `Suggested: ${items.join(', ')}.`;
}

export const render = (row: LogRow, ctx: Ctx) => {
  const d = row.data as { text: string; review?: boolean; learn?: string };
  const s = skillNote(row);
  if (s?.by === 'review') return null;   // the review's own line shows it
  if (s) return <SkillLine row={row} sess={ctx.sess} {...(s.by === 'learn' ? { lead: 'Learned: ' } : {})} />;
  if (d.learn) return <LearnLine row={row} sess={ctx.sess} />;
  const saves = d.review ? coveredBy(ctx.sess.rows, row) : [];
  return (
    <>
      <div className={`row sx-reins${d.review ? ' sx-review' : ''}`}>{noteWords(d.text)}</div>
      {saves.map((r) => <SkillLine key={r.seq} row={r} sess={ctx.sess} />)}
    </>
  );
};
