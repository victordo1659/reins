import type { LogRow } from '@reins/server/store.js';
import { duration } from '../elapsed.js';
import type { Ctx } from '../rows.js';
import { money, UNKNOWN_COST } from '../unknown.js';

export const type = 'bg_ended';
export const render = (row: LogRow, { sess }: Ctx) => {
  const d = (row.data ?? {}) as { bg?: string; exit?: number; secs?: number; why?: string; cost?: number; unknown?: boolean };
  // the log path is on the start row; Read and Grep open it
  const log = (sess.rows.find((r) => r.type === 'bg_started' && (r.data as { bg?: string } | null)?.bg === d.bg)?.data as { log?: string } | undefined)?.log;
  const how = d.why ?? (d.exit !== undefined ? `exit ${d.exit}` : 'ended');
  return (
    <div className="row faint">
      Background {d.bg} ended: {how}{typeof d.secs === 'number' ? ` after ${duration(d.secs * 1000)}` : ''}
      {typeof d.cost === 'number' ? ` · ${money(d.cost, d.unknown)}` : d.unknown ? ` · ${UNKNOWN_COST}` : ''}
      {log && <> · <code title="Read this file to see the output">{log}</code></>}
    </div>
  );
};
