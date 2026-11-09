import type { LogRow } from '@reins/server/store.js';
import type { DraftRow } from '@reins/server/growth-types.js';
import type { Ctx } from '../rows.js';

export const type = 'draft';
export const render = (row: LogRow, ctx?: Ctx) => {
  const d = row.data as DraftRow;
  return (
    <div className="row">
      <span>{d.what === 'note' ? `${d.agent ?? 'The agent'} proposed a note: ${d.title}.` : `Saved as a draft playbook: ${d.title}.`}</span>{' '}
      <button type="button" className="hint" data-grow="draft" data-seq={row.seq} onClick={() => ctx?.act.openDraft?.(d.id)}>Review</button>
    </div>
  );
};
